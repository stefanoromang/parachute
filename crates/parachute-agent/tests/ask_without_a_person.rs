//! Parachute rule ASK-1: only a person can approve. When nobody can be asked, the answer is no.
use parachute_agent::{AgentHarness, ToolExecutor};
use parachute_core::{AppConfig, ProviderKind, SteeringHub, TraceEventKind, TraceStore};
use parachute_cursor::AppCatalog;
use parachute_providers::ProviderEngine;
use parachute_uia::UiaEngine;
use serde_json::json;
use std::time::Duration;
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
};

/// A stand-in AI on this computer. It first asks for `step`, then says it finished.
async fn stand_in(step: serde_json::Value) -> AppConfig {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut cfg = AppConfig::default();
    cfg.provider = ProviderKind::OpenAiByok;
    cfg.model = "test-model".into();
    cfg.byok.openai_base_url = format!("http://{}", listener.local_addr().unwrap());
    cfg.byok.openai_api_key = "test".into();
    cfg.animate_cursor = false;
    cfg.network_health_monitoring = false;
    tokio::spawn(async move {
        for turn in 0.. {
            let Ok((socket, _)) = listener.accept().await else { return };
            let mut stream = BufReader::new(socket);
            let mut head = String::new();
            while !head.ends_with("\r\n\r\n") {
                if stream.read_line(&mut head).await.unwrap_or(0) == 0 {
                    break;
                }
            }
            let length = head
                .to_lowercase()
                .lines()
                .find_map(|l| l.strip_prefix("content-length: ").and_then(|v| v.trim().parse().ok()))
                .unwrap_or(0);
            let mut body = vec![0; length];
            let _ = stream.read_exact(&mut body).await;
            let content = if turn == 0 {
                json!({"steps":[step.clone()]}).to_string()
            } else {
                json!({"done":"finished"}).to_string()
            };
            let reply = json!({"choices":[{"message":{"content":content}}]}).to_string();
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{reply}",
                reply.len()
            );
            let _ = stream.get_mut().write_all(response.as_bytes()).await;
        }
    });
    cfg
}

/// Starting several UI Automation engines at once fails on Windows, so the tests share one.
fn shared_uia() -> UiaEngine {
    static UIA: std::sync::OnceLock<UiaEngine> = std::sync::OnceLock::new();
    UIA.get_or_init(|| UiaEngine::start().unwrap()).clone()
}

fn harness() -> AgentHarness {
    AgentHarness::new(
        ProviderEngine::new(),
        ToolExecutor::new(shared_uia(), None, AppCatalog::new_indexed()),
        TraceStore::new(),
        SteeringHub::new(),
    )
}

/// An invalid window keeps the test from reading the real desktop.
const NO_WINDOW: Option<isize> = Some(-1);

#[tokio::test(flavor = "multi_thread")]
async fn a_step_that_needs_a_yes_does_not_run_when_nobody_can_be_asked() {
    // His own list says reading the clipboard needs a person's yes.
    let cfg = stand_in(json!({"tool":"clipboard_read","args":{}})).await;
    let harness = harness();
    let run = harness.run_task("Read what I copied", cfg, NO_WINDOW);
    let out = tokio::time::timeout(Duration::from_secs(20), run).await.unwrap().unwrap();

    let trace = harness.traces.latest_run().unwrap();
    let ran: Vec<&str> = trace
        .events
        .iter()
        .filter(|e| e.kind == TraceEventKind::ToolCall)
        .filter_map(|e| e.tool_name.as_deref())
        .collect();
    assert!(!ran.contains(&"clipboard_read"), "the step ran with nobody asked: {ran:?}");
    assert!(!out.success, "{}", out.summary);
    assert!(out.summary.contains("nobody could be asked"), "{}", out.summary);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_person_saying_no_stops_the_step_and_saying_yes_lets_it_run() {
    for (answer, should_run) in [(false, false), (true, true)] {
        let cfg = stand_in(json!({"tool":"clipboard_read","args":{}})).await;
        let asked = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let count = asked.clone();
        let harness = harness().with_confirm_handler(move |_, _, _| {
            count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            answer
        });
        let run = harness.run_task("Read what I copied", cfg, NO_WINDOW);
        let _ = tokio::time::timeout(Duration::from_secs(20), run).await.unwrap().unwrap();
        let trace = harness.traces.latest_run().unwrap();
        let ran = trace.events.iter().any(|e| e.kind == TraceEventKind::ToolCall && e.tool_name.as_deref() == Some("clipboard_read"));
        assert_eq!(asked.load(std::sync::atomic::Ordering::SeqCst), 1, "asked once");
        assert_eq!(ran, should_run, "answer {answer}");
    }
}
