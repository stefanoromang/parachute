#![forbid(unsafe_code)]

mod activity;
mod desktop;

use parachute_core::{Gone, guide_allows, matches_state, observe_gone, phrases};
use std::{
    env,
    io::{self, Write},
    process::ExitCode,
};

type Reply = Result<(bool, String), &'static str>;

const HELP: &str = r#"Parachute — native entry

  parachute                            Run the Guide practice with sample data
  parachute practice [MODE]            Rehearse checks, a Remember proposal and Stop
  parachute capabilities               See what runs here and what needs the desktop
  parachute desktop                    Open the installed Parachute desktop app
  parachute desktop --settings         Request Settings in that same app
  parachute check-mode MODE ACTION...  Classify a group of 1–8 action names, not a grant
  parachute check-state ROLE PREDICATE true|false|unknown
  parachute check-shortcut LANG "PHRASE"  Classify an extra local alias; never run it
  parachute wait-gone SAMPLE...        Evaluate samples; never inspect a window
  parachute activity-summary [OUTCOME...]  Count up to 200 supplied outcomes
  parachute activity-summary --csv     Count an Activity export from standard input
  parachute --version | --licenses

Only desktop launches a GUI, and only from inside its own installation. Setup can
appear first; Settings availability depends on the desktop session. The launcher
does not forward terminal provider keys or custom tool paths. For source: npm start.
The other commands are offline. Modes: guide, dry-run, drive. None changes saved settings.
Actions: label, box, line, wait, expect, "wait for", "wait gone", numbers,
  "hide numbers", zoom, open, move, click, double_click, right_click, press,
  type, scroll, copy_region, record. Check remember on its own.
Roles: button, link, tab, radio, checkbox, menuitem, switch, listitem.
Predicates: selected, unselected, checked, unchecked, expanded, collapsed.
Shortcut languages: auto, fr, ro, ru, ar, id. Use a single precomposed phrase,
  no trailing punctuation. This checks extra aliases only, not the full phrasebook.
Samples: present, absent, duplicate, partial, changed-window, replaced, stop.
  Present and absent mean complete samples of the same synthetic window/target.
  A stop, ambiguous scan, change of target or reappearance ends the check.
Outcomes: Completed, Sent, Unconfirmed, Declined, Stopped, "Timed out",
  Cancelled, Paused, "Not completed", "No change".

Examples:
  parachute check-mode guide label click
  parachute check-state checkbox unchecked false
  parachute check-shortcut fr "descends la page"
  parachute wait-gone present absent
  parachute activity-summary Sent Sent Unconfirmed

For --csv, explicitly pipe a UTF-8 CSV from Settings → Activity. No filename
is accepted. Only outcome totals are printed (64 KiB, 200 rows maximum).
Exit 0: report ready or check matched; 1: blocked, unmatched or output error;
2: invalid input. A desktop launch failure also returns 1. A successful launch
request does not confirm a visible window or approve a desktop action."#;

const CAPABILITIES: &str = "Parachute — native capabilities
Here: offline practice, mode and shortcut classification, control states, disappearance
on supplied samples, and summaries of supplied Activity outcomes or CSV exports.
Desktop app (Electron): graphical Settings and Help, actual approvals and Stop,
saved instructions and workflows, private Activity history, providers, voice,
capture and input. In an installed package, use parachute desktop or parachute
desktop --settings. The launcher can start that app, not send it tasks or approvals.";

#[derive(Clone, Copy)]
enum Mode {
    Guide,
    DryRun,
    Drive,
}

impl Mode {
    fn parse(word: &str) -> Result<Self, &'static str> {
        match word {
            "guide" => Ok(Self::Guide),
            "dry-run" => Ok(Self::DryRun),
            "drive" => Ok(Self::Drive),
            _ => Err("Choose guide, dry-run or drive."),
        }
    }
}

