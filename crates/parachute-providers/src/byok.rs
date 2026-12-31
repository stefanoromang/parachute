use crate::types::{TurnDelta, TurnRequest, TurnResponse};
use anyhow::{anyhow, Result};
use parachute_core::{ByokConfig, ProviderKind, ReasoningEffort};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, Mutex, Notify};

const MAX_BYOK_HISTORY_TURNS: usize = 10;

#[derive(Debug, Clone, Default)]
struct ByokSession {
    model: String,
    system_prompt: String,
    /// Multi-turn `(user_text, assistant_text)` history (prior images omitted to keep payloads fast
    /// while preserving full step memory and prompt prefix KV-cache!).
    turns: Vec<(String, String)>,
}

/// Persistent HTTP/2 keep-alive BYOK client with multi-turn session history, Anthropic prompt
/// caching, live SSE streaming, effort forwarding, and instant cancellation across OpenAI,
/// Anthropic, and Gemini REST APIs.
pub struct WarmByokClient {
    http: reqwest::Client,
    sessions: Arc<Mutex<HashMap<ProviderKind, ByokSession>>>,
    cancel_notify: Arc<Notify>,
    /// Gemini models that refused a request, and when to ask them again.
    resting: std::sync::Mutex<HashMap<String, Instant>>,
    /// Why another Gemini model took the last turn.
    handover: std::sync::Mutex<Option<String>>,
    gemini_patience: Duration,
}

impl Default for WarmByokClient {
    fn default() -> Self {
        Self::new()
    }
}

/// How long a provider may go without sending a byte before the request fails.
/// An idle limit, not a total one, so a long reply that keeps streaming is never cut off.
const STREAM_IDLE_TIMEOUT: Duration = Duration::from_secs(60);

/// How long a Gemini model may stay silent before another one takes the turn.
const GEMINI_PATIENCE: Duration = Duration::from_secs(25);

/// Parachute rule AI-5: Parachute never switches to another AI by itself. The original listed other
/// models here to take the turn when the chosen one was at its limit, busy or silent. The list is
/// empty, so the chosen model is the only one asked and its error reaches the person.
fn gemini_stand_ins(_model: &str) -> &'static [&'static str] {
    &[]
}

/// How long to leave a Gemini model alone after this error. None when another model would not help.
fn gemini_rest(error: &str) -> Option<Duration> {
    const HOUR: u64 = 3600;
    let secs = if error.contains("HTTP 429") {
        if error.contains(DAILY_LIMIT) {
            HOUR
        } else {
            let wait = error.split_once("Resets in ").and_then(|(_, s)| s.split_once('s')?.0.parse().ok());
            wait.unwrap_or(60).min(HOUR)
        }
    } else if error.contains("HTTP 404") {
        HOUR
    } else if error.contains("HTTP 5") || error.contains(SILENT) {
        60
    } else {
        return None;
    };
    Some(Duration::from_secs(secs))
}

const DAILY_LIMIT: &str = "Daily limit.";
const SILENT: &str = "did not answer in time";

impl WarmByokClient {
    pub fn new() -> Self {
        Self::with_idle_timeout(STREAM_IDLE_TIMEOUT)
    }

    fn with_idle_timeout(idle: Duration) -> Self {
        let http = reqwest::Client::builder()
            // Parachute rule: never follow a redirect. The request carries the person's words and
            // screen pictures, and a server must not be able to send them somewhere else.
            .redirect(reqwest::redirect::Policy::none())
            .pool_idle_timeout(Duration::from_secs(90))
            .pool_max_idle_per_host(4)
            .tcp_keepalive(Duration::from_secs(30))
            .connect_timeout(Duration::from_secs(10))
            .read_timeout(idle)
            .build()
            // No fallback to a default client: that one follows redirects. A client that can't be
            // built to these rules is a broken install, and stopping is the safe answer.
            .expect("the AI client could not be set up");
        Self {
            http,
            sessions: Arc::new(Mutex::new(HashMap::new())),
            cancel_notify: Arc::new(Notify::new()),
            resting: Default::default(),
            handover: Default::default(),
            gemini_patience: GEMINI_PATIENCE,
        }
    }

    pub fn take_handover(&self) -> Option<String> {
        self.handover.lock().unwrap().take()
    }

    /// The chosen model and its stand-ins, without those that are resting.
    fn gemini_models(&self, chosen: &str, free_key: bool) -> Vec<String> {
        let stand_ins = if free_key { gemini_stand_ins(chosen) } else { &[] };
        let resting = self.resting.lock().unwrap();
        let ready: Vec<String> = std::iter::once(&chosen)
            .chain(stand_ins)
            .filter(|m| resting.get(**m).is_none_or(|until| *until <= Instant::now()))
            .map(|m| m.to_string())
            .collect();
        if ready.is_empty() { vec![chosen.to_string()] } else { ready }
    }

    pub fn cancel_inflight(&self) {
        self.cancel_notify.notify_waiters();
    }

    pub async fn reset_session(&self, kind: &ProviderKind) {
        self.sessions.lock().await.remove(kind);
    }

    /// Runs a stateless, lock-free sidecar prompt over the existing HTTP/2 pool (used for
    /// background pre-compaction without touching the active session's history or cancel signal).
    pub async fn run_sidecar_prompt(
        &self,
        kind: &ProviderKind,
        byok: &ByokConfig,
        model: &str,
        effort: ReasoningEffort,
        system_prompt: &str,
        prompt: &str,
    ) -> Result<String> {
        let req = TurnRequest {
            system_prompt: system_prompt.to_string(),
            prompt: prompt.to_string(),
            images: Vec::new(),
            model: model.to_string(),
            effort,
            codex_fast: false,
            new_session: true,
        };
        let empty: Vec<(String, String)> = Vec::new();
        let (raw_text, _) = match kind {
            ProviderKind::OpenAiByok => self.send_openai(byok, &req, &empty, None).await?,
            ProviderKind::AnthropicByok => self.send_anthropic(byok, &req, &empty, None).await?,
            ProviderKind::FreebuffByok => crate::freebuff::send(byok, &req, &empty).await?,
            ProviderKind::GeminiByok => self.send_gemini(byok, &req, &empty, None).await?,
            _ => return Err(anyhow!("not a BYOK provider")),
        };
        Ok(raw_text.trim().to_string())
    }

    pub async fn send_turn(
        &self,
        kind: &ProviderKind,
        byok: &ByokConfig,
        req: &TurnRequest,
        delta_tx: Option<mpsc::UnboundedSender<TurnDelta>>,
    ) -> Result<TurnResponse> {
        let started = Instant::now();
        let history = {
            let mut guard = self.sessions.lock().await;
            let entry = guard.entry(kind.clone()).or_default();
            if req.new_session
                || entry.model != req.model
                || entry.system_prompt != req.system_prompt
            {
                entry.model = req.model.clone();
                entry.system_prompt = req.system_prompt.clone();
                entry.turns.clear();
            }
            entry.turns.clone()
        };

        let fut = async {
            match kind {
                ProviderKind::OpenAiByok => {
                    self.send_openai(byok, req, &history, delta_tx.as_ref()).await
                }
                ProviderKind::AnthropicByok => {
                    self.send_anthropic(byok, req, &history, delta_tx.as_ref()).await
                }
                ProviderKind::FreebuffByok => crate::freebuff::send(byok, req, &history).await,
                ProviderKind::GeminiByok => {
                    self.send_gemini(byok, req, &history, delta_tx.as_ref()).await
                }
                _ => Err(anyhow!("not a BYOK provider")),
            }
        };

        let cancel = self.cancel_notify.notified();
        let (raw_text, thoughts) = tokio::select! {
            biased;
            _ = cancel => return Err(anyhow!("BYOK request cancelled")),
            res = fut => res?,
        };

        // Persist compact multi-turn record for KV-cache & action memory on subsequent steps
        if !raw_text.trim().is_empty() {
            let mut guard = self.sessions.lock().await;
            let entry = guard.entry(kind.clone()).or_default();
            let compact_user = if req.images.is_empty() {
                req.prompt.clone()
            } else {
                format!("[{} screenshot(s) attached]\n{}", req.images.len(), req.prompt)
            };
            entry.turns.push((compact_user, raw_text.clone()));
            if entry.turns.len() > MAX_BYOK_HISTORY_TURNS {
                let drop_n = entry.turns.len() - MAX_BYOK_HISTORY_TURNS;
                entry.turns.drain(0..drop_n);
            }
        }

        Ok(TurnResponse {
            raw_text,
            thoughts,
            elapsed_ms: started.elapsed().as_millis() as u64,
        })
    }

    async fn send_openai(
        &self,
        byok: &ByokConfig,
        req: &TurnRequest,
        history: &[(String, String)],
        delta_tx: Option<&mpsc::UnboundedSender<TurnDelta>>,
    ) -> Result<(String, String)> {
        let (base, key) = openai_endpoint(byok)?;

        let body = openai_request_body(base, req, history);

        let resp = with_key(self.http.post(format!("{}/chat/completions", base)), key)
            .json(&body)
            .send()
            .await?;
        let resp = ensure_success(resp, key).await?;

        read_sse_or_json(resp, SseVendor::OpenAi, delta_tx).await
    }

