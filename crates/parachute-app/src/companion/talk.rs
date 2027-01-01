//! Parachute: Talk, a spoken conversation with NVIDIA PersonaPlex running on this computer.
//!
//! Talk is kept apart from everything that acts. While it is open no task starts (typed,
//! spoken or from the shortcut), the task microphone stays off, no Allow or Deny question
//! opens, and Parachute makes no interface sound. PersonaPlex never sees the screen and never
//! sends input. It runs in a helper started on open and stopped on close; closing the helper's
//! input ends it, so quitting Parachute ends it too.
use super::*;
use std::sync::atomic::{AtomicBool, Ordering};

/// Whether Talk is open. Read by the task runner, the shortcut and the question card, which
/// run on other threads.
static OPEN: AtomicBool = AtomicBool::new(false);

pub(crate) fn is_open() -> bool {
    OPEN.load(Ordering::SeqCst)
}

/// What the Talk page shows.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) enum TalkState {
    /// Closed, or never opened.
    #[default]
    Closed,
    /// The helper is loading the model.
    Starting,
    /// Listening and answering.
    Talking,
    /// Ended, with the reason in words for the person.
    Ended(String),
}

/// One line the helper prints, as JSON.
#[derive(Debug, PartialEq)]
pub(crate) enum Heard {
    Ready,
    Words(String),
    Level(f32),
    Ended(String),
}

/// Reads one line from the helper. Anything that isn't one of its four events is ignored, so
/// a stray line can never be shown or acted on.
pub(crate) fn read_line(line: &str) -> Option<Heard> {
    let v: serde_json::Value = serde_json::from_str(line.trim()).ok()?;
    match v.get("event")?.as_str()? {
        "ready" => Some(Heard::Ready),
        "words" => Some(Heard::Words(v.get("text")?.as_str()?.chars().take(200).collect())),
        "level" => Some(Heard::Level(v.get("you")?.as_f64()?.clamp(0., 1.) as f32)),
        "ended" => Some(Heard::Ended(v.get("why").and_then(|w| w.as_str()).unwrap_or("closed").chars().take(200).collect())),
        _ => None,
    }
}

/// Words for the person when Talk ends, from the helper's reason.
pub(crate) fn ended_words(why: &str) -> String {
    if why == "closed" {
        "Talk ended.".into()
    } else if why.starts_with("model") {
        "PersonaPlex isn’t installed on this computer yet.".into()
    } else if why.starts_with("audio") {
        "Talk couldn’t use the microphone or the speaker. Check Settings → Voice.".into()
    } else if why.starts_with("setup") {
        "Talk isn’t set up on this computer yet.".into()
    } else {
        "Talk stopped.".into()
    }
}

/// Where Talk's pieces live on this computer: the helper's own Python (with MLX), the helper
/// script, and the converted model. Nothing here is downloaded by Parachute.
pub(crate) struct Install {
    pub python: std::path::PathBuf,
    pub script: std::path::PathBuf,
    pub model: std::path::PathBuf,
}

impl Install {
    /// `~/.parachute/talk/.venv/bin/python`, `~/.parachute/talk/parachute_talk.py` and
    /// `~/.cache/goyaah/personaplex-7b-v1`. `None` when any of them is missing.
    pub(crate) fn find() -> Option<Self> {
        let home = parachute_core::paths::home_dir()?;
        let root = home.join(".parachute").join("talk");
        let found = Self {
            python: root.join(".venv").join("bin").join("python"),
            script: root.join("parachute_talk.py"),
            model: home.join(".cache").join("goyaah").join("personaplex-7b-v1"),
        };
        (found.python.is_file() && found.script.is_file() && found.model.join("model.q8.safetensors").is_file())
            .then_some(found)
    }
}

impl CompanionState {
    /// Opens Talk: stops the task microphone and marks Talk open before the helper starts, so
    /// nothing that acts can begin in between.
    pub(crate) fn open_talk(&mut self) {
        if self.live_status.running {
            self.toast = Some("Talk opens when the task in progress has ended.".into());
            return;
        }
        OPEN.store(true, Ordering::SeqCst);
        if let Some(deps) = &self.deps {
            deps.voice.stop_listening();
        }
        self.talk = TalkState::Starting;
        self.talk_words.clear();
        self.start_talk_helper();
    }