// This checks action *kinds*, never arguments, consent or live targets.
fn mode_check(mode: Mode, actions: &[&str]) -> Reply {
    if !(1..=8).contains(&actions.len()) {
        return Err("Supply one to eight action names.");
    }
    let mut read_only = true;
    for &action in actions {
        if guide_allows(action) {
            continue;
        }
        if !matches!(
            action,
            "open"
                | "move"
                | "click"
                | "double_click"
                | "right_click"
                | "press"
                | "type"
                | "scroll"
                | "copy_region"
                | "record"
                | "remember"
        ) {
            return Err("Unknown action. Use only the listed action names, without arguments.");
        }
        read_only = false;
    }
    // Remember is a separate Settings proposal, not a groupable desktop step.
    let remember = actions.contains(&"remember");
    if remember && actions.len() != 1 {
        return Err("Check Remember on its own.");
    }
    let (ok, verdict) = match mode {
        Mode::Guide if !read_only => (false, "Guide: whole group blocked"),
        Mode::Guide => (true, "Guide: read-only"),
        Mode::DryRun if remember => (
            true,
            "Dry run: Run, then Allow required to save in the desktop app",
        ),
        Mode::DryRun => (
            true,
            "Dry run: preview required; separate desktop checks still apply",
        ),
        Mode::Drive if remember => (true, "Drive: Allow required to save in the desktop app"),
        Mode::Drive => (true, "Drive: desktop checks required"),
    };
    Ok((ok, verdict.into()))
}

fn state_check(role: &str, predicate: &str, value: &str) -> Reply {
    if !matches!(
        role,
        "button" | "link" | "tab" | "radio" | "checkbox" | "menuitem" | "switch" | "listitem"
    ) {
        return Err("Unknown control role.");
    }
    let predicate = [
        "Selected",
        "Unselected",
        "Checked",
        "Unchecked",
        "Expanded",
        "Collapsed",
    ]
    .into_iter()
    .find(|p| p.eq_ignore_ascii_case(predicate))
    .ok_or("Unknown state predicate.")?;
    let actual = match value {
        "true" => Some(true),
        "false" => Some(false),
        "unknown" => None,
        _ => return Err("Use true, false or unknown for the reported state."),
    };
    let ok = matches_state(role, predicate, actual);
    Ok((ok, if ok { "Matched" } else { "Not matched" }.into()))
}

fn shortcut_check(lang: &str, phrase: &str) -> Reply {
    let lang = ["auto", "fr", "ro", "ru", "ar", "id"]
        .iter()
        .position(|&code| code == lang)
        .ok_or("Unknown shortcut language.")? as u32;
    if phrase.trim().is_empty()
        || phrase
            .chars()
            .any(|c| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}'))
    {
        return Err("Supply one nonempty phrase without control characters.");
    }
    let key = phrase.trim().to_lowercase().replace('’', "'");
    let outcome = match phrases::shortcut(lang, &key) {
        0 => return Ok((false, "No match".into())),
        1 => "scroll up",
        2 => "scroll down",
        3 => "open calculator",
        4 => "open browser",
        _ => return Err("Unsupported shortcut classification."),
    };
    Ok((true, format!("Classified: {outcome}")))
}

fn wait_gone(samples: &[&str]) -> Reply {
    if samples.is_empty() {
        return Err("Supply at least one sample.");
    }
    let mut seen = false;
    let mut gone = false;
    let mut blocked = None;
    for &sample in samples {
        // Only these three tokens represent complete scans of the same fixture target.
        // All tokens are validated, even after a failure. No later sample can undo it.
        let count = match sample {
            "present" => 1,
            "absent" => 0,
            "duplicate" => 2,
            other => {
                let reason = match other {
                    "partial" => "Unknown: incomplete scan",
                    "changed-window" => "Unknown: window changed",
                    "replaced" => "Unknown: target changed",
                    "stop" => "Stopped",
                    _ => return Err("Unknown sample. Use the sample names in Help."),
                };
                blocked.get_or_insert(reason);
                continue;
            }
        };
        if blocked.is_some() {
            continue;
        }
        match observe_gone(seen, count) {
            Gone::Waiting => (),
            Gone::Seen if gone => blocked = Some("No longer gone: target reappeared"),
            Gone::Seen => seen = true,
            Gone::Gone => gone = true,
            Gone::Ambiguous => blocked = Some("Unknown: ambiguous target"),
        }
    }
    let text = blocked.unwrap_or(if gone {
        "Gone"
    } else if seen {
        "Waiting: still present"
    } else {
        "Waiting: never seen"
    });
    Ok((blocked.is_none() && gone, text.into()))
}