    async fn send_anthropic(
        &self,
        byok: &ByokConfig,
        req: &TurnRequest,
        history: &[(String, String)],
        delta_tx: Option<&mpsc::UnboundedSender<TurnDelta>>,
    ) -> Result<(String, String)> {
        let key = byok.anthropic_api_key.trim();
        if key.is_empty() {
            return Err(anyhow!("Anthropic API key is empty — set it in Settings"));
        }
        let base = checked_base(&byok.anthropic_base_url, "https://api.anthropic.com")?;
        let endpoint = if base.ends_with("/v1") {
            format!("{}/messages", base)
        } else {
            format!("{}/v1/messages", base)
        };

        let mut messages: Vec<Value> = Vec::with_capacity(history.len() * 2 + 1);
        for (u, a) in history {
            messages.push(json!({ "role": "user", "content": u }));
            messages.push(json!({ "role": "assistant", "content": a }));
        }
        let mut content = Vec::with_capacity(req.images.len() + 1);
        for img in &req.images {
            content.push(json!({
                "type": "image",
                "source": {
                    "type": "base64",
                    "media_type": img.mime_type,
                    "data": img.base64_data
                }
            }));
        }
        content.push(json!({ "type": "text", "text": req.prompt }));
        messages.push(json!({ "role": "user", "content": content }));

        // Mark system prompt with Anthropic ephemeral prompt caching for ~90% TTFT/token savings!
        let max_tok = if req.effort == ReasoningEffort::None {
            byok_max_output_tokens(&req.prompt)
        } else {
            4096
        };
        let mut body = json!({
            "model": req.model,
            "max_tokens": max_tok,
            "stream": true,
            "messages": messages
        });
        if req.effort == ReasoningEffort::None {
            body["thinking"] = json!({ "type": "disabled" });
        }
        if !req.system_prompt.is_empty() {
            body["system"] = json!([{
                "type": "text",
                "text": req.system_prompt,
                "cache_control": { "type": "ephemeral" }
            }]);
        }

        let resp = self
            .http
            .post(endpoint)
            .header("x-api-key", key)
            .header("anthropic-version", "2023-06-01")
            .json(&body)
            .send()
            .await?;
        let resp = ensure_success(resp, key).await?;

        read_sse_or_json(resp, SseVendor::Anthropic, delta_tx).await
    }

    async fn send_gemini(
        &self,
        byok: &ByokConfig,
        req: &TurnRequest,
        history: &[(String, String)],
        delta_tx: Option<&mpsc::UnboundedSender<TurnDelta>>,
    ) -> Result<(String, String)> {
        let key = byok.gemini_api_key.trim();
        if key.is_empty() {
            return Err(anyhow!("Gemini API key is empty — set it in Settings"));
        }
        let base = checked_base(&byok.gemini_base_url, "https://generativelanguage.googleapis.com")?;

        let mut contents: Vec<Value> = Vec::with_capacity(history.len() * 2 + 1);
        for (u, a) in history {
            contents.push(json!({ "role": "user", "parts": [{ "text": u }] }));
            contents.push(json!({ "role": "model", "parts": [{ "text": a }] }));
        }
        let mut parts = Vec::with_capacity(req.images.len() + 1);
        for img in &req.images {
            parts.push(json!({
                "inline_data": {
                    "mime_type": img.mime_type,
                    "data": img.base64_data
                }
            }));
        }
        parts.push(json!({ "text": req.prompt }));
        contents.push(json!({ "role": "user", "parts": parts }));

        let mut body = json!({ "contents": contents });
        if !req.system_prompt.is_empty() {
            body["system_instruction"] = json!({ "parts": [{ "text": req.system_prompt }] });
        }

        let mut models = self.gemini_models(&req.model, byok.gemini_free_key).into_iter().peekable();
        let mut refusals: Vec<String> = Vec::new();
        *self.handover.lock().unwrap() = None;
        loop {
            let model = models.next().unwrap_or_else(|| req.model.clone());
            let last = models.peek().is_none();
            body["generationConfig"] = gemini_generation_config(&model, req.effort);
            if req.effort == ReasoningEffort::None {
                body["generationConfig"]["responseMimeType"] = json!("application/json");
                // Newer models may still think a little, which counts as output.
                if !takes_thinking_level(&model) {
                    body["generationConfig"]["maxOutputTokens"] = json!(byok_max_output_tokens(&req.prompt));
                }
            }
            let url = format!("{base}/v1beta/models/{model}:streamGenerateContent?alt=sse");
            let patience = (!last).then_some(self.gemini_patience);
            let (answer, started) = self.ask_gemini(&url, key, &body, delta_tx, patience).await;
            let refusal = match &answer {
                Ok((text, _)) if text.trim().is_empty() => Some("empty answer".to_string()),
                // After the first word its actions may already run, so an error stands.
                Err(e) if !started => {
                    let e = format!("{e:#}");
                    gemini_rest(&e).map(|rest| {
                        self.resting.lock().unwrap().insert(model.clone(), Instant::now() + rest);
                        e
                    })
                }
                _ => None,
            };
            if let Some(refusal) = refusal.filter(|_| !last) {
                refusals.push(format!("{model}: {refusal}"));
                continue;
            }
            if model != req.model {
                refusals.push(format!("{model} took the turn."));
                let note = refusals.join("\n");
                tracing::info!("{note}");
                *self.handover.lock().unwrap() = Some(note);
            }
            return answer;
        }
    }

    /// Asks one model. Also tells whether it had started to answer.
    async fn ask_gemini(
        &self,
        url: &str,
        key: &str,
        body: &Value,
        delta_tx: Option<&mpsc::UnboundedSender<TurnDelta>>,
        patience: Option<Duration>,
    ) -> (Result<(String, String)>, bool) {
        let (tx, mut rx) = mpsc::unbounded_channel();
        let answer = async {
            // reqwest errors include the URL, so the key must not be part of it.
            let resp = self.http.post(url).header("x-goog-api-key", key).json(body).send().await?;
            read_sse_or_json(ensure_success(resp, key).await?, SseVendor::Gemini, Some(&tx)).await
        };
        let silence = tokio::time::sleep(patience.unwrap_or_default());
        tokio::pin!(answer, silence);
        let mut started = false;
        let mut forward = |delta| {
            started = true;
            if let Some(tx) = delta_tx {
                let _ = tx.send(delta);
            }
            true
        };
        let mut waiting = patience.is_some();
        loop {
            tokio::select! {
                biased;
                Some(delta) = rx.recv() => waiting &= !forward(delta),
                res = &mut answer => {
                    while let Ok(delta) = rx.try_recv() {
                        forward(delta);
                    }
                    return (res, started);
                }
                _ = &mut silence, if waiting => return (Err(anyhow!("The model {SILENT}")), false),
            }
        }
    }
}

const MAX_ERROR_BODY_BYTES: usize = 8192;
const MAX_ERROR_SNIPPET_CHARS: usize = 320;

/// Checks an HTTP response status without discarding the provider's error body,
/// and redacts the request secret if a gateway ever echoes it back.
/// Red on the left, blue on the right (64 by 32). Only a model that sees can say so. The same
/// picture the released Parachute uses; it is never the person's screen.
const SAMPLE_PICTURE: &str = "iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAIAAAAt/+nTAAAAO0lEQVR42u3PMQ0AAAgDMKRMCv5VIAUNHHxNaqA1yav0vCoBAQEBAQEBAQEBAQEBAQEBAQEBAQEBgasFzfqAiJsnL68AAAAASUVORK5CYII=";

/// Asks `model` on an OpenAI-compatible server what the sample picture shows. True when it names
/// red and then blue. One small request; it carries no voice, screen or request of the person.
pub async fn sees_sample_picture(byok: &ByokConfig, model: &str) -> Result<bool> {
    let model = model.trim();
    anyhow::ensure!(!model.is_empty(), "Choose a model first.");
    let (base, key) = openai_endpoint(byok)?;
    let http = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(60))
        .build()?;
    let body = json!({
        "model": model,
        "messages": [{ "role": "user", "content": [
            { "type": "text", "text": "This picture has two colors side by side. Name the color on the left, then the color on the right. Answer with two words." },
            { "type": "image_url", "image_url": { "url": format!("data:image/png;base64,{SAMPLE_PICTURE}") } },
        ]}],
    });
    let resp = with_key(http.post(format!("{base}/chat/completions")), key).json(&body).send().await?;
    let reply: Value = ensure_success(resp, key).await?.json().await.map_err(|_| anyhow!("The server's answer could not be read."))?;
    let text = reply.pointer("/choices/0/message/content").and_then(|c| c.as_str()).unwrap_or("").trim().to_ascii_lowercase();
    anyhow::ensure!(!text.is_empty(), "The model gave no answer to the sample picture.");
    // "red", then later "blue", each as a whole word.
    let word_at = |from: usize, word: &str| {
        text[from..].match_indices(word).map(|(i, _)| from + i).find(|&i| {
            let before = text[..i].chars().next_back().is_some_and(|c| c.is_alphanumeric());
            let after = text[i + word.len()..].chars().next().is_some_and(|c| c.is_alphanumeric());
            !before && !after
        })
    };
    Ok(word_at(0, "red").is_some_and(|red| word_at(red + 3, "blue").is_some()))
}

/// A custom server address, or the company's own when none is set, checked against Parachute's
/// address rules (AI-8). Every key-based client asks here before it sends anything.
pub(crate) fn checked_base<'a>(custom: &'a str, company: &'static str) -> Result<&'a str> {
    let base = if custom.trim().is_empty() { company } else { custom.trim().trim_end_matches('/') };
    parachute_core::address::place(base).map_err(|why| anyhow!(why))?;
    Ok(base)
}

/// The address and key of an OpenAI-compatible server, checked against Parachute's address rules.
/// Every path that sends to such a server starts here.
pub(crate) fn openai_endpoint(byok: &ByokConfig) -> Result<(&str, &str)> {
    let key = byok.openai_api_key.trim();
    // No address means CollectivIQ, the default. It never means another company (AI-3).
    let base = if byok.openai_base_url.trim().is_empty() {
        parachute_core::COLLECTIVIQ_GATEWAY
    } else {
        byok.openai_base_url.trim().trim_end_matches('/')
    };
    // AI-8: an address Parachute won't use gets no request, so no key and no picture reach it.
    let place = parachute_core::address::place(base).map_err(|why| anyhow!(why))?;
    // A model on this computer has no key. Everywhere else one is required.
    if key.is_empty() && place != parachute_core::address::Place::ThisComputer {
        return Err(anyhow!("OpenAI API key is empty — set it in Settings"));
    }
    Ok((base, key))
}

