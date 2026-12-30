//! Opt-in live check against the CollectivIQ gateway. Costs one or two small requests.
//!
//! It never runs by default or in CI. Run it on purpose, with your own key:
//!   PARACHUTE_CIQ_KEY=... PARACHUTE_CIQ_MODEL=... \
//!     cargo test -p parachute-providers --test collectiviq_live -- --ignored --nocapture
//!
//! It sends one fixed sentence and one generated picture, never the screen, and acts on nothing.
use parachute_core::{ByokConfig, ProviderKind, ReasoningEffort, COLLECTIVIQ_GATEWAY};
use parachute_providers::{byok::WarmByokClient, extract_decision, AgentDecision, ChatImage, TurnRequest};

/// The same instruction shape Parachute sends, cut down to what one answer needs.
const SYSTEM: &str = r#"You are Parachute, a desktop automation agent.
Output ONLY ONE raw JSON object (no prose, no markdown fences).
- Actions: {"steps":[{"tool":"<name>","args":{...}}]}
- Finished: {"done":"concise result"}
TOOLS: click {x,y} | type_text {text} | done {summary}"#;

const SAMPLE_PNG: &str = "iVBORw0KGgoAAAANSUhEUgAAAMgAAABkCAIAAABM5OhcAAAA0UlEQVR42u3SQREAIAwEMYqQE4PwKkEMFvrkkUjY2brJYuakRRjaEmAsjIWxwFgYC2OBsTAWxgJjYSyMBcbCWBgLjIWxMBYYC2NhLDAWxsJYYCyMhbHAWBgLY4GxMBbGAmNhLIwFxsJYGAuMhbEwFhgLY2EsMBbGwlhgLIyFscBYGAtjgbEwFsYCY2EsjAXGwlgYC4yFsTAWGAtjYSwwFsbCWGAsjIWxwFgYC2OBsTAWxgJjYSyMBcbCWBgLY4GxMBbGAmNhLIwFxsJYGAuMxd8efRgC/gW7Vy8AAAAASUVORK5CYII=";

fn settings() -> Option<(ByokConfig, String)> {
    let key = std::env::var("PARACHUTE_CIQ_KEY").ok().filter(|k| !k.trim().is_empty())?;
    let model = std::env::var("PARACHUTE_CIQ_MODEL").ok().filter(|m| !m.trim().is_empty())?;
    let byok = ByokConfig { openai_api_key: key, openai_base_url: COLLECTIVIQ_GATEWAY.into(), ..Default::default() };
    Some((byok, model))
}

async fn ask(prompt: &str, images: Vec<ChatImage>) -> (AgentDecision, String, u64) {
    let (byok, model) = settings().expect("set PARACHUTE_CIQ_KEY and PARACHUTE_CIQ_MODEL");
    let key = byok.openai_api_key.clone();
    let reply = WarmByokClient::new()
        .send_turn(
            &ProviderKind::OpenAiByok,
            &byok,
            &TurnRequest {
                system_prompt: SYSTEM.into(),
                prompt: prompt.into(),
                images,
                model,
                effort: ReasoningEffort::Low,
                codex_fast: false,
                new_session: true,
            },
            None,
        )
        .await
        .unwrap_or_else(|e| panic!("the gateway refused the request: {}", format!("{e:#}").replace(&key, "[key]")));
    let raw = reply.raw_text.replace(&key, "[key]");
    let decision = extract_decision(&raw).unwrap_or_else(|e| panic!("the reply is not a plan Parachute can read ({e}): {raw}"));
    (decision, raw, reply.elapsed_ms)
}

/// Words only: the gateway accepts the streaming request and returns a plan in Parachute's format.
#[tokio::test]
#[ignore = "live: needs a CollectivIQ key and uses the account's allowance"]
async fn the_gateway_answers_in_parachutes_format() {
    let (decision, raw, ms) = ask("Reply that you are ready. Use the Finished form.", vec![]).await;
    println!("reply in {ms} ms: {raw}");
    assert!(matches!(decision, AgentDecision::Done { .. }), "expected the Finished form, got: {raw}");
}

/// A picture: the gateway passes it to the model, and the model can point at something in it.
#[tokio::test]
#[ignore = "live: needs a CollectivIQ key and uses the account's allowance"]
async fn the_model_sees_a_picture_and_proposes_one_click() {
    // A fixed 200 x 100 PNG: left half red, right half blue. Nothing from the screen.
    let picture = ChatImage { mime_type: "image/png".into(), base64_data: SAMPLE_PNG.into() };
    let (decision, raw, ms) = ask(
        "The picture is 200 wide and 100 tall. Click once in the middle of the BLUE half. Use the Actions form with one click step, x and y in picture pixels.",
        vec![picture],
    )
    .await;
    println!("reply in {ms} ms: {raw}");
    let AgentDecision::Steps { steps, .. } = decision else { panic!("expected one click step, got: {raw}") };
    assert_eq!(steps.len(), 1, "{raw}");
    assert_eq!(steps[0].tool, "click", "{raw}");
    let x = steps[0].args.get("x").and_then(|v| v.as_f64()).unwrap_or(-1.0);
    assert!((100.0..=200.0).contains(&x), "the click is not on the blue half (x = {x}): {raw}");
}
