//! With a free Gemini key, Helium plans complex tasks and the selected model does the rest.
use parachute_agent::{AgentHarness, ToolExecutor};
use parachute_core::{AppConfig, ProviderKind, SteeringHub, TraceStore};
use parachute_cursor::AppCatalog;
use parachute_providers::ProviderEngine;
use parachute_uia::UiaEngine;
use serde_json::{Value, json};
use std::{sync::Arc, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
    sync::Mutex,
};

const COMPLEX: &str = "Compare the two offers";

/// Starting several UI Automation engines at once fails, so the tests share one.
fn shared_uia() -> UiaEngine {
    static UIA: std::sync::OnceLock<UiaEngine> = std::sync::OnceLock::new();
    UIA.get_or_init(|| UiaEngine::start().unwrap()).clone()
}

/// Answers as Gemini would and records (model, prompt). `reply` returns an HTTP status and the text.
async fn gemini(reply: fn(&str) -> (&'static str, String)) -> (AppConfig, Arc<Mutex<Vec<(String, String)>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut cfg = AppConfig::default();
    cfg.provider = ProviderKind::GeminiByok;
    cfg.model = "gemini-3.5-flash-lite".into();
    cfg.byok.gemini_base_url = format!("http://{}", listener.local_addr().unwrap());
    cfg.byok.gemini_api_key = "test".into();
    cfg.byok.gemini_free_key = true;
    cfg.animate_cursor = false;
    cfg.network_health_monitoring = false;
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = seen.clone();
    tokio::spawn(async move {
        loop {
            let mut stream = BufReader::new(listener.accept().await.unwrap().0);
            let mut head = String::new();
            while !head.ends_with("\r\n\r\n") {
                assert!(stream.read_line(&mut head).await.unwrap() > 0);
            }
            let length = head
                .to_lowercase()
                .lines()
                .find_map(|l| l.strip_prefix("content-length: ").map(|v| v.trim().parse().unwrap()))
                .unwrap();
            let mut body = vec![0; length];
            stream.read_exact(&mut body).await.unwrap();
            let body: Value = serde_json::from_slice(&body).unwrap();
            let model = head.split("/models/").nth(1).unwrap().split(':').next().unwrap().to_string();
            let (status, text) = reply(&model);
            log.lock().await.push((model, body["contents"].to_string()));
            let json = json!({"candidates":[{"content":{"parts":[{"text":text}]}}]}).to_string();
            let response = format!(
                "HTTP/1.1 {status}\r\nContent-Length: {}\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{json}",
                json.len()
            );
            stream.get_mut().write_all(response.as_bytes()).await.unwrap();
        }
    });
    (cfg, seen)
}

/// An invalid window keeps a test from reading the real desktop. Tools don't run there.
const NO_WINDOW: Option<isize> = Some(-1);

/// Runs the goals one after another and returns which models were asked.
async fn asked(
    cfg: &AppConfig, seen: &Mutex<Vec<(String, String)>>, window: Option<isize>, goals: &[&str],
) -> Vec<String> {
    let harness = AgentHarness::new(
        ProviderEngine::new(),
        ToolExecutor::new(shared_uia(), None, AppCatalog::new_indexed()),
        TraceStore::new(),
        SteeringHub::new(),
    );
    for goal in goals {
        let run = harness.run_task(*goal, cfg.clone(), window);
        let out = tokio::time::timeout(Duration::from_secs(20), run).await.unwrap().unwrap();
        assert!(out.success, "{goal}: {}", out.summary);
    }
    seen.lock().await.iter().map(|(model, _)| model.clone()).collect()
}

/// Parachute rule AI-5: Parachute never switches to another AI by itself.
#[tokio::test(flavor = "multi_thread")]
async fn a_complex_task_asks_only_the_selected_model() {
    let (cfg, seen) = gemini(|_| ("200 OK", json!({"done":"Compared."}).to_string())).await;
    assert_eq!(asked(&cfg, &seen, NO_WINDOW, &[COMPLEX]).await, ["gemini-3.5-flash-lite"]);
}

/// Rewritten for Parachute: the original expected a third model to take over here.
#[tokio::test(flavor = "multi_thread")]
async fn a_model_nobody_chose_being_over_its_limit_fails_nothing() {
    let (cfg, seen) = gemini(|model| {
        let status = if model == "gemini-helium" { "429 Too Many Requests" } else { "200 OK" };
        (status, json!({"done":"Compared."}).to_string())
    })
    .await;
    assert_eq!(asked(&cfg, &seen, NO_WINDOW, &[COMPLEX, COMPLEX]).await, ["gemini-3.5-flash-lite"; 2]);
}

/// Changed for Parachute: the stronger model is one the person named, not one picked for them.
#[tokio::test(flavor = "multi_thread")]
async fn a_stronger_model_the_person_named_plans_and_the_selected_model_finishes() {
    let (mut cfg, seen) = gemini(|model| {
        let text = if model == "gemini-helium" {
            json!({"thought":"Next, read the second offer.","steps":[{"tool":"list_apps","args":{"query":"calculator"}}]})
        } else {
            json!({"done":"The first offer is cheaper."})
        };
        ("200 OK", text.to_string())
    })
    .await;
    cfg.stuck_escalation_model = "gemini-helium".into();
    assert_eq!(asked(&cfg, &seen, None, &[COMPLEX]).await, ["gemini-helium", "gemini-3.5-flash-lite"]);
    let seen = seen.lock().await;
    assert!(seen[0].1.contains("[PLAN AHEAD]"), "{}", seen[0].1);
    assert!(seen[1].1.contains("[PLAN FROM A STRONGER MODEL]: Next, read the second offer."), "{}", seen[1].1);
}

#[tokio::test(flavor = "multi_thread")]
async fn everyday_tasks_and_paid_keys_use_the_selected_model() {
    let done = |_: &str| ("200 OK", json!({"done":"Ready."}).to_string());
    let (mut cfg, seen) = gemini(done).await;
    assert_eq!(asked(&cfg, &seen, NO_WINDOW, &["What is a keyboard?"]).await, ["gemini-3.5-flash-lite"]);
    cfg.byok.gemini_free_key = false;
    assert_eq!(asked(&cfg, &seen, NO_WINDOW, &[COMPLEX]).await, ["gemini-3.5-flash-lite"; 2]);
}