/// Sends the key when there is one. A server on this computer gets no made-up key.
pub(crate) fn with_key(request: reqwest::RequestBuilder, key: &str) -> reqwest::RequestBuilder {
    if key.is_empty() { request } else { request.bearer_auth(key) }
}

pub(crate) async fn ensure_success(
    mut resp: reqwest::Response,
    secret: &str,
) -> Result<reqwest::Response> {
    let status = resp.status();
    if status.is_success() {
        return Ok(resp);
    }
    let mut raw = Vec::new();
    while raw.len() < MAX_ERROR_BODY_BYTES {
        match resp.chunk().await {
            Ok(Some(chunk)) => {
                let take = (MAX_ERROR_BODY_BYTES - raw.len()).min(chunk.len());
                raw.extend_from_slice(&chunk[..take]);
                if take < chunk.len() {
                    break;
                }
            }
            Ok(None) | Err(_) => break,
        }
    }
    let body = String::from_utf8_lossy(&raw);
    let mut detail = extract_error_detail(&body);
    if !secret.is_empty() && detail.contains(secret) {
        detail = detail.replace(secret, "[REDACTED]");
    }
    let reason = status.canonical_reason().unwrap_or("Error");
    if detail.is_empty() {
        Err(anyhow!("HTTP {} {}", status.as_u16(), reason))
    } else {
        Err(anyhow!("HTTP {} {}: {}", status.as_u16(), reason, detail))
    }
}

fn extract_error_detail(body: &str) -> String {
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
        // Gemini streaming endpoints may wrap errors in a 1-element JSON array: `[{"error": {...}}]`.
        let root = val
            .as_array()
            .and_then(|arr| arr.first())
            .unwrap_or(&val);
        if let Some(err_obj) = root.get("error").and_then(|v| v.as_object()) {
            let mut parts: Vec<String> = Vec::new();
            for field in ["code", "type", "status", "message"] {
                if let Some(s) = err_obj.get(field).and_then(|v| v.as_str()) {
                    let s = s.trim();
                    if !s.is_empty() && !parts.iter().any(|p| p.eq_ignore_ascii_case(s)) {
                        parts.push(s.to_string());
                    }
                }
            }
            if !parts.is_empty() {
                return truncate_snippet(&parts.join(": ")) + &gemini_limit(err_obj);
            }
        }
        for key in ["error", "message", "detail"] {
            if let Some(s) = root.get(key).and_then(|v| v.as_str()) {
                let s = s.trim();
                if !s.is_empty() {
                    return truncate_snippet(s);
                }
            }
        }
    }
    let collapsed = trimmed.split_whitespace().collect::<Vec<_>>().join(" ");
    truncate_snippet(&collapsed)
}

/// Which limit was reached and when it ends, from the details of a Google error.
fn gemini_limit(error: &serde_json::Map<String, Value>) -> String {
    let Some(details) = error.get("details") else { return String::new() };
    if details.to_string().contains("PerDay") {
        return format!(" {DAILY_LIMIT}");
    }
    let delay = details.as_array().into_iter().flatten().find_map(|d| d.get("retryDelay")?.as_str());
    match delay.and_then(|d| d.trim_end_matches('s').parse::<f64>().ok()) {
        Some(secs) => format!(" Resets in {}s.", secs.ceil().max(1.0)),
        None => String::new(),
    }
}

fn truncate_snippet(s: &str) -> String {
    let mut out = String::new();
    for (i, ch) in s.chars().enumerate() {
        if i >= MAX_ERROR_SNIPPET_CHARS {
            out.push('…');
            break;
        }
        out.push(ch);
    }
    out
}

#[derive(Clone, Copy)]
enum SseVendor {
    OpenAi,
    Anthropic,
    Gemini,
}

async fn read_sse_or_json(
    mut resp: reqwest::Response,
    vendor: SseVendor,
    delta_tx: Option<&mpsc::UnboundedSender<TurnDelta>>,
) -> Result<(String, String)> {
    let is_sse = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|ct| ct.to_ascii_lowercase().contains("text/event-stream"));

    if !is_sse {
        let body: Value = resp.json().await?;
        let text = extract_non_stream_text(&body, vendor);
        return Ok((text, String::new()));
    }

    let mut text = String::new();
    let mut thoughts = String::new();
    // Keep raw bytes until a line is complete: a chunk can end inside a multi-byte character.
    let mut buf: Vec<u8> = Vec::new();

    while let Some(chunk) = resp.chunk().await? {
        buf.extend_from_slice(&chunk);
        while let Some(nl) = buf.iter().position(|&b| b == b'\n') {
            let line = String::from_utf8_lossy(&buf[..nl]).trim().to_string();
            buf.drain(..=nl);
            let Some(data) = line.strip_prefix("data:").map(str::trim) else {
                continue;
            };
            if data.is_empty() || data == "[DONE]" {
                continue;
            }
            let Ok(evt) = serde_json::from_str::<Value>(data) else {
                continue;
            };
            stream_error(&evt)?;
            consume_sse_event(&evt, vendor, &mut text, &mut thoughts, delta_tx);
        }
    }

    // Drain any final line without trailing newline
    let tail = String::from_utf8_lossy(&buf);
    if let Some(data) = tail.trim().strip_prefix("data:").map(str::trim) {
        if !data.is_empty() && data != "[DONE]" {
            if let Ok(evt) = serde_json::from_str::<Value>(data) {
                stream_error(&evt)?;
                consume_sse_event(&evt, vendor, &mut text, &mut thoughts, delta_tx);
            }
        }
    }

    Ok((text, thoughts))
}

/// A server can answer HTTP 200 and report a refusal inside the stream, as the CollectivIQ
/// gateway does. Without this the person would see an empty reply and no reason.
fn stream_error(evt: &Value) -> Result<()> {
    let Some(error) = evt.get("error").filter(|e| !e.is_null()) else {
        return Ok(());
    };
    let reason = error
        .get("message")
        .and_then(|m| m.as_str())
        .or_else(|| error.as_str())
        .unwrap_or("The AI service refused the request.");
    let reason: String = reason.chars().take(300).collect();
    match error.get("code").filter(|c| !c.is_null()) {
        Some(code) => Err(anyhow!("HTTP {} · {}", code.to_string().trim_matches('"'), reason)),
        None => Err(anyhow!("{reason}")),
    }
}

fn consume_sse_event(
    evt: &Value,
    vendor: SseVendor,
    text: &mut String,
    thoughts: &mut String,
    delta_tx: Option<&mpsc::UnboundedSender<TurnDelta>>,
) {
    match vendor {
        SseVendor::OpenAi => {
            if let Some(delta) = evt.pointer("/choices/0/delta") {
                if let Some(th) = delta
                    .get("reasoning_content")
                    .or_else(|| delta.get("reasoning"))
                    .and_then(|v| v.as_str())
                {
                    if !th.is_empty() {
                        thoughts.push_str(th);
                        if let Some(tx) = delta_tx {
                            let _ = tx.send(TurnDelta::Thought(th.to_string()));
                        }
                    }
                }
                if let Some(c) = delta.get("content").and_then(|v| v.as_str()) {
                    if !c.is_empty() {
                        text.push_str(c);
                        if let Some(tx) = delta_tx {
                            let _ = tx.send(TurnDelta::Text(c.to_string()));
                        }
                    }
                }
            }
        }
        SseVendor::Anthropic => {
            if evt.get("type").and_then(|v| v.as_str()) == Some("content_block_delta") {
                if let Some(delta) = evt.get("delta") {
                    let dtype = delta.get("type").and_then(|v| v.as_str()).unwrap_or("");
                    if dtype == "thinking_delta" {
                        if let Some(th) = delta.get("thinking").and_then(|v| v.as_str()) {
                            if !th.is_empty() {
                                thoughts.push_str(th);
                                if let Some(tx) = delta_tx {
                                    let _ = tx.send(TurnDelta::Thought(th.to_string()));
                                }
                            }
                        }
                    } else if dtype == "text_delta" {
                        if let Some(c) = delta.get("text").and_then(|v| v.as_str()) {
                            if !c.is_empty() {
                                text.push_str(c);
                                if let Some(tx) = delta_tx {
                                    let _ = tx.send(TurnDelta::Text(c.to_string()));
                                }
                            }
                        }
                    }
                }
            }
        }
        SseVendor::Gemini => {
            if let Some(parts) = evt
                .pointer("/candidates/0/content/parts")
                .and_then(|v| v.as_array())
            {
                for part in parts {
                    let Some(txt) = part.get("text").and_then(|v| v.as_str()) else {
                        continue;
                    };
                    if txt.is_empty() {
                        continue;
                    }
                    if part.get("thought").and_then(|v| v.as_bool()).unwrap_or(false) {
                        thoughts.push_str(txt);
                        if let Some(tx) = delta_tx {
                            let _ = tx.send(TurnDelta::Thought(txt.to_string()));
                        }
                    } else {
                        text.push_str(txt);
                        if let Some(tx) = delta_tx {
                            let _ = tx.send(TurnDelta::Text(txt.to_string()));
                        }
                    }
                }
            }
        }
    }
}

