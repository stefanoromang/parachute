//! Parachute rules that the code it began from did not keep. Each test names its rule in PRODUCT.md.
//! These run the built program, the way a person or another program would start it.
use std::process::Command;

fn parachute(args: &[&str]) -> std::process::Output {
    Command::new(env!("CARGO_BIN_EXE_parachute"))
        .args(args)
        // A scratch home, so no test reads or writes this computer's settings.
        .env("APPDATA", std::env::temp_dir().join("parachute-rules-test"))
        .env("XDG_CONFIG_HOME", std::env::temp_dir().join("parachute-rules-test"))
        .env("HOME", std::env::temp_dir().join("parachute-rules-test"))
        .output()
        .expect("the parachute program starts")
}

/// ASK-1, RUN-3: no outside program can drive the desktop through Parachute.
#[test]
fn mcp_and_connect_are_not_commands() {
    for args in [&["mcp"][..], &["mcp", "--http", "127.0.0.1:0"], &["connect", "claude", "--dry-run"]] {
        let run = parachute(args);
        let said = String::from_utf8_lossy(&run.stderr);
        assert_eq!(run.status.code(), Some(2), "{args:?} must be refused as unknown: {said}");
        assert!(said.contains("unrecognized subcommand"), "{args:?}: {said}");
    }
}

/// UPD-2: nothing in the program asks GitHub for a release, downloads one or installs one.
#[test]
fn the_program_has_no_release_download_code() {
    let program = std::fs::read(env!("CARGO_BIN_EXE_parachute")).unwrap();
    for text in ["releases/latest", "releases/download", "api.github.com/repos"] {
        assert!(
            !program.windows(text.len()).any(|part| part == text.as_bytes()),
            "the program still contains {text:?}"
        );
    }
}

/// UPD-2: there is no command that makes update keys or signs a release either.
#[test]
fn release_signing_commands_are_gone() {
    for name in ["release-keygen", "sign-release"] {
        let run = parachute(&[name, "--help"]);
        let said = String::from_utf8_lossy(&run.stderr);
        assert_eq!(run.status.code(), Some(2), "{name}: {said}");
        assert!(said.contains("unrecognized subcommand"), "{name}: {said}");
    }
}
