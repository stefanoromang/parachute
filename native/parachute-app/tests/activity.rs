use std::{
    io::Write,
    process::{Command, Stdio},
};

const HEADER: &str = "timestamp_utc,category,action,outcome,reviewed\r\n";
const ROW: &str = "2024-02-29T14:05:09.123Z,Desktop,Type text,Sent,true\r\n";

fn summary(words: &[&str], input: &[u8]) -> (i32, String, String) {
    let mut child = Command::new(env!("CARGO_BIN_EXE_parachute"))
        .env_clear()
        .arg("activity-summary")
        .args(words)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    // The reader may close early on an oversized document.
    let _ = child.stdin.take().unwrap().write_all(input);
    let output = child.wait_with_output().unwrap();
    (
        output.status.code().unwrap(),
        String::from_utf8(output.stdout).unwrap(),
        String::from_utf8(output.stderr).unwrap(),
    )
}

#[test]
fn an_export_and_its_list_of_outcomes_have_the_same_counts() {
    let csv = format!(
        "{HEADER}{ROW}{ROW}2026-12-29T00:00:00.000Z,Workflow,Run workflow,Unconfirmed,false\r\n2026-12-29T00:00:01.000Z,Browser,Click,Completed,true\r\n"
    );
    let report = summary(&["--csv"], csv.as_bytes());
    assert_eq!(
        report,
        summary(&["Sent", "Sent", "Unconfirmed", "Completed"], &[])
    );
    assert_eq!(report.0, 0, "{}", report.2);
    assert_eq!(
        report.1,
        "Activity outcomes: 4\nCompleted: 1\nSent: 2\nUnconfirmed: 1\n"
    );
    assert_eq!(
        summary(&["--csv"], HEADER.as_bytes()).1.trim(),
        "Activity outcomes: 0"
    );
    assert_eq!(
        summary(
            &["--csv"],
            format!("{HEADER}{}", ROW.repeat(200)).as_bytes()
        )
        .1
        .trim(),
        "Activity outcomes: 200\nSent: 200"
    );
}

#[test]
fn malformed_private_or_oversized_exports_emit_no_partial_report_or_row_content() {
    for data in [
        String::new(),
        HEADER.replace("reviewed", "fixture-marker"),
        format!("{HEADER}{ROW}{}", ROW.replace("02-29", "02-30")),
        format!("{HEADER}{ROW}{}", ROW.replace("Desktop", "fixture-marker")),
        format!(
            "{HEADER}{ROW}{}",
            ROW.replace("Type text", "fixture-marker")
        ),
        format!("{HEADER}{ROW}{}", ROW.replace("Sent", "fixture-marker")),
        format!("{HEADER}{ROW}{}", ROW.replace("true", "yes")),
        format!(
            "{HEADER}{ROW}{}",
            ROW.replace("true", "true,fixture-marker")
        ),
        format!("{HEADER}{ROW}\r\n"),
        format!("{HEADER}{}", ROW.repeat(201)),
        format!("{HEADER}{}", "x".repeat(65_537)),
    ] {
        let (status, stdout, stderr) = summary(&["--csv"], data.as_bytes());
        assert_eq!(status, 2);
        assert!(stdout.is_empty());
        assert!(!stderr.contains("fixture-marker"));
    }
    assert_eq!(summary(&["--csv"], &[0xff]).0, 2);
    assert_eq!(summary(&["Completed", "fixture-marker"], &[]).0, 2);
    assert_eq!(summary(&["--csv", "/fixture-marker"], &[]).0, 2);
}
