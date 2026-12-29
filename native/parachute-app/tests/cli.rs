use std::process::Command;

fn invoke(args: &[&str]) -> (i32, String, String) {
    let output = Command::new(env!("CARGO_BIN_EXE_parachute"))
        .env_clear()
        .args(args)
        .output()
        .expect("start the fixture-only Parachute binary");
    (
        output.status.code().expect("normal exit"),
        String::from_utf8(output.stdout).unwrap(),
        String::from_utf8(output.stderr).unwrap(),
    )
}

#[test]
fn mode_checks_the_whole_batch_without_issuing_a_grant() {
    for (args, code, verdict) in [
        (&["guide", "label", "wait gone"][..], 0, "read-only"),
        (&["guide", "label", "click"][..], 1, "blocked"),
        (&["guide", "remember"][..], 1, "blocked"),
        (&["dry-run", "label"][..], 0, "preview required"),
        (&["drive", "click"][..], 0, "desktop checks required"),
        (&["dry-run", "remember"][..], 0, "Run, then Allow"),
        (&["drive", "remember"][..], 0, "Allow required"),
    ] {
        let mut command = vec!["check-mode"];
        command.extend_from_slice(args);
        let (status, stdout, stderr) = invoke(&command);
        assert_eq!(status, code, "{args:?}: {stderr}");
        assert!(stdout.contains(verdict), "{args:?}: {stdout}");
    }
}

#[test]
fn state_needs_a_reported_bit_from_the_right_kind_of_control() {
    for (role, predicate, value, code) in [
        ("checkbox", "unchecked", "false", 0),
        ("switch", "checked", "true", 0),
        ("radio", "selected", "true", 0),
        ("tab", "unselected", "false", 0),
        ("menuitem", "expanded", "true", 0),
        ("menuitem", "collapsed", "false", 0),
        ("checkbox", "selected", "true", 1),
        ("menuitem", "expanded", "false", 1),
        ("switch", "unchecked", "unknown", 1),
    ] {
        let (status, stdout, stderr) = invoke(&["check-state", role, predicate, value]);
        assert_eq!(status, code, "{role} {predicate} {value}: {stderr}");
        assert_eq!(
            stdout.trim(),
            if code == 0 { "Matched" } else { "Not matched" }
        );
    }
}

#[test]
fn unknown_or_malformed_input_is_rejected_without_echoing_it() {
    for args in [
        &["--settings"][..],
        &["check-mode", "damaged", "label"][..],
        &["check-mode", "drive"][..],
        &["check-mode", "drive", "remember", "label"][..],
        &["check-mode", "dry-run", "click", "fixture-marker"][..],
        &["check-state", "fixture-marker", "checked", "true"][..],
        &["check-state", "switch", "fixture-marker", "true"][..],
        &["check-state", "switch", "checked", "fixture-marker"][..],
        &["practice", "drive", "fixture-marker"][..],
        &["capabilities", "fixture-marker"][..],
        &["--help", "fixture-marker"][..],
        &[
            "check-mode",
            "drive",
            "label",
            "label",
            "label",
            "label",
            "label",
            "label",
            "label",
            "label",
            "label",
        ][..],
    ] {
        let (status, stdout, stderr) = invoke(args);
        assert_eq!(status, 2, "{args:?}");
        assert!(stdout.is_empty());
        assert!(!stderr.contains("fixture-marker"));
        assert!(stderr.contains("--help"));
    }
}