fn practice(mode: Mode) -> Reply {
    // Both exercises use synthetic data. A successful predicate is not permission
    // to dispatch a desktop batch, including in the practice labelled Drive.
    let (group_ok, group) = mode_check(mode, &["expect", "wait gone"])?;
    let (matched, state) = state_check("checkbox", "checked", "true")?;
    let (gone, wait) = wait_gone(&["present", "absent"])?;
    let (_, remember) = mode_check(mode, &["remember"])?;
    let (continued, stopped) = wait_gone(&["present", "stop", "absent"])?;
    let checked = group_ok && matched && gone;
    let outcomes = [
        if checked { "Completed" } else { "Paused" },
        if !continued { "Stopped" } else { "Unconfirmed" },
    ];
    let summary = activity::summarize(&outcomes)?;
    Ok((
        checked && !continued,
        format!(
            "Parachute Practice — sample data only\n\
Group of two read-only checks — {group}\n\
  Checkbox reports checked: {state}\n\
  Loading indicator, present then absent: {wait}\n\
Remember proposal — {remember}. No instruction saved.\n\
Second wait: Stop before a late absence — {stopped}\n\n\
Sample {summary}\n\n\
These are fixture results, not desktop history. The desktop app handles real reviews and Stop.\n\
Try a different sample: parachute wait-gone present partial absent\n\
For all checks: parachute --help"
        ),
    ))
}

fn run(args: &[&str]) -> Reply {
    match args {
        [] | ["practice"] => practice(Mode::Guide),
        ["practice", mode] => practice(Mode::parse(mode)?),
        ["capabilities"] => Ok((true, CAPABILITIES.into())),
        ["--help" | "-h" | "help"] => Ok((true, HELP.into())),
        ["--version"] => Ok((
            true,
            concat!("Parachute native ", env!("CARGO_PKG_VERSION")).into(),
        )),
        ["--licenses"] => Ok((
            true,
            concat!(
                include_str!("../../../LICENSE"),
                "\n",
                include_str!("../../../app/rust/BUADive-LICENSE.txt")
            )
            .trim_end()
            .into(),
        )),
        ["check-mode", mode, actions @ ..] => mode_check(Mode::parse(mode)?, actions),
        ["check-state", role, predicate, actual] => state_check(role, predicate, actual),
        ["check-shortcut", lang, phrase] => shortcut_check(lang, phrase),
        ["wait-gone", samples @ ..] => wait_gone(samples),
        ["activity-summary", "--csv"] => Ok((true, activity::read_export()?)),
        ["activity-summary", outcomes @ ..] => Ok((true, activity::summarize(outcomes)?)),
        _ => Err("Unknown command or wrong number of arguments."),
    }
}

fn arguments() -> Result<Vec<String>, &'static str> {
    let mut words = Vec::new();
    for word in env::args_os().skip(1) {
        if words.len() > activity::MAX_ROWS || word.len() > 1024 {
            return Err("Too many arguments or an argument is too long.");
        }
        words.push(
            word.into_string()
                .map_err(|_| "Use the listed UTF-8 arguments.")?,
        );
    }
    Ok(words)
}

fn main() -> ExitCode {
    let words = arguments();
    if let Ok(words) = &words {
        match words.as_slice() {
            [cmd] if cmd == "desktop" => return desktop::open(false),
            [cmd, flag] if cmd == "desktop" && flag == "--settings" => return desktop::open(true),
            _ => (),
        }
    }
    match words.and_then(|words| run(&words.iter().map(String::as_str).collect::<Vec<_>>())) {
        Ok((ok, report)) => {
            if writeln!(io::stdout().lock(), "{report}").is_err() || !ok {
                ExitCode::FAILURE
            } else {
                ExitCode::SUCCESS
            }
        }
        Err(reason) => {
            let _ = writeln!(
                io::stderr().lock(),
                "Parachute: {reason} See parachute --help."
            );
            ExitCode::from(2)
        }
    }
}
