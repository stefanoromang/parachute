//! Opt-in live check of "Use this model" against a model running on this computer. One small
//! request with the built-in sample picture; no key, no screen, nothing acted on.
//!
//! It never runs by default or in CI. Run it on purpose, with the address and model:
//!   PARACHUTE_LOCAL_URL=http://127.0.0.1:8081/v1 PARACHUTE_LOCAL_MODEL=... \
//!     cargo test -p parachute-providers --test local_picture_live -- --ignored --nocapture
use parachute_core::ByokConfig;

#[tokio::test]
#[ignore = "live: needs a model running on this computer"]
async fn a_local_model_describes_the_sample_picture() {
    let url = std::env::var("PARACHUTE_LOCAL_URL").expect("set PARACHUTE_LOCAL_URL");
    let model = std::env::var("PARACHUTE_LOCAL_MODEL").expect("set PARACHUTE_LOCAL_MODEL");
    let byok = ByokConfig { openai_base_url: url, ..Default::default() };
    let started = std::time::Instant::now();
    let sees = parachute_providers::byok::sees_sample_picture(&byok, &model).await.expect("the model answered");
    println!("{model}: described the sample picture: {sees} ({} ms)", started.elapsed().as_millis());
    assert!(sees, "{model} answered but did not name red and then blue");
}