#[test]
fn disappearance_needs_a_prior_unique_sighting_and_stays_true_at_the_last_sample() {
    for (samples, code, words) in [
        (&["absent"][..], 1, "never seen"),
        (&["absent", "absent"][..], 1, "never seen"),
        (&["absent", "present"][..], 1, "still present"),
        (&["present", "present", "absent", "absent"][..], 0, "Gone"),
        (&["absent", "present", "absent"][..], 0, "Gone"),
        (
            &["present", "absent", "present", "absent"][..],
            1,
            "reappeared",
        ),
        (&["duplicate", "absent"][..], 1, "ambiguous"),
        (&["present", "partial", "absent"][..], 1, "incomplete"),
        (
            &["present", "absent", "changed-window"][..],
            1,
            "window changed",
        ),
        (&["present", "replaced", "absent"][..], 1, "target changed"),
        (&["present", "stop", "absent"][..], 1, "Stopped"),
    ] {
        let mut args = vec!["wait-gone"];
        args.extend_from_slice(samples);
        let (status, stdout, stderr) = invoke(&args);
        assert_eq!(status, code, "{samples:?}: {stderr}");
        assert!(stdout.contains(words), "{samples:?}: {stdout}");
    }
}

#[test]
fn even_samples_after_a_terminal_outcome_must_be_valid() {
    for args in [
        &["wait-gone"][..],
        &["wait-gone", "stop", "fixture-marker"][..],
        &["wait-gone", "present", "absent", "fixture-marker"][..],
    ] {
        let (status, stdout, stderr) = invoke(args);
        assert_eq!(status, 2);
        assert!(stdout.is_empty());
        assert!(!stderr.contains("fixture-marker"));
    }
}

#[test]
fn practice_runs_offline_defaults_to_guide_and_never_grants_a_review() {
    let default = invoke(&[]);
    assert_eq!(default, invoke(&["practice"]));
    assert_eq!(default, invoke(&["practice", "guide"]));
    for (mode, gate) in [
        ("guide", "blocked"),
        ("dry-run", "Run, then Allow"),
        ("drive", "Allow required"),
    ] {
        let (code, report, stderr) = invoke(&["practice", mode]);
        assert_eq!(code, 0, "{stderr}");
        for result in [
            "Practice",
            "Matched",
            "Gone",
            gate,
            "No instruction saved",
            "Stopped",
            "Activity outcomes: 2",
            "desktop app",
        ] {
            assert!(
                report.contains(result),
                "{mode} should show {result:?}: {report}"
            );
        }
    }
}

#[test]
fn capabilities_and_help_distinguish_the_binary_from_the_desktop_app() {
    let (code, capabilities, _) = invoke(&["capabilities"]);
    assert_eq!(code, 0);
    assert!(capabilities.contains("Electron"));
    assert!(capabilities.contains("Activity"));
    let (code, help, _) = invoke(&["--help"]);
    assert_eq!(code, 0);
    for name in [
        "practice",
        "capabilities",
        "desktop --settings",
        "check-mode",
        "check-state",
        "wait-gone",
        "activity-summary --csv",
    ] {
        assert!(help.contains(name));
    }
}

#[test]
fn shortcut_check_compares_exact_phrases_and_never_repeats_free_text() {
    // English outcomes from the pinned French command table and its tests.
    for (language, phrase, code, expected) in [
        ("fr", "remonte la page", 0, "Classified: scroll up"),
        ("fr", "descends la page", 0, "Classified: scroll down"),
        (
            "fr",
            "ouvre la calculatrice, s’il te plaît",
            0,
            "Classified: open calculator",
        ),
        ("auto", "lance le navigateur", 0, "Classified: open browser"),
        ("ru", "remonte la page", 1, "No match"),
        ("fr", "ouvre le document d'hier", 1, "No match"),
        ("fr", "fixture-marker", 1, "No match"),
    ] {
        let (status, stdout, _) = invoke(&["check-shortcut", language, phrase]);
        assert_eq!(status, code);
        assert_eq!(stdout.trim(), expected);
    }
    for (language, phrase) in [
        ("other", "remonte la page"),
        ("fr", "remonte\nla page"),
        ("fr", &"a".repeat(1025)[..]),
    ] {
        assert_eq!(invoke(&["check-shortcut", language, phrase]).0, 2);
    }
}