    /// Starts the helper and forwards what it says to the page. Its input is kept open; when
    /// Talk closes, the input is closed and the helper ends. If the helper exits by itself, or
    /// can't start, Talk closes with the reason in words.
    fn start_talk_helper(&mut self) {
        let (Some(deps), Some(handle)) = (self.deps.clone(), self.app_handle.clone()) else { return };
        let Some(install) = Install::find() else {
            self.talk_heard(Heard::Ended("setup: not installed".into()));
            return;
        };
        let (stop_tx, stop_rx) = tokio::sync::oneshot::channel::<()>();
        self.talk_stop = Some(stop_tx);
        let voice = self.cfg_snapshot.voice.talk_voice.clone();
        deps.runtime.spawn(async move {
            use tokio::io::{AsyncBufReadExt, BufReader};
            let child = tokio::process::Command::new(&install.python)
                .arg(&install.script)
                .arg("--model-dir").arg(&install.model)
                .arg("--voice").arg(if voice.is_empty() { "NATF2".to_string() } else { voice })
                // Only what the helper needs: no keys, no tokens, no Parachute settings.
                .env_clear()
                .env("HOME", std::env::var_os("HOME").unwrap_or_default())
                .env("PATH", "/usr/bin:/bin")
                .env("HF_HUB_OFFLINE", "1")
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::piped())
                .stderr(std::process::Stdio::null())
                .kill_on_drop(true)
                .spawn();
            let mut child = match child {
                Ok(child) => child,
                Err(e) => {
                    let why = format!("setup: {e}");
                    handle.update(move |s, _| s.talk_heard(Heard::Ended(why)));
                    return;
                }
            };
            let stdin = child.stdin.take();
            let mut lines = BufReader::new(child.stdout.take().expect("piped")).lines();
            let mut stop_rx = stop_rx;
            let mut ended = false;
            loop {
                tokio::select! {
                    _ = &mut stop_rx => break,
                    line = lines.next_line() => match line {
                        Ok(Some(line)) => if let Some(heard) = read_line(&line) {
                            ended = matches!(heard, Heard::Ended(_));
                            handle.update(move |s, _| if is_open() || matches!(heard, Heard::Ended(_)) { s.talk_heard(heard) });
                            if ended { break; }
                        },
                        _ => break,
                    },
                }
            }
            drop(stdin);
            if tokio::time::timeout(std::time::Duration::from_secs(3), child.wait()).await.is_err() {
                let _ = child.kill().await;
            }
            if !ended {
                handle.update(|s, _| if is_open() { s.talk_heard(Heard::Ended("closed".into())) });
            }
        });
    }

    /// Closes Talk. Safe to call more than once.
    pub(crate) fn close_talk(&mut self) {
        OPEN.store(false, Ordering::SeqCst);
        if let Some(stop) = self.talk_stop.take() {
            let _ = stop.send(());
        }
        if !matches!(self.talk, TalkState::Ended(_)) {
            self.talk = TalkState::Closed;
        }
    }

    /// What the helper said, applied to the page.
    pub(crate) fn talk_heard(&mut self, heard: Heard) {
        match heard {
            Heard::Ready => self.talk = TalkState::Talking,
            Heard::Words(words) => {
                self.talk_words.push_str(&words);
                // The page shows the last few sentences, not the whole conversation.
                let over = self.talk_words.chars().count().saturating_sub(600);
                if over > 0 {
                    self.talk_words = self.talk_words.chars().skip(over).collect();
                }
            }
            Heard::Level(level) => self.talk_level = level,
            Heard::Ended(why) => {
                OPEN.store(false, Ordering::SeqCst);
                self.talk_stop = None;
                self.talk = TalkState::Ended(ended_words(&why));
            }
        }
    }
}

/// Tests that open Talk take this first: whether Talk is open is shared by the whole process.
#[cfg(test)]
pub(crate) static IN_TESTS: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

#[cfg(test)]
pub(crate) fn reset_for_tests() {
    OPEN.store(false, Ordering::SeqCst);
}

/// The Talk page: what it is, one button, the level meter, and PersonaPlex's words.
pub(super) fn pane(s: &CompanionState, k: &Kit, stack: bool) -> El {
    let open = is_open() || matches!(s.talk, TalkState::Starting | TalkState::Talking);
    let status = match &s.talk {
        TalkState::Closed => "Talk to Parachute out loud. It answers in a natural voice, on this computer.".to_string(),
        TalkState::Starting => "Starting PersonaPlex…".to_string(),
        TalkState::Talking => "Listening. Speak whenever you like; you can interrupt it.".to_string(),
        TalkState::Ended(words) => words.clone(),
    };
    let button = if open {
        Button::new("Stop talking").variant(ButtonVariant::Neutral).control_size(ControlSize::Large)
            .on_press(|s: &mut CompanionState| s.close_talk()).build(k).key("talk-stop")
    } else {
        Button::new("Start talking").variant(ButtonVariant::Contrast).control_size(ControlSize::Large)
            .on_press(|s: &mut CompanionState| s.open_talk()).build(k).key("talk-start")
    };
    let meter_width = if open { (s.talk_level * 900.).clamp(4., 240.) } else { 4. };
    let mut page = col().w_full().max_w(760.).gap(22.)
        .child(text("Talk").key("talk-top").font(inter_style(25., 590.).lh(32.)).color(text_primary()))
        .child(section_card_plain("talk-card", col().w_full().gap(14.)
            .child(text(status).key("talk-status").w_full().wrap().font(inter_style(15., 450.).lh(22.)).color(text_primary()))
            .child(row().gap(14.).items_center()
                .child(button)
                .child(row().key("talk-level").w(240.).h(6.).radius(3.).fill(bg_hover())
                    .child(el().w(meter_width).h_full().radius(3.).fill(if open { success_color() } else { Color::TRANSPARENT }))))));
    if !s.talk_words.trim().is_empty() {
        page = page.child(section_card_plain("talk-words-card", col().w_full().gap(8.)
            .child(text("Parachute said").font(inter_style(13., 520.)).color(text_muted()))
            .child(text(s.talk_words.trim().to_string()).key("talk-words").w_full().wrap()
                .font(inter_style(15., 450.).lh(23.)).color(text_primary()))));
    }
    page = page.child(section_card_plain("talk-about", col().w_full().gap(8.)
        .child(text("Before you start").font(inter_style(16., 570.).lh(22.)).color(text_primary()))
        .child(field_label("Use headphones. Through speakers Parachute hears itself."))
        .child(field_label("Talk is a conversation. It can’t see your screen, click, type or run a task, and it forgets the conversation when you stop."))
        .child(field_label("It runs on this computer with NVIDIA PersonaPlex. Nothing you say leaves the computer. English only."))
        .child(field_label("While Talk is open, tasks and the voice shortcut wait. Stop talking to use them again."))));
    col().key("talk-scroll").w_full().grow(1.).shrink().min_h(0.)
        .scroll(ScrollSpec::default())
        .child(col().w_full().px(if stack { 18. } else { 48. }).py(28.).child(page))
}