fn extract_non_stream_text(resp: &Value, vendor: SseVendor) -> String {
    match vendor {
        SseVendor::OpenAi => resp
            .pointer("/choices/0/message/content")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        SseVendor::Anthropic => resp
            .pointer("/content/0/text")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        SseVendor::Gemini => resp
            .pointer("/candidates/0/content/parts/0/text")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
    }
}

/// The chat request for an OpenAI-compatible server.
fn openai_request_body(base: &str, req: &TurnRequest, history: &[(String, String)]) -> Value {
    let mut messages: Vec<Value> = Vec::with_capacity(history.len() * 2 + 2);
    if !req.system_prompt.is_empty() {
        messages.push(json!({ "role": "system", "content": req.system_prompt }));
    }
    for (u, a) in history {
        messages.push(json!({ "role": "user", "content": u }));
        messages.push(json!({ "role": "assistant", "content": a }));
    }
    if req.images.is_empty() {
        messages.push(json!({ "role": "user", "content": req.prompt }));
    } else {
        let mut user_parts = vec![json!({ "type": "text", "text": req.prompt })];
        for img in &req.images {
            let detail = if img.base64_data.len() <= 24_000 { "low" } else { "auto" };
            user_parts.push(json!({
                "type": "image_url",
                "image_url": {
                    "url": format!("data:{};base64,{}", img.mime_type, img.base64_data),
                    "detail": detail
                }
            }));
        }
        messages.push(json!({ "role": "user", "content": user_parts }));
    }

    let mut body = json!({
        "model": req.model,
        "messages": messages,
        "stream": true
    });
    if is_openai_reasoning_model(&req.model) {
        body["reasoning_effort"] = json!(openai_reasoning_effort(&req.model, req.effort));
        if req.effort == ReasoningEffort::None {
            body["max_completion_tokens"] = json!(byok_max_output_tokens(&req.prompt));
        }
    } else {
        // Claude and GPT models behind the CollectivIQ gateway refuse a request that sets a
        // temperature (measured December 30, 2026). Every model tried answers without one.
        if !parachute_core::is_collectiviq_gateway(base) {
            body["temperature"] = json!(0.1);
        }
        if req.effort == ReasoningEffort::None {
            body["max_tokens"] = json!(byok_max_output_tokens(&req.prompt));
        }
    }
    body
}

fn is_openai_reasoning_model(model: &str) -> bool {
    let m = model.trim().to_ascii_lowercase();
    m.starts_with("o1")
        || m.starts_with("o3")
        || m.starts_with("o4")
        || m.starts_with("gpt-5")
        || m.starts_with("gpt-6")
}

fn byok_max_output_tokens(prompt: &str) -> u32 {
    let low = prompt.to_ascii_lowercase();
    if low.contains("draw_strokes")
        || low.contains("mspaint")
        || low.contains("blender")
        || low.contains("excalidraw")
        || low.contains("essay")
        || low.contains("story")
    {
        2048
    } else {
        512
    }
}

fn openai_reasoning_effort(model: &str, effort: ReasoningEffort) -> &'static str {
    if effort == ReasoningEffort::None {
        let m = model.trim().to_ascii_lowercase();
        if m.starts_with("o1") || m.starts_with("o3") || m.starts_with("o4") {
            return "low";
        }
    }
    effort.as_str()
}

fn takes_thinking_level(model: &str) -> bool {
    ["gemini-3", "gemini-4", "helium"].iter().any(|family| model.contains(family))
}

/// Gemini 3 and newer take a thinking level instead of a token budget, and no temperature.
pub(crate) fn gemini_generation_config(model: &str, effort: ReasoningEffort) -> Value {
    let m = model.trim().to_ascii_lowercase();
    if takes_thinking_level(&m) {
        let level = match effort {
            // The lowest level there is. Neon and Carbon start at "low".
            ReasoningEffort::None if m.contains("flash") || m.contains("helium") => "minimal",
            ReasoningEffort::None => "low",
            ReasoningEffort::XHigh if m.contains("gemini-3") || m.contains("carbon") => "high",
            effort => effort.as_str(),
        };
        return json!({ "thinkingConfig": { "thinkingLevel": level } });
    }
    let mut config = json!({ "temperature": 0.1 });
    if let Some(budget) = gemini_thinking_budget(&m, effort) {
        config["thinkingConfig"] = json!({ "thinkingBudget": budget });
    }
    config
}

