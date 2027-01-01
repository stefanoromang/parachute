//! Opt-in live check: CollectivIQ's model list, as Settings shows it after a key is added.
//! One small request; never runs by default or in CI.
//!   PARACHUTE_CIQ_KEY=... cargo test -p parachute-providers --test collectiviq_models_live -- --ignored --nocapture
use parachute_core::{ByokConfig, COLLECTIVIQ_GATEWAY};

#[tokio::test]
#[ignore = "live: needs a CollectivIQ key"]
async fn collectiviq_lists_its_own_models() {
    let key = std::env::var("PARACHUTE_CIQ_KEY").expect("set PARACHUTE_CIQ_KEY");
    let byok = ByokConfig { openai_api_key: key, openai_base_url: COLLECTIVIQ_GATEWAY.into(), ..Default::default() };
    let models = parachute_providers::discovery::served_models(&byok).await.expect("CollectivIQ listed its models");
    let names: Vec<String> = models.iter().map(|m| format!("{} ({})", m.name, m.id)).collect();
    println!("{} models: {}", models.len(), names.join(", "));
    assert!(models.iter().any(|m| m.id == "claude-haiku-5-5"), "a model CollectivIQ serves is missing");
    assert!(!models.iter().any(|m| m.id.ends_with(":high")), "a model is listed once per effort");
    assert!(!models.iter().any(|m| m.id == "gpt-4o-mini"), "the old fixed list is still shown");
}