fn gemini_thinking_budget(model: &str, effort: ReasoningEffort) -> Option<u32> {
    let m = model.trim().to_ascii_lowercase();
    if !m.contains("2.5") {
        return None;
    }
    let is_flash = m.contains("flash") || m.contains("lite");
    Some(match effort {
        ReasoningEffort::None => if is_flash { 0 } else { 128 },
        ReasoningEffort::Low => if is_flash { 0 } else { 256 },
        ReasoningEffort::Medium => 1024,
        ReasoningEffort::High => 4096,
        ReasoningEffort::XHigh => 8192,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::ChatImage;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn no_think_mode_maps_cleanly_for_openai_and_gemini() {
        assert_eq!(openai_reasoning_effort("gpt-5.4-mini", ReasoningEffort::None), "none");
        assert_eq!(openai_reasoning_effort("gpt-6-luna", ReasoningEffort::None), "none");
        assert_eq!(openai_reasoning_effort("o3-mini", ReasoningEffort::None), "low");
        assert_eq!(gemini_thinking_budget("gemini-2.5-flash", ReasoningEffort::None), Some(0));
        assert_eq!(gemini_thinking_budget("gemini-2.5-pro", ReasoningEffort::None), Some(128));
    }

    async fn spawn_mock_http(
        responses: Vec<(&'static str, String)>,
    ) -> (String, tokio::task::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = tokio::spawn(async move {
            let mut captured = Vec::new();
            for (content_type, body) in responses {
                let (mut sock, _) = listener.accept().await.unwrap();
                let mut req_bytes = Vec::new();
                let mut tmp = [0u8; 4096];
                let mut content_len = 0usize;
                let mut header_end = None;
                loop {
                    let n = sock.read(&mut tmp).await.unwrap();
                    if n == 0 {
                        break;
                    }
                    req_bytes.extend_from_slice(&tmp[..n]);
                    if header_end.is_none() {
                        if let Some(pos) = req_bytes.windows(4).position(|w| w == b"\r\n\r\n") {
                            header_end = Some(pos + 4);
                            let hdr = String::from_utf8_lossy(&req_bytes[..pos]);
                            for line in hdr.lines() {
                                if let Some((k, v)) = line.split_once(':') {
                                    if k.eq_ignore_ascii_case("content-length") {
                                        content_len = v.trim().parse().unwrap_or(0);
                                    }
                                }
                            }
                        }
                    }
                    if let Some(he) = header_end {
                        if req_bytes.len() >= he + content_len {
                            break;
                        }
                    }
                }
                captured.push(String::from_utf8_lossy(&req_bytes).to_string());
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                sock.write_all(resp.as_bytes()).await.unwrap();
                let _ = sock.shutdown().await;
            }
            captured
        });
        (format!("http://{}", addr), handle)
    }

    /// Serves one SSE response whose events arrive `gap` apart, as a slow model streams.
    async fn spawn_drip_sse(events: Vec<String>, gap: Duration) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut tmp = [0u8; 8192];
            let _ = sock.read(&mut tmp).await;
            sock.write_all(
                b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n",
            )
            .await
            .unwrap();
            for evt in events {
                tokio::time::sleep(gap).await;
                if sock.write_all(evt.as_bytes()).await.is_err() {
                    return;
                }
            }
            let _ = sock.shutdown().await;
        });
        base
    }

    fn openai_turn(base: String) -> (ByokConfig, TurnRequest) {
        (
            ByokConfig {
                openai_api_key: "sk-test".into(),
                openai_base_url: base,
                ..Default::default()
            },
            TurnRequest {
                system_prompt: "SYS".into(),
                prompt: "Go".into(),
                images: vec![],
                model: "gpt-5.4-mini".into(),
                effort: ReasoningEffort::High,
                codex_fast: false,
                new_session: true,
            },
        )
    }

    #[tokio::test]
    async fn a_stream_longer_than_the_idle_timeout_still_completes() {
        // Six events 200 ms apart take about 1.2 s, longer than the 500 ms limit, but the
        // connection is never idle for 500 ms, so the reply must arrive whole.
        let mut events: Vec<String> = ["{", "\\\"done\\\":", "\\\"a", "b", "c\\\"", "}"]
            .iter()
            .map(|t| format!("data: {{\"choices\":[{{\"delta\":{{\"content\":\"{t}\"}}}}]}}\n\n"))
            .collect();
        events.push("data: [DONE]\n\n".into());
        let base = spawn_drip_sse(events, Duration::from_millis(200)).await;
        let (cfg, req) = openai_turn(base);
        let r = WarmByokClient::with_idle_timeout(Duration::from_millis(500))
            .send_turn(&ProviderKind::OpenAiByok, &cfg, &req, None)
            .await
            .unwrap();
        assert_eq!(r.raw_text, "{\"done\":\"abc\"}");
    }

    #[tokio::test]
    async fn a_stalled_stream_still_times_out() {
        let first = "data: {\"choices\":[{\"delta\":{\"content\":\"{\"}}]}\n\n".to_string();
        let base = spawn_drip_sse(
            vec![first, "data: [DONE]\n\n".into()],
            Duration::from_secs(3),
        )
        .await;
        let (cfg, req) = openai_turn(base);
        let started = std::time::Instant::now();
        let err = WarmByokClient::with_idle_timeout(Duration::from_millis(300))
            .send_turn(&ProviderKind::OpenAiByok, &cfg, &req, None)
            .await
            .unwrap_err();
        assert!(started.elapsed() < Duration::from_secs(2), "{err:#}");
    }

    /// Parachute rule: a redirect is never followed. The request carries the person's words and
    /// screen pictures, so a server that answers "go elsewhere" must not be able to move them.
    #[tokio::test]
    async fn a_redirect_is_refused_and_nothing_reaches_the_second_server() {
        let other = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let other_port = other.local_addr().unwrap().port();
        let reached = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let seen = Arc::clone(&reached);
        tokio::spawn(async move {
            if other.accept().await.is_ok() {
                seen.store(true, std::sync::atomic::Ordering::SeqCst);
            }
        });

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let first = tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut buf = [0u8; 8192];
            let n = sock.read(&mut buf).await.unwrap();
            let resp = format!(
                "HTTP/1.1 307 Temporary Redirect\r\nLocation: http://localhost:{other_port}/chat/completions\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            );
            sock.write_all(resp.as_bytes()).await.unwrap();
            let _ = sock.shutdown().await;
            String::from_utf8_lossy(&buf[..n]).to_string()
        });

        let cfg = ByokConfig {
            openai_api_key: "sk-test".into(),
            openai_base_url: base,
            ..Default::default()
        };
        let err = WarmByokClient::new()
            .send_turn(
                &ProviderKind::OpenAiByok,
                &cfg,
                &TurnRequest {
                    system_prompt: String::new(),
                    prompt: "hi".into(),
                    images: vec![],
                    model: "openai/gpt-4.1-mini".into(),
                    effort: ReasoningEffort::Low,
                    codex_fast: false,
                    new_session: true,
                },
                None,
            )
            .await
            .expect_err("a redirect is an error, not a place to go");
        let said = format!("{err:#}");
        assert!(said.contains("HTTP 307"), "{said}");
        assert!(!said.contains("sk-test"), "{said}");

        assert!(first.await.unwrap().to_ascii_lowercase().contains("authorization: bearer sk-test"));
        tokio::time::sleep(Duration::from_millis(150)).await;
        assert!(!reached.load(std::sync::atomic::Ordering::SeqCst), "the second server was contacted");
    }

    /// Measured against the live CollectivIQ gateway on December 30, 2026: Claude and GPT models
    /// refuse a request that sets `temperature`, and every model tried answers without it.
    #[tokio::test]
    async fn the_collectiviq_gateway_is_never_sent_a_temperature() {
        for model in ["claude-haiku-5-5", "gemini-4-neon", "qwen4-max"] {
            let body = openai_request_body(
                parachute_core::COLLECTIVIQ_GATEWAY,
                &TurnRequest {
                    system_prompt: "SYS".into(),
                    prompt: "hi".into(),
                    images: vec![],
                    model: model.into(),
                    effort: ReasoningEffort::Low,
                    codex_fast: false,
                    new_session: true,
                },
                &[],
            );
            assert!(body.get("temperature").is_none(), "{model}: {body}");
            assert_eq!(body["stream"], true);
            assert_eq!(body["model"], model);
        }
        // Another server keeps the low temperature his code chose for it.
        let other = openai_request_body(
            "https://api.aimlapi.com/v1",
            &TurnRequest {
                system_prompt: String::new(),
                prompt: "hi".into(),
                images: vec![],
                model: "llama-4".into(),
                effort: ReasoningEffort::Low,
                codex_fast: false,
                new_session: true,
            },
            &[],
        );
        assert_eq!(other["temperature"], 0.1);
    }

    /// Also measured live: the gateway answers HTTP 200 and puts a refusal inside the stream.
    /// That must reach the person as an error with its reason, not as an empty reply.
    #[tokio::test]
    async fn an_error_inside_the_stream_is_reported_with_its_reason() {
        let sse = "data: {\"error\": {\"message\": \"The upstream model provider rejected this request.\", \"type\": \"invalid_request_error\", \"code\": 400}}\n\ndata: [DONE]\n\n".to_string();
        let (base, _srv) = spawn_mock_http(vec![("text/event-stream", sse)]).await;
        let cfg = ByokConfig { openai_api_key: "sk-test".into(), openai_base_url: base, ..Default::default() };
        let err = WarmByokClient::new()
            .send_turn(
                &ProviderKind::OpenAiByok,
                &cfg,
                &TurnRequest {
                    system_prompt: String::new(),
                    prompt: "hi".into(),
                    images: vec![],
                    model: "any-model".into(),
                    effort: ReasoningEffort::Low,
                    codex_fast: false,
                    new_session: true,
                },
                None,
            )
            .await
            .expect_err("a refusal is an error");
        let said = format!("{err:#}");
        assert!(said.contains("The upstream model provider rejected this request."), "{said}");
        assert!(said.contains("400"), "{said}");
        assert!(!said.contains("sk-test"), "{said}");
    }

    fn one_turn() -> TurnRequest {
        TurnRequest {
            system_prompt: String::new(),
            prompt: "hi".into(),
            images: vec![],
            model: "any-model".into(),
            effort: ReasoningEffort::Low,
            codex_fast: false,
            new_session: true,
        }
    }
    const SAYS_DONE: &str = "data: {\"choices\":[{\"delta\":{\"content\":\"{\\\"done\\\":\\\"ok\\\"}\"}}]}\n\ndata: [DONE]\n\n";

    /// A model on this computer has no key. It must work, and no made-up key may be sent.
    #[tokio::test]
    async fn a_server_on_this_computer_works_without_a_key() {
        let (base, srv) = spawn_mock_http(vec![("text/event-stream", SAYS_DONE.to_string())]).await;
        let cfg = ByokConfig { openai_base_url: base, ..Default::default() };
        let reply = WarmByokClient::new()
            .send_turn(&ProviderKind::OpenAiByok, &cfg, &one_turn(), None)
            .await
            .expect("no key is needed on this computer");
        assert!(reply.raw_text.contains("ok"), "{}", reply.raw_text);
        let sent = srv.await.unwrap().remove(0).to_ascii_lowercase();
        assert!(!sent.contains("authorization:"), "a key header was sent with no key: {sent}");
    }

    /// AI-3: a key goes only to the company it belongs to. An empty address used to mean OpenAI, so
    /// a CollectivIQ key with the address cleared would have been sent there.
    #[test]
    fn an_empty_address_means_collectiviq_never_another_company() {
        for address in ["", "   "] {
            let cfg = ByokConfig { openai_api_key: "ciq-key".into(), openai_base_url: address.into(), ..Default::default() };
            assert_eq!(openai_endpoint(&cfg).unwrap(), (parachute_core::COLLECTIVIQ_GATEWAY, "ciq-key"));
        }
    }

    /// AI-8 holds for every key-based client, not only the OpenAI-compatible one: a custom address
    /// that breaks the rules gets no request, so no key and no picture reach it.
    #[tokio::test]
    async fn anthropic_and_gemini_custom_addresses_follow_the_same_rules() {
        for bad in ["http://api.example.com", "http://user:hunter2@127.0.0.1:9", "ftp://127.0.0.1"] {
            let cfg = ByokConfig {
                anthropic_api_key: "sk-ant-test".into(),
                anthropic_base_url: bad.into(),
                gemini_api_key: "gem-test".into(),
                gemini_base_url: bad.into(),
                ..Default::default()
            };
            for kind in [ProviderKind::AnthropicByok, ProviderKind::GeminiByok] {
                let errors = [
                    WarmByokClient::new().send_turn(&kind, &cfg, &one_turn(), None).await.map(|_| ()).unwrap_err(),
                    crate::cli_runners::run_byok_turn(&kind, &cfg, &one_turn()).await.map(|_| ()).unwrap_err(),
                    crate::test_byok_connection(&kind, &cfg, "any-model").await.map(|_| ()).unwrap_err(),
                ];
                for err in errors {
                    let said = format!("{err:#}");
                    assert!(said.contains("https://"), "{kind:?} {bad}: {said}");
                    assert!(!said.contains("hunter2") && !said.contains("sk-ant-test") && !said.contains("gem-test"), "{said}");
                }
            }
        }
    }

    /// The picture test sends the sample picture and nothing of the person's, and passes only when
    /// the model names red and then blue.
    #[tokio::test]
    async fn the_picture_test_passes_only_for_a_model_that_names_red_then_blue() {
        let reply = |text: &str| serde_json::json!({"choices":[{"message":{"content":text},"finish_reason":"stop"}]}).to_string();
        for (said, passes) in [
            ("Red, blue", true),
            ("The left is RED and the right is Blue.", true),
            ("blue red", false),
            ("I cannot see images.", false),
            ("reddish bluebird", false),
        ] {
            let (base, srv) = spawn_mock_http(vec![("application/json", reply(said))]).await;
            let cfg = ByokConfig { openai_base_url: base, ..Default::default() };
            assert_eq!(sees_sample_picture(&cfg, "local-model").await.unwrap(), passes, "{said}");
            let sent = srv.await.unwrap().remove(0);
            assert!(sent.contains(SAMPLE_PICTURE), "the sample picture was not sent");
            assert!(sent.contains(r#""model":"local-model""#), "{sent}");
            assert!(!sent.to_ascii_lowercase().contains("authorization:"), "a key header with no key");
            assert!(!sent.contains("desktop automation agent"), "the agent's own instructions were sent with a test");
        }
    }

    #[tokio::test]
    async fn the_picture_test_follows_the_address_rules_and_reports_a_refusal() {
        let bad = ByokConfig { openai_api_key: "sk-test".into(), openai_base_url: "http://api.example.com/v1".into(), ..Default::default() };
        let err = sees_sample_picture(&bad, "m").await.unwrap_err();
        assert!(format!("{err:#}").contains("https://"), "{err:#}");
        // An empty or unreadable answer is an error, not a quiet "cannot see".
        for body in [r#"{"choices":[{"message":{"content":"   "}}]}"#, r#"{"choices":[]}"#, "not json"] {
            let (base, _srv) = spawn_mock_http(vec![("application/json", body.to_string())]).await;
            let cfg = ByokConfig { openai_base_url: base, ..Default::default() };
            assert!(sees_sample_picture(&cfg, "m").await.is_err(), "{body}");
        }
        assert!(sees_sample_picture(&ByokConfig { openai_base_url: "http://127.0.0.1:1/v1".into(), ..Default::default() }, " ").await.is_err(), "no model named");
    }

    /// Everywhere else, no key is still an error, and nothing is sent.
    #[tokio::test]
    async fn a_server_elsewhere_still_needs_a_key() {
        for base in ["https://api.prod.collectiviq.ai/v1", "http://192.168.1.20:11434/v1", ""] {
            let cfg = ByokConfig { openai_base_url: base.into(), ..Default::default() };
            let err = WarmByokClient::new()
                .send_turn(&ProviderKind::OpenAiByok, &cfg, &one_turn(), None)
                .await
                .expect_err("no key, not this computer");
            assert!(format!("{err:#}").contains("key"), "{base}: {err:#}");
        }
    }

    /// AI-8: an address Parachute won't use is refused before anything is sent, key included.
    #[tokio::test]
    async fn an_address_that_breaks_the_rules_gets_no_request_and_no_key() {
        for base in ["http://api.example.com/v1", "http://user:hunter2@127.0.0.1:9/v1", "ftp://127.0.0.1/v1"] {
            let cfg = ByokConfig { openai_api_key: "sk-test".into(), openai_base_url: base.into(), ..Default::default() };
            let err = WarmByokClient::new()
                .send_turn(&ProviderKind::OpenAiByok, &cfg, &one_turn(), None)
                .await
                .expect_err("refused");
            let said = format!("{err:#}");
            assert!(said.contains("https://"), "{base}: {said}");
            assert!(!said.contains("sk-test") && !said.contains("hunter2"), "{said}");
        }
    }

    /// The connection test and the one-shot turn send to the same address, under the same rules.
    #[tokio::test]
    async fn the_connection_test_and_the_one_shot_turn_follow_the_same_address_rules() {
        // This computer, no key: both work, and neither sends a key header.
        let models = r#"{"data":[{"id":"local-model"}]}"#.to_string();
        let (base, srv) = spawn_mock_http(vec![("application/json", models)]).await;
        let cfg = ByokConfig { openai_base_url: base, ..Default::default() };
        let said = crate::test_byok_connection(&ProviderKind::OpenAiByok, &cfg, "").await.expect("no key needed");
        assert!(said.contains("1 models visible"), "{said}");
        assert!(!srv.await.unwrap().remove(0).to_ascii_lowercase().contains("authorization:"));

        let answer = r#"{"choices":[{"message":{"content":"{\"done\":\"ok\"}"}}]}"#.to_string();
        let (base, srv) = spawn_mock_http(vec![("application/json", answer)]).await;
        let cfg = ByokConfig { openai_base_url: base, ..Default::default() };
        let reply = crate::cli_runners::run_byok_turn(&ProviderKind::OpenAiByok, &cfg, &one_turn()).await.expect("no key needed");
        assert!(reply.raw_text.contains("ok"), "{}", reply.raw_text);
        assert!(!srv.await.unwrap().remove(0).to_ascii_lowercase().contains("authorization:"));

        // An address that breaks the rules: neither sends anything, with or without a key.
        let bad = ByokConfig {
            openai_api_key: "sk-test".into(),
            openai_base_url: "http://api.example.com/v1".into(),
            ..Default::default()
        };
        for err in [
            crate::test_byok_connection(&ProviderKind::OpenAiByok, &bad, "").await.map(|_| ()).unwrap_err(),
            crate::cli_runners::run_byok_turn(&ProviderKind::OpenAiByok, &bad, &one_turn()).await.map(|_| ()).unwrap_err(),
        ] {
            assert!(format!("{err:#}").contains("https://"), "{err:#}");
        }
        // Elsewhere with no key: still an error.
        let keyless = ByokConfig { openai_base_url: "https://api.prod.collectiviq.ai/v1".into(), ..Default::default() };
        assert!(crate::test_byok_connection(&ProviderKind::OpenAiByok, &keyless, "").await.is_err());
        assert!(crate::cli_runners::run_byok_turn(&ProviderKind::OpenAiByok, &keyless, &one_turn()).await.is_err());
    }

    #[tokio::test]
    async fn openai_byok_streams_sse_and_preserves_multiturn_history() {
        let sse1 = "data: {\"choices\":[{\"delta\":{\"content\":\"{\\\"done\\\":\"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"\\\"step1\\\"}\"}}]}\n\ndata: [DONE]\n\n".to_string();
        let sse2 = "data: {\"choices\":[{\"delta\":{\"content\":\"{\\\"done\\\":\\\"step2\\\"}\"}}]}\n\ndata: [DONE]\n\n".to_string();
        let (base, srv) = spawn_mock_http(vec![
            ("text/event-stream", sse1),
            ("text/event-stream", sse2),
        ])
        .await;

        let client = WarmByokClient::new();
        let cfg = ByokConfig {
            openai_api_key: "sk-test".into(),
            openai_base_url: base,
            ..Default::default()
        };
        let r1 = client
            .send_turn(
                &ProviderKind::OpenAiByok,
                &cfg,
                &TurnRequest {
                    system_prompt: "SYS".into(),
                    prompt: "First turn".into(),
                    images: vec![],
                    model: "gpt-5.4-mini".into(),
                    effort: ReasoningEffort::Low,
                    codex_fast: false,
                    new_session: true,
                },
                None,
            )
            .await
            .unwrap();
        assert_eq!(r1.raw_text, "{\"done\":\"step1\"}");

        let r2 = client
            .send_turn(
                &ProviderKind::OpenAiByok,
                &cfg,
                &TurnRequest {
                    system_prompt: "SYS".into(),
                    prompt: "Second turn".into(),
                    images: vec![],
                    model: "gpt-5.4-mini".into(),
                    effort: ReasoningEffort::Low,
                    codex_fast: false,
                    new_session: false,
                },
                None,
            )
            .await
            .unwrap();
        assert_eq!(r2.raw_text, "{\"done\":\"step2\"}");

        let reqs = srv.await.unwrap();
        assert!(reqs[0].contains("\"reasoning_effort\":\"low\""));
        assert!(!reqs[0].contains("\"temperature\""));
        // Second turn MUST include Turn 1's user + assistant messages in history!
        assert!(reqs[1].contains("First turn"));
        assert!(reqs[1].contains("step1"));
        assert!(reqs[1].contains("Second turn"));
    }

    #[tokio::test]
    async fn anthropic_byok_enables_ephemeral_prompt_caching_and_streams_thinking() {
        let sse = concat!(
            "event: content_block_delta\n",
            "data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"thinking_delta\",\"thinking\":\"plan\"}}\n\n",
            "event: content_block_delta\n",
            "data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"{\\\"done\\\":\\\"ok\\\"}\"}}\n\n"
        )
        .to_string();
        let (base, srv) = spawn_mock_http(vec![("text/event-stream", sse)]).await;

        let client = WarmByokClient::new();
        let cfg = ByokConfig {
            anthropic_api_key: "sk-ant-test".into(),
            anthropic_base_url: base,
            ..Default::default()
        };
        let r = client
            .send_turn(
                &ProviderKind::AnthropicByok,
                &cfg,
                &TurnRequest {
                    system_prompt: "SYS_CACHED".into(),
                    prompt: "Check canvas".into(),
                    images: vec![ChatImage {
                        mime_type: "image/jpeg".into(),
                        base64_data: "XYZ".into(),
                    }],
                    model: "claude-sonnet-5-6".into(),
                    effort: ReasoningEffort::Low,
                    codex_fast: false,
                    new_session: true,
                },
                None,
            )
            .await
            .unwrap();
        assert_eq!(r.thoughts, "plan");
        assert_eq!(r.raw_text, "{\"done\":\"ok\"}");

        let reqs = srv.await.unwrap();
        assert!(reqs[0].contains("\"cache_control\":{\"type\":\"ephemeral\"}"));
        assert!(reqs[0].contains("\"max_tokens\":4096"));
        assert!(reqs[0].contains("\"data\":\"XYZ\""));
    }

    #[tokio::test]
    async fn gemini_byok_streams_sse_thoughts_and_sets_low_thinking_budget() {
        let sse = concat!(
            "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"fast\",\"thought\":true}]}}]}\n\n",
            "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"{\\\"done\\\":\\\"gem\\\"}\"}]}}]}\n\n"
        )
        .to_string();
        let (base, srv) = spawn_mock_http(vec![("text/event-stream", sse)]).await;

        let client = WarmByokClient::new();
        let cfg = ByokConfig {
            gemini_api_key: "AIza-test".into(),
            gemini_base_url: base,
            ..Default::default()
        };
        let r = client
            .send_turn(
                &ProviderKind::GeminiByok,
                &cfg,
                &TurnRequest {
                    system_prompt: "SYS_GEM".into(),
                    prompt: "Go".into(),
                    images: vec![],
                    model: "gemini-2.5-flash".into(),
                    effort: ReasoningEffort::Low,
                    codex_fast: false,
                    new_session: true,
                },
                None,
            )
            .await
            .unwrap();
        assert_eq!(r.thoughts, "fast");
        assert_eq!(r.raw_text, "{\"done\":\"gem\"}");

        let reqs = srv.await.unwrap();
        assert!(reqs[0].contains("streamGenerateContent?alt=sse"));
        assert!(reqs[0].contains("\"thinkingBudget\":0"));
    }

    #[test]
    fn newer_gemini_models_take_a_thinking_level() {
        for (model, effort, level) in [
            ("gemini-helium", ReasoningEffort::Low, "low"),
            ("gemini-helium", ReasoningEffort::None, "minimal"),
            ("gemini-4-carbon", ReasoningEffort::None, "low"),
            ("gemini-helium", ReasoningEffort::XHigh, "xhigh"),
            ("gemini-4-neon", ReasoningEffort::XHigh, "xhigh"),
            ("gemini-4-carbon", ReasoningEffort::XHigh, "high"),
            ("gemini-3.5-flash-lite", ReasoningEffort::XHigh, "high"),
        ] {
            assert_eq!(
                gemini_generation_config(model, effort),
                json!({ "thinkingConfig": { "thinkingLevel": level } }),
                "{model}"
            );
        }
        assert_eq!(
            gemini_generation_config("gemini-2.5-pro", ReasoningEffort::Low),
            json!({ "temperature": 0.1, "thinkingConfig": { "thinkingBudget": 256 } })
        );
    }

    /// "Test API" in Settings shows errors as they are, so they must never contain the key.
    #[tokio::test]
    async fn gemini_errors_do_not_contain_the_api_key() {
        const KEY: &str = "AIza-secret-key";
        let request = TurnRequest {
            system_prompt: String::new(),
            prompt: "Go".into(),
            images: vec![],
            model: "gemini-2.5-flash".into(),
            effort: ReasoningEffort::Low,
            codex_fast: false,
            new_session: true,
        };
        let config = |base: String| ByokConfig {
            gemini_api_key: KEY.into(),
            gemini_base_url: base,
            ..Default::default()
        };

        // The provider rejects the request.
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut bytes = vec![0u8; 4096];
            let n = sock.read(&mut bytes).await.unwrap();
            sock.write_all(b"HTTP/1.1 429 Too Many Requests\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .await
                .unwrap();
            let _ = sock.shutdown().await;
            // Closing with unread request bytes could reset the connection.
            let _ = sock.read_to_end(&mut Vec::new()).await;
            String::from_utf8_lossy(&bytes[..n]).to_string()
        });
        let err = WarmByokClient::new()
            .send_turn(&ProviderKind::GeminiByok, &config(base.clone()), &request, None)
            .await
            .unwrap_err();
        let sent = server.await.unwrap();
        let shown = format!("{err:#}");
        assert!(shown.contains("429"), "{shown}");
        assert!(!shown.contains(KEY), "{shown}");
        assert!(sent.contains(&format!("x-goog-api-key: {KEY}")), "{sent}");
        assert!(!sent.lines().next().unwrap().contains(KEY), "{sent}");

        // The server is gone, so the connection itself fails.
        let err = WarmByokClient::new()
            .send_turn(&ProviderKind::GeminiByok, &config(base.clone()), &request, None)
            .await
            .unwrap_err();
        assert!(!format!("{err:#} {err:?}").contains(KEY), "{err:#}");
        let err = crate::test_byok_connection(&ProviderKind::GeminiByok, &config(base), "")
            .await
            .unwrap_err();
        assert!(!format!("{err:#} {err:?}").contains(KEY), "{err:#}");
    }

    #[tokio::test]
    async fn gemini_connection_test_sends_the_key_as_a_header() {
        let body = r#"{"models":[{"name":"models/gemini-2.5-flash"}]}"#.to_string();
        let (base, srv) = spawn_mock_http(vec![("application/json", body)]).await;
        let cfg = ByokConfig {
            gemini_api_key: "AIza-test".into(),
            gemini_base_url: base,
            ..Default::default()
        };
        let status = crate::test_byok_connection(&ProviderKind::GeminiByok, &cfg, "").await.unwrap();
        assert!(status.contains("1 models visible"), "{status}");
        let reqs = srv.await.unwrap();
        assert!(reqs[0].starts_with("GET /v1beta/models HTTP/1.1"), "{}", reqs[0]);
        assert!(reqs[0].contains("x-goog-api-key: AIza-test"), "{}", reqs[0]);
    }

    /// Answers each request through `reply`, which gets the model name. None keeps the request open.
    async fn gemini_server(
        reply: fn(&str) -> Option<(&'static str, &'static str)>,
    ) -> (ByokConfig, Arc<Mutex<Vec<(String, String)>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let cfg = ByokConfig {
            gemini_api_key: "AIza-test".into(),
            gemini_base_url: format!("http://{}", listener.local_addr().unwrap()),
            gemini_free_key: true,
            ..Default::default()
        };
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = seen.clone();
        tokio::spawn(async move {
            let mut silent = Vec::new();
            loop {
                let (mut sock, _) = listener.accept().await.unwrap();
                let mut request = String::new();
                // The body ends with the closing brace of the JSON object.
                while !request.contains("\r\n\r\n{") || !request.ends_with("}}}") {
                    let mut buf = [0u8; 8192];
                    let n = sock.read(&mut buf).await.unwrap();
                    assert!(n > 0, "{request}");
                    request.push_str(&String::from_utf8_lossy(&buf[..n]));
                }
                let model = request.split("/models/").nth(1).unwrap().split(':').next().unwrap().to_string();
                let answer = reply(&model);
                log.lock().await.push((model, request));
                let Some((status, body)) = answer else {
                    silent.push(sock);
                    continue;
                };
                let head = format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                sock.write_all((head + body).as_bytes()).await.unwrap();
            }
        });
        (cfg, seen)
    }

    const DONE: &str = r#"{"candidates":[{"content":{"parts":[{"text":"done"}]}}]}"#;

    fn gemini_turn(model: &str, new_session: bool) -> TurnRequest {
        TurnRequest {
            system_prompt: String::new(),
            prompt: "Go".into(),
            images: vec![],
            model: model.into(),
            effort: ReasoningEffort::Low,
            codex_fast: false,
            new_session,
        }
    }

    /// Parachute rule AI-5: Parachute never switches to another AI by itself. A model at its limit is
    /// an error the person sees, also with the setting that used to allow a quiet handover.
    #[tokio::test]
    async fn a_model_at_its_limit_is_an_error_and_no_other_model_is_asked() {
        for chosen in ["gemini-3.5-flash-lite", "gemini-helium", "gemini-3.8-flash"] {
            let (cfg, seen) = gemini_server(|_| {
                Some(("429 Too Many Requests", r#"{"error":{"message":"You exceeded your current quota"}}"#))
            })
            .await;
            assert!(cfg.gemini_free_key, "the setting that used to allow the handover is on");
            let client = WarmByokClient::new();
            let err = client
                .send_turn(&ProviderKind::GeminiByok, &cfg, &gemini_turn(chosen, true), None)
                .await
                .expect_err("the limit is an error");
            assert!(format!("{err:#}").contains("429"), "{err:#}");
            let asked: Vec<String> = seen.lock().await.iter().map(|(m, _)| m.clone()).collect();
            assert_eq!(asked, [chosen], "another model was asked");
            assert_eq!(client.take_handover(), None);
        }
    }

    /// Rewritten for Parachute: the original expected another model to take the turn here.
    #[tokio::test]
    async fn a_gemini_model_at_its_limit_is_not_replaced_on_the_next_turn_either() {
        let (cfg, seen) = gemini_server(|model| {
            Some(match model {
                "gemini-3.5-flash-lite" => ("429 Too Many Requests", r#"{"error":{"message":"You exceeded your current quota","details":[{"retryDelay":"23.4s"}]}}"#),
                "gemini-3.1-flash-lite" => ("503 Service Unavailable", "{}"),
                _ => ("200 OK", DONE),
            })
        })
        .await;
        let client = WarmByokClient::new();
        for new_session in [true, false] {
            let turn = gemini_turn("gemini-3.5-flash-lite", new_session);
            let err = client.send_turn(&ProviderKind::GeminiByok, &cfg, &turn, None).await.unwrap_err();
            assert!(format!("{err:#}").contains("exceeded your current quota"), "{err:#}");
        }
        assert_eq!(client.take_handover(), None);
        let seen = seen.lock().await;
        let models: Vec<&str> = seen.iter().map(|(m, _)| m.as_str()).collect();
        assert_eq!(models, ["gemini-3.5-flash-lite", "gemini-3.5-flash-lite"], "only the chosen model, both times");
    }

    #[tokio::test]
    async fn only_free_gemini_keys_use_other_models() {
        let (mut cfg, seen) = gemini_server(|_| Some(("429 Too Many Requests", "{}"))).await;
        cfg.gemini_free_key = false;
        let turn = gemini_turn("gemini-helium", true);
        assert!(WarmByokClient::new().send_turn(&ProviderKind::GeminiByok, &cfg, &turn, None).await.is_err());
        assert_eq!(seen.lock().await.len(), 1);
    }

    /// Rewritten for Parachute: the original expected two other models to be tried here.
    #[tokio::test]
    async fn a_silent_gemini_model_is_an_error_and_no_other_model_is_asked() {
        let (cfg, seen) = gemini_server(|model| match model {
            "gemini-helium" => None,
            "gemini-3.8-flash" => Some(("200 OK", r#"{"candidates":[{"finishReason":"STOP"}]}"#)),
            _ => Some(("200 OK", DONE)),
        })
        .await;
        let mut client = WarmByokClient::new();
        client.gemini_patience = Duration::from_millis(300);
        let turn = gemini_turn("gemini-helium", true);
        // The chosen model gets the wait every AI gets (STREAM_IDLE_TIMEOUT), then its error is shown.
        let started = std::time::Instant::now();
        assert!(client.send_turn(&ProviderKind::GeminiByok, &cfg, &turn, None).await.is_err());
        let seen = seen.lock().await;
        let models: Vec<&str> = seen.iter().map(|(m, _)| m.as_str()).collect();
        assert_eq!(models, ["gemini-helium"]);
        let waited = started.elapsed();
        assert!(waited < STREAM_IDLE_TIMEOUT + Duration::from_secs(10), "waited {waited:?}");
    }

    #[tokio::test]
    async fn a_refused_gemini_key_is_not_tried_on_other_models() {
        let (cfg, seen) = gemini_server(|_| Some(("403 Forbidden", "{}"))).await;
        let turn = gemini_turn("gemini-helium", true);
        assert!(WarmByokClient::new().send_turn(&ProviderKind::GeminiByok, &cfg, &turn, None).await.is_err());
        assert_eq!(seen.lock().await.len(), 1);
    }

    #[test]
    fn google_errors_say_which_limit_was_reached() {
        let detail = |details: &str| {
            extract_error_detail(&format!(r#"[{{"error":{{"code":429,"message":"Quota exceeded","details":[{details}]}}}}]"#))
        };
        let minute = detail(r#"{"quotaId":"GenerateRequestsPerMinutePerProjectPerModel-FreeTier"},{"retryDelay":"23.4s"}"#);
        assert!(minute.ends_with("Quota exceeded Resets in 24s."), "{minute}");
        assert_eq!(gemini_rest(&format!("HTTP 429 Too Many Requests: {minute}")), Some(Duration::from_secs(24)));
        let day = detail(r#"{"violations":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}]},{"retryDelay":"9s"}"#);
        assert_eq!(gemini_rest(&format!("HTTP 429 Too Many Requests: {day}")), Some(Duration::from_secs(3600)));
        assert_eq!(gemini_rest("HTTP 403 Forbidden"), None);
    }

    /// Google can list a model that this key can't use, so the test must ask the selected one.
    #[tokio::test]
    async fn gemini_connection_test_asks_the_selected_model() {
        let list = r#"{"models":[{"name":"models/gemini-2.5-flash"}]}"#.to_string();
        let config = |base: String| ByokConfig {
            gemini_api_key: "AIza-test".into(),
            gemini_base_url: base,
            ..Default::default()
        };

        let answer = r#"{"candidates":[{"content":{"parts":[{"text":"OK"}]}}]}"#.to_string();
        let (base, srv) =
            spawn_mock_http(vec![("application/json", list.clone()), ("application/json", answer)]).await;
        let status =
            crate::test_byok_connection(&ProviderKind::GeminiByok, &config(base), "gemini-helium").await.unwrap();
        assert!(status.contains("gemini-helium answered"), "{status}");
        let reqs = srv.await.unwrap();
        assert!(reqs[1].starts_with("POST /v1beta/models/gemini-helium:generateContent "), "{}", reqs[1]);

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let gone = r#"{"error":{"code":404,"message":"This model models/gemini-2.5-flash is no longer available.","status":"NOT_FOUND"}}"#;
            for (status, body) in [("200 OK", list.as_str()), ("404 Not Found", gone)] {
                let (mut sock, _) = listener.accept().await.unwrap();
                let _ = sock.read(&mut [0u8; 4096]).await.unwrap();
                let head = format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                sock.write_all((head + body).as_bytes()).await.unwrap();
                let _ = sock.shutdown().await;
                // Closing with unread request bytes could reset the connection.
                let _ = sock.read_to_end(&mut Vec::new()).await;
            }
        });
        let err = crate::test_byok_connection(&ProviderKind::GeminiByok, &config(base), "gemini-2.5-flash")
            .await
            .unwrap_err();
        server.await.unwrap();
        assert!(format!("{err:#}").contains("no longer available"), "{err:#}");
    }

    /// Network chunks can end anywhere, including inside a multi-byte UTF-8 character.
    #[tokio::test]
    async fn sse_keeps_characters_split_across_network_chunks() {
        let expected = "café 日本語 🚀";
        let events = [
            (ProviderKind::OpenAiByok, json!({"choices": [{"delta": {"content": expected}}]})),
            (ProviderKind::AnthropicByok, json!({
                "type": "content_block_delta",
                "delta": {"type": "text_delta", "text": expected}
            })),
            (ProviderKind::GeminiByok, json!({
                "candidates": [{"content": {"parts": [{"text": expected}]}}]
            })),
        ];
        for (kind, event) in events {
            // The second form has no trailing newline, so it covers the end-of-stream path.
            for sse in [format!("data: {event}\n\n"), format!("data: {event}")] {
                let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
                let base = format!("http://{}", listener.local_addr().unwrap());
                let server = tokio::spawn(async move {
                    let (mut sock, _) = listener.accept().await.unwrap();
                    let mut request = [0u8; 4096];
                    let _ = sock.read(&mut request).await.unwrap();
                    let mut resp = b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n".to_vec();
                    // One HTTP chunk per byte splits every multi-byte character.
                    for byte in sse.bytes() {
                        resp.extend_from_slice(b"1\r\n");
                        resp.push(byte);
                        resp.extend_from_slice(b"\r\n");
                    }
                    resp.extend_from_slice(b"0\r\n\r\n");
                    sock.write_all(&resp).await.unwrap();
                    let _ = sock.shutdown().await;
                    // Closing with unread request bytes could reset the connection.
                    let _ = sock.read_to_end(&mut Vec::new()).await;
                });
                let cfg = ByokConfig {
                    openai_api_key: "test".into(),
                    openai_base_url: base.clone(),
                    anthropic_api_key: "test".into(),
                    anthropic_base_url: base.clone(),
                    gemini_api_key: "test".into(),
                    freebuff_api_key: String::new(),
                    gemini_base_url: base,
                    gemini_free_key: false,
                };
                let request = TurnRequest {
                    system_prompt: String::new(),
                    prompt: "Go".into(),
                    images: vec![],
                    model: "test-model".into(),
                    effort: ReasoningEffort::Low,
                    codex_fast: false,
                    new_session: true,
                };
                let (delta_tx, mut delta_rx) = mpsc::unbounded_channel();
                let reply = WarmByokClient::new()
                    .send_turn(&kind, &cfg, &request, Some(delta_tx))
                    .await
                    .unwrap();
                server.await.unwrap();
                assert_eq!(reply.raw_text, expected, "{kind:?}");
                assert!(matches!(delta_rx.try_recv(), Ok(TurnDelta::Text(t)) if t == expected));
            }
        }
    }

    #[tokio::test]
    async fn byok_errors_preserve_provider_reason_for_diagnosis_and_redact_keys() {
        use parachute_core::{diagnose_provider_error, FailureDiagnosis, NetworkSnapshot, NetworkStatus};

        let healthy = NetworkSnapshot {
            status: NetworkStatus::Healthy { rtt_ms: 25 },
            ..Default::default()
        };

        let cases = [
            (
                ProviderKind::OpenAiByok,
                "OpenAI",
                "429 Too Many Requests",
                r#"{"error":{"message":"You exceeded your current quota, please check your plan.","type":"insufficient_quota","code":"insufficient_quota"}}"#,
                "sk-secret-openai",
                FailureDiagnosis::QuotaExceeded,
                "quota reached",
            ),
            (
                ProviderKind::AnthropicByok,
                "Anthropic",
                "400 Bad Request",
                r#"{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}"#,
                "sk-ant-secret",
                FailureDiagnosis::QuotaExceeded,
                "quota reached",
            ),
            (
                ProviderKind::GeminiByok,
                "Gemini",
                "400 Bad Request",
                r#"[{"error":{"code":400,"message":"API key not valid. Please pass a valid API key. (AIza-secret-echo)","status":"INVALID_ARGUMENT"}}]"#,
                "AIza-secret-echo",
                FailureDiagnosis::AuthRequired,
                "Settings",
            ),
        ];

        for (kind, provider_name, status_line, body, secret, expected_diag, expected_hint) in cases {
            let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let base = format!("http://{}", listener.local_addr().unwrap());
            let status_owned = status_line.to_string();
            let body_owned = body.to_string();
            let server = tokio::spawn(async move {
                let (mut sock, _) = listener.accept().await.unwrap();
                let mut req_buf = vec![0u8; 4096];
                let _ = sock.read(&mut req_buf).await.unwrap();
                let resp = format!(
                    "HTTP/1.1 {status_owned}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body_owned}",
                    body_owned.len()
                );
                sock.write_all(resp.as_bytes()).await.unwrap();
                let _ = sock.shutdown().await;
                let _ = sock.read_to_end(&mut Vec::new()).await;
            });

            let cfg = ByokConfig {
                openai_api_key: secret.into(),
                openai_base_url: base.clone(),
                anthropic_api_key: secret.into(),
                anthropic_base_url: base.clone(),
                gemini_api_key: secret.into(),
                freebuff_api_key: String::new(),
                gemini_base_url: base,
                gemini_free_key: false,
            };
            let request = TurnRequest {
                system_prompt: String::new(),
                prompt: "Go".into(),
                images: vec![],
                model: "test-model".into(),
                effort: ReasoningEffort::Low,
                codex_fast: false,
                new_session: true,
            };

            let err = WarmByokClient::new()
                .send_turn(&kind, &cfg, &request, None)
                .await
                .unwrap_err();
            server.await.unwrap();

            let shown = format!("{err:#}");
            assert!(!shown.contains(secret), "secret leaked for {provider_name}: {shown}");
            let (diag, msg) = diagnose_provider_error(&shown, "test-model", provider_name, &healthy);
            assert_eq!(diag, expected_diag, "wrong diagnosis for {provider_name} raw={shown} msg={msg}");
            assert!(msg.contains(expected_hint), "unexpected msg for {provider_name}: {msg} (raw={shown})");
        }
    }
}
