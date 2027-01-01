mod accounts;
mod layout;
use parachute_agent::{
    run_sandbox_deterministic_tests, run_test_case, AgentHarness, LiveStatus, TestCaseResult,
    TestMode,
};
use parachute_core::{
    AppConfig, NotchMode, ProviderKind, ReasoningEffort, RunTrace, SpeechModel,
    SteerEvent, SteeringHub, TraceEventKind,
};
use parachute_providers::{
    discovery::fallback_models, probe_all_providers, test_byok_connection, ModelInfo, ProviderStatus,
};
use parachute_voice::{
    list_input_devices, IncrementalWordSteerer, SteerDecision, VoiceEngine, VoiceUiState,
};
mod help;
#[cfg(target_os = "linux")]
mod jev;
mod local;
pub(crate) mod talk;
use parking_lot::RwLock;
use rune::{
    col, el, icon, row, text, App, AppHandle, AppSpec, CloseResponse, Color, ColorScheme, Cx, El, Icon, Key,
    KeyEvent, ScrollSpec, TextEdit, TextStyle, Titlebar, Tx,
};
use rune_kit::{
    Button, ButtonSkin, ButtonVariant, ControlSize, IconButton, Kit, SegmentedControl, Switch,
    Select, SelectAppearance, SelectOption, SelectState, TextInput,
};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

// Crisp 16x16 minimal Lucide-style vector icons
static ICON_NEW: Icon = Icon {
    name: "dive-add",
    view: 16.,
    body: r#"<path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/>"#,
};
static ICON_TIMELINE: Icon = Icon {
    name: "dive-history",
    view: 16.,
    body: r#"<path d="M2 6a6 6 0 1 1 .55 5M2 2.5V6h3.5M8 4.8V8l2.25 1.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};
/// A question mark in a circle, in the same 1.3 px rounded line as the other icons.
static ICON_HELP: Icon = Icon {
    name: "parachute-help",
    view: 16.,
    body: r#"<circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M6.2 6.3a1.9 1.9 0 1 1 2.7 1.7c-.6.3-.9.7-.9 1.3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" fill="none"/><circle cx="8" cy="11.4" r=".75" fill="currentColor"/>"#,
};
static ICON_MODELS: Icon = Icon {
    name: "dive-settings",
    view: 16.,
    body: r#"<path d="M2 5h2m4 0h6M2 11h6m4 0h2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><g stroke="currentColor" stroke-width="1.3" fill="none"><circle cx="6" cy="5" r="2"/><circle cx="10" cy="11" r="2"/></g>"#,
};
static ICON_NEXT: Icon = Icon {
    name: "dive-next",
    view: 16.,
    body: r#"<path d="m6.5 4 4 4-4 4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};
static ICON_TERMINAL: Icon = Icon {
    name: "dive-terminal",
    view: 16.,
    body: r#"<path d="M2 3.5 6.5 8 2 12.5M8.5 12.5H14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};
static ICON_BOLT: Icon = Icon {
    name: "dive-bolt",
    view: 16.,
    body: r#"<path d="M9.3 1.7 3.6 9.1h4.1L6.7 14.3l5.7-7.4H8.3l1.0-5.2Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" stroke-linecap="round" fill="none"/>"#,
};
#[allow(dead_code)]
static ICON_TESTS: Icon = Icon {
    name: "parachute-tests",
    view: 16.0,
    body: r#"<path d="M5.5 3H10.5M6.5 3V6.5L3.4 11.6C2.9 12.4 3.5 13.4 4.4 13.4H11.6C12.5 13.4 13.1 12.4 12.6 11.6L9.5 6.5V3" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};
static ICON_MIC: Icon = Icon {
    name: "parachute-mic",
    view: 16.0,
    body: r#"<rect x="6" y="2.2" width="4" height="6.8" rx="2" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M3.8 7.6A4.2 4.2 0 0 0 12.2 7.6M8 11.8V14M5.8 14H10.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" fill="none"/>"#,
};
static ICON_COPY: Icon = Icon {
    name: "parachute-copy",
    view: 16.0,
    body: r#"<rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.5" stroke="currentColor" stroke-width="1.25" fill="none"/><path d="M3.5 10.5H3A1.2 1.2 0 0 1 1.8 9.3V3A1.2 1.2 0 0 1 3 1.8H9.3A1.2 1.2 0 0 1 10.5 3V3.5" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" fill="none"/>"#,
};
static ICON_RUN: Icon = Icon {
    name: "dive-run",
    view: 16.,
    body: r#"<path d="M8 13.5V2.5M2.75 7.75 8 2.5l5.25 5.25" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/>"#,
};
static ICON_STOP: Icon = Icon {
    name: "parachute-stop",
    view: 16.0,
    body: r#"<rect x="4" y="4" width="8" height="8" rx="1.6" fill="currentColor"/>"#,
};
static ICON_WIN_MIN: Icon = Icon {
    name: "parachute-win-min",
    view: 16.0,
    body: r#"<path d="M3.5 8.5H12.5" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"/>"#,
};
static ICON_WIN_MAX: Icon = Icon {
    name: "parachute-win-max",
    view: 16.0,
    body: r#"<rect x="4" y="4" width="8" height="8" rx="1.2" stroke="currentColor" stroke-width="1.2" fill="none"/>"#,
};
static ICON_WIN_CLOSE: Icon = Icon {
    name: "parachute-win-close",
    view: 16.0,
    body: r#"<path d="M4.2 4.2L11.8 11.8M11.8 4.2L4.2 11.8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>"#,
};

const PARACHUTE_HOME_URL: &str = "https://github.com/stefanoromang/parachute";
const UPDATES_NOTE: &str = "Parachute doesn’t update itself. Get new builds from GitHub.";
const APP_SHORT_VERSION: &str = concat!(
    "v",
    env!("CARGO_PKG_VERSION_MAJOR"),
    ".",
    env!("CARGO_PKG_VERSION_MINOR")
);


// Companion palette. The overlay owns its own colours and text metrics.
// Parachute's palette (crate::theme). These names are the original app's; each now returns the
// released Parachute's colour for the same job, so his screens keep compiling unchanged.
fn flat(over: crate::theme::Token) -> Color {
    // The toolkit takes one flat colour per surface, so a see-through token is laid over the page.
    let (t, page) = (over, pal().page.0);
    let a = t.1 as u32;
    let mix = |shift: u32| (((t.0 >> shift) & 0xff) * a + ((page >> shift) & 0xff) * (255 - a) + 127) / 255;
    Color::srgb((mix(16) << 16) | (mix(8) << 8) | mix(0))
}
/// The palette in use: Light or Dark, as the person chose.
fn pal() -> &'static crate::theme::Palette { crate::theme::current() }
fn bg_void() -> Color { pal().page.color() }
fn bg_sidebar() -> Color { flat(pal().surface_bottom) }
fn bg_surface() -> Color { pal().surface_solid.color() }
fn bg_elevated() -> Color { flat(pal().surface_top) }
fn bg_hover() -> Color { flat(pal().fill_hover) }
fn bg_code() -> Color { flat(pal().well) }
fn border_subtle() -> Color { flat(pal().line) }
/// The edge of a control that has to be found (a field, an off switch, a group of choices): the
/// one line that reaches 3:1 on a surface. `border_subtle` groups things and need not.
fn control_outline() -> Color { flat(pal().outline) }
fn border_strong() -> Color { if pal().dark { flat(pal().fill_hover) } else { flat(crate::theme::Token(0xc9cad6, 255)) } }
fn text_primary() -> Color { pal().text.color() }
fn text_muted() -> Color { pal().text_2.color() }
fn text_dim() -> Color { pal().text_3.color() }
/// The main button's colour, and what the original app called its accent.
fn accent() -> Color { pal().action.color() }
/// What is switched on or selected. CollectivIQ indigo.
fn brand_accent() -> Color { pal().accent.color() }
/// Parachute's interface sounds, with what the app looked like when it last drew itself. The view
/// only reads the state, so the memory sits behind a lock.
struct Sounds {
    inner: parking_lot::Mutex<(crate::sound::Manners, Option<crate::sound::Seen>)>,
    /// Whether sound was allowed at the last look, to notice the moment it stops being allowed.
    was_quiet: std::sync::atomic::AtomicBool,
    started: std::time::Instant,
    /// A test's own time in milliseconds. `u64::MAX` means the real clock.
    test_ms: std::sync::atomic::AtomicU64,
}

impl Sounds {
    fn new(manners: crate::sound::Manners) -> Self {
        Self {
            inner: parking_lot::Mutex::new((manners, None)),
            was_quiet: std::sync::atomic::AtomicBool::new(false),
            started: std::time::Instant::now(),
            test_ms: std::sync::atomic::AtomicU64::new(u64::MAX),
        }
    }

    /// Called each time the app draws itself. The first look makes no sound: it is the app opening.
    /// `quiet` says the microphone is open, or a question is about to open it.
    fn look(&self, now: crate::sound::Seen, sound_on: bool, quiet: bool) {
        // The moment the microphone opens, stop what is still playing. Once per opening.
        if quiet && !self.was_quiet.swap(quiet, std::sync::atomic::Ordering::Relaxed) {
            self.inner.lock().0.hush();
        } else if !quiet {
            self.was_quiet.store(false, std::sync::atomic::Ordering::Relaxed);
        }
        let at_ms = match self.test_ms.load(std::sync::atomic::Ordering::Relaxed) {
            u64::MAX => self.started.elapsed().as_millis() as u64,
            set => set,
        };
        let (manners, last) = &mut *self.inner.lock();
        if let Some(before) = last.replace(now) {
            if before != now {
                // Something changed because the person did something: sound is unlocked from here.
                manners.first_action();
                if let Some(sound) = crate::sound::sound_for(&before, &now) {
                    manners.play(sound, at_ms, sound_on);
                }
            }
        }
    }
}

impl CompanionState {
    /// Whether a soft sound may play now: Sound is on and the microphone is closed. Nothing is
    /// ever played into an open microphone, where it could be heard as a request or as an answer.
    /// What would have been heard is always shown.
    fn may_make_sound(&self) -> bool {
        self.cfg_snapshot.sound && !self.microphone_open_or_opening() && !talk::is_open()
    }

    /// Whether the microphone is open, or a question is about to open it.
    fn microphone_open_or_opening(&self) -> bool {
        // The window's copy of "listening" is refreshed on a timer and can be 120 ms old, so the
        // voice engine itself is asked too.
        let listening = self.voice_ui.listening || self.deps.as_ref().is_some_and(|deps| deps.voice.is_listening());
        // A question that takes a spoken answer turns the microphone on a moment after it opens.
        // While one is open there is no sound at all: no timing can then put a tone into it.
        listening || (crate::confirm::takes_a_spoken_answer() && crate::confirm::is_asking())
    }

    /// Whether a recorded line may be spoken now. The released Parachute's rule: a change of
    /// appearance never speaks into an active session, so not over a running task either.
    fn may_speak(&self) -> bool {
        self.may_make_sound() && !self.live_status.running
    }

    /// The person picked Light, Dark or System. Only a change to Light or Dark has a spoken line,
    /// and its words are always shown as well (Signature Kit, 10.4).
    fn choose_appearance(&mut self, choice: crate::theme::Appearance) {
        use crate::theme::Appearance;
        if self.cfg_snapshot.appearance == choice {
            return;
        }
        self.cfg_snapshot.appearance = choice;
        self.commit_config(true);
        let line = match choice {
            Appearance::Light => crate::sound::Spoken::Light,
            Appearance::Dark => crate::sound::Spoken::Dark,
            Appearance::System => return,
        };
        self.toast = Some(line.words().to_string());
        if self.may_speak() {
            match &self.speaker {
                Some(speaker) => speaker.say(line),
                // A preview or a test: remember it, so a test can see what would have been said.
                None => self.spoken = Some(line),
            }
        }
    }

    #[cfg(test)]
    fn spoken_for_test(&mut self) -> Option<crate::sound::Spoken> {
        self.spoken.take()
    }

    /// What the app can see of itself right now, for the sound decision.
    fn seen(&self) -> crate::sound::Seen {
        let c = &self.cfg_snapshot;
        // Every on/off setting a switch can change, one bit each.
        let switches = [
            c.pause_motion, c.sound, c.ultra_fast_mode, c.realtime_mode, c.animate_cursor, c.hide_notch,
            c.network_health_monitoring, c.local_reflex_enabled, c.onejev_enabled, c.cli_isolation,
            c.speculative_thought_nav, c.floating_notch, self.live_word_steer, self.voice_ui.listening,
        ]
        .iter()
        .enumerate()
        .fold(0u64, |bits, (i, on)| bits | ((*on as u64) << i));
        // A result on screen, and a mark that changes when its words do.
        let mark = |text: &str| parachute_core::fnv1a_64(text.as_bytes());
        let result = self.byok_test_status.as_ref().map(|(ok, text)| (*ok, mark(text)))
            .or_else(|| self.setup_error.as_ref().map(|text| (false, mark(text))))
            .or_else(|| self.local_note.as_ref().map(|text| (text.starts_with("Now using"), mark(text))));
        crate::sound::Seen {
            page: match (self.setup_page, self.tab) {
                (Some(page), _) => 10 + page as u8,
                (None, ActiveTab::Timeline) => 0,
                (None, ActiveTab::Models) => 1,
                (None, ActiveTab::Tests) => 2,
                (None, ActiveTab::Help) => 3,
                (None, ActiveTab::Talk) => 4,
            },
            tab: self.settings_page as u8,
            switches,
            menu_open: self.menu_open,
            question: self.remove_confirm || self.signout_confirm.is_some() || crate::confirm::is_asking(),
            result,
            task: self.runs.last().map(|run| {
                use crate::sound::Ended;
                // Stop, Deny and taking the pointer back are the person's own choices: the task
                // ended as they asked. Stop is recorded as an event; the others by their words.
                let stopped = run.events.iter().rev().take(4).any(|e| e.kind == TraceEventKind::RunCancelled)
                    || run.summary.as_deref().is_some_and(|words| {
                        words.starts_with("Cancelled by user") || words.starts_with("Stopped")
                            || words.starts_with("Not done. You chose Deny")
                            || words.starts_with("Paused/cancelled by user")
                    });
                let how = match run.success {
                    None => Ended::Running,
                    Some(_) if stopped => Ended::Stopped,
                    Some(true) => Ended::Worked,
                    Some(false) => Ended::Failed,
                };
                (mark(&run.run_id), how)
            }),
            presses: self.presses,
            sent: self.sent,
        }
    }
}

/// A shortcut written with this system's key names (DESIGN.md, Words), as the released Parachute
/// writes them: symbols on a Mac ("⌥ ⇧ Space"), words joined by + elsewhere.
fn key_names(chord: &str, mac: bool) -> String {
    let name = |key: &str| -> String {
        let known = match (key.to_ascii_lowercase().as_str(), mac) {
            ("cmd" | "command" | "meta" | "super" | "win", true) => "⌘",
            ("ctrl" | "control", true) => "⌃",
            ("alt" | "option" | "opt", true) => "⌥",
            ("shift", true) => "⇧",
            ("enter" | "return", true) => "Return",
            ("backspace", true) => "Delete",
            ("ctrl" | "control", false) => "Ctrl",
            ("alt", false) => "Alt",
            ("shift", false) => "Shift",
            ("enter" | "return", false) => "Enter",
            ("cmd" | "command" | "meta" | "win", false) => if cfg!(target_os = "linux") { "Super" } else { "Win" },
            ("space", _) => "Space",
            ("esc" | "escape", _) => "Esc",
            _ => "",
        };
        if !known.is_empty() {
            return known.to_owned();
        }
        // Anything else keeps what the person recorded, with a capital first letter.
        let mut letters = key.chars();
        letters.next().map_or_else(String::new, |first| first.to_uppercase().chain(letters).collect())
    };
    chord.split('+').map(str::trim).filter(|key| !key.is_empty()).map(name).collect::<Vec<_>>()
        .join(if mac { " " } else { " + " })
}

/// The shortcut that turns the microphone on and off, as this system names its keys.
fn shortcut_shown(s: &CompanionState) -> String {
    key_names(&s.cfg_snapshot.hotkeys.toggle_notch, cfg!(target_os = "macos"))
}

/// The startup switch in this system's own words (DESIGN.md, Words): its name, what it does, and
/// what is said when it is turned on and off.
fn startup_words() -> (&'static str, &'static str, &'static str, &'static str) {
    if cfg!(windows) {
        (
            "Start with Windows",
            "Open quietly in the background when you sign in to Windows.",
            "Parachute will open quietly when Windows starts.",
            "Parachute won’t open when Windows starts.",
        )
    } else {
        (
            "Start at login",
            "Open quietly in the background when you sign in.",
            "Parachute will open quietly when you sign in.",
            "Parachute won’t open when you sign in.",
        )
    }
}

/// Recording or destroying: the close button's hover.
fn stop_color() -> Color { pal().stop.color() }
fn success_color() -> Color { pal().ok.color() }
fn warning_color() -> Color { pal().warn.color() }

fn run_color(success: Option<bool>) -> Color {
    match success {
        Some(true) => success_color(),
        Some(false) => warning_color(),
        None => accent(),
    }
}

fn logo(size: f32) -> El {
    static IMAGE: std::sync::OnceLock<rune::Pixels> = std::sync::OnceLock::new();
    let pixels = IMAGE.get_or_init(|| rune::Pixels::from_rgba(256, 256,
        include_bytes!(concat!(env!("OUT_DIR"), "/logo.rgba")).to_vec()));
    el().size(size,size).pixels(pixels)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ActiveTab {
    Timeline,
    Models,
    Tests,
    /// Parachute: How to use, with the story and the notice. Last in the navigation.
    Help,
    /// Parachute: Talk, a spoken conversation with PersonaPlex on this computer.
    Talk,
}

pub struct AppDeps {
    pub harness: AgentHarness,
    pub voice: VoiceEngine,
    pub hub: SteeringHub,
    pub config: Arc<RwLock<AppConfig>>,
    pub runtime: tokio::runtime::Handle,
    pub open_companion_signal: Arc<AtomicBool>,
    pub quit_signal: Arc<AtomicBool>,
    pub instance: Arc<crate::instance::Instance>,
    pub new_session_signal: Arc<AtomicBool>,
    pub start_in_background: bool,
}

// The capture thread may still be draining audio after a mute request.
fn capture_state(mut state: VoiceUiState, enabled: bool) -> VoiceUiState {
    state.listening &= enabled;
    if !state.listening {
        state.partial_transcript.clear();
        state.rms_level = 0.;
        state.waveform.fill(0.);
    }
    state
}

impl AppDeps {
    fn companion_voice(&self) -> VoiceUiState {
        capture_state(self.voice.ui_state(), self.voice.is_listening())
    }
}

pub struct CompanionState {
    deps: Option<Arc<AppDeps>>,
    app_handle: Option<AppHandle<CompanionState>>,

    tab: ActiveTab,
    menu_open: bool,
    goal_edit: TextEdit,
    custom_test_edit: TextEdit,
    model_edit: TextEdit,
    hotkey_edit: TextEdit,
    openai_key_edit: TextEdit,
    openai_url_edit: TextEdit,
    anthropic_key_edit: TextEdit,
    anthropic_url_edit: TextEdit,
    gemini_key_edit: TextEdit,
    freebuff_key_edit: TextEdit,
    gemini_url_edit: TextEdit,
    #[cfg(target_os = "linux")]
    jev_key: jev::KeyForm,

    recording_hotkey: bool,
    hotkey_error: Option<String>,
    byok_testing: bool,
    byok_test_status: Option<(bool, String)>,
    /// Parachute: models OpenCode's settings list on this computer (see companion/local.rs).
    local_models: Vec<parachute_core::local_models::LocalModel>,
    local_testing: Option<usize>,
    local_note: Option<String>,
    /// Parachute: interface sounds. None in previews and tests that don't ask for them.
    sounds: Option<Sounds>,
    /// Parachute: the recorded line the last choice asked for, until it is spoken.
    spoken: Option<crate::sound::Spoken>,
    /// Parachute: the real speaker, for the recorded lines. None in previews and tests.
    speaker: Option<std::sync::Arc<crate::sound::Speaker>>,
    network_checking: bool,
    network_summary: Option<String>,
    preview_startup: Option<ProviderKind>,
    active_lens_label: Option<String>,
    /// Speech model picked in Settings. It becomes active once its file is installed.
    speech_model: SpeechModel,
    speech_installed: bool,

    live_word_steer: bool,
    text_steerer: IncrementalWordSteerer,
    text_session: u64,
    selected_run_id: Option<String>,
    fresh_session: bool,
    details: bool,
    settings_page: usize,
    provider_picker: SelectState,
    model_picker: SelectState,
    microphone_picker: SelectState,
    legacy_speech_picker: SelectState,
    connecting: Option<ProviderKind>,
    signout_confirm: Option<ProviderKind>,
    logging_out: bool,
    account_name: TextEdit,
    adding_account: Option<ProviderKind>,
    remove_confirm: bool,
    discovery_version: u64,
    /// The OpenAI-compatible address and key the model list was last read with. A new key or
    /// address reads the list again from that server.
    listed_with: Option<(String, String)>,
    /// Parachute: Talk (companion/talk.rs).
    talk: talk::TalkState,
    talk_words: String,
    talk_level: f32,
    talk_stop: Option<tokio::sync::oneshot::Sender<()>>,
    connection_note: Option<String>,
    installing: Option<u8>,
    setup_error: Option<String>,
    onejev_installing: Option<u8>,
    onejev_error: Option<String>,
    reflex_installing: Option<u8>,
    reflex_error: Option<String>,
    ultra_fast_installing: Option<u8>,
    ultra_fast_error: Option<String>,
    setup_page: Option<usize>,
    intro_seconds: f32,
    /// Parachute: how many times a control was pressed, and how many requests were sent, for the
    /// press sound.
    presses: u32,
    sent: u32,
    toast: Option<String>,

    // Cached snapshots updated from background events / sync tick
    cfg_snapshot: AppConfig,
    live_status: LiveStatus,
    voice_ui: VoiceUiState,
    input_devices: Vec<String>,
    runs: Vec<RunTrace>,
    providers: Vec<ProviderStatus>,
    discovering_providers: bool,
    test_results: Vec<TestCaseResult>,
    test_running: bool,
}

impl CompanionState {
    fn from_deps(deps: Arc<AppDeps>, handle: Option<AppHandle<CompanionState>>) -> Self {
        // Parachute: one speaker for the interface sounds and the recorded lines.
        let speaker = std::sync::Arc::new(crate::sound::Speaker::start());
        let cfg = deps.config.read().clone();
        let stride = cfg.voice.steer_word_stride;
        Self {
            tab: ActiveTab::Timeline,
            menu_open: false,
            fresh_session: false,
            goal_edit: TextEdit::new(""),
            custom_test_edit: TextEdit::new("Open Calculator and compute 57 * 8"),
            model_edit: TextEdit::new(&cfg.model),
            hotkey_edit: TextEdit::new(&cfg.hotkeys.toggle_notch),
            openai_key_edit: TextEdit::new(&cfg.api().openai_api_key),
            openai_url_edit: TextEdit::new(&cfg.api().openai_base_url),
            anthropic_key_edit: TextEdit::new(&cfg.api().anthropic_api_key),
            anthropic_url_edit: TextEdit::new(&cfg.api().anthropic_base_url),
            gemini_key_edit: TextEdit::new(&cfg.api().gemini_api_key),
            freebuff_key_edit: TextEdit::new(&cfg.api().freebuff_api_key),
            gemini_url_edit: TextEdit::new(&cfg.api().gemini_base_url),
            #[cfg(target_os = "linux")]
            jev_key: jev::KeyForm::new(),
            recording_hotkey: false,
            hotkey_error: None,
            byok_testing: false,
            byok_test_status: None,
            local_models: local::discover(),
            local_testing: None,
            local_note: None,
            sounds: Some(Sounds::new(crate::sound::Manners::new(speaker.clone()))),
            spoken: None,
            speaker: Some(speaker),
            network_checking: false,
            network_summary: None,
            preview_startup: None,
            active_lens_label: None,
            speech_model: SpeechModel::from_path(&cfg.voice.stt_model_path),
            speech_installed: SpeechModel::from_path(&cfg.voice.stt_model_path).installed_path().is_some(),
            live_word_steer: true,
            text_session: parachute_voice::next_session(),
            text_steerer: IncrementalWordSteerer::new(stride),
            details: false,
            settings_page: 0,
            provider_picker: SelectState::new(),
            model_picker: SelectState::new(),
            microphone_picker: SelectState::new(),
            legacy_speech_picker: SelectState::new(),
            connecting: None,
            signout_confirm: None,
            logging_out: false,
            account_name: TextEdit::new(""),
            adding_account: None,
            remove_confirm: false,
            discovery_version: 0,
            listed_with: None,
            talk: talk::TalkState::Closed,
            talk_words: String::new(),
            talk_level: 0.,
            talk_stop: None,
            connection_note: None,
            installing: None,
            setup_error: None,
            onejev_installing: None,
            onejev_error: None,
            reflex_installing: None,
            reflex_error: None,
            ultra_fast_installing: None,
            ultra_fast_error: None,
            setup_page: (!welcome_marker().is_file()).then_some(0),
            intro_seconds: 0.,
            presses: 0,
            sent: 0,
            selected_run_id: None,
            toast: None,
            live_status: deps.harness.status(),
            voice_ui: deps.companion_voice(),
            input_devices: list_input_devices(),
            runs: deps.harness.traces.runs(),
            providers: Vec::new(),
            discovering_providers: true,
            test_results: Vec::new(),
            test_running: false,
            cfg_snapshot: cfg,
            deps: Some(deps),
            app_handle: handle,
        }
    }

    /// Demo / preview state used for headless `--snap` visual verification.
    pub fn preview_demo() -> Self {
        let cfg = AppConfig::default();
        let mut demo_run = RunTrace::new(
            "open youtube and go to mrbeast",
            "antigravity",
            "gemini-helium",
            "low",
        );
        demo_run.events.push(
            parachute_core::TraceEvent::new(
                0,
                TraceEventKind::DomSnapshot,
                "Initial UIA DOM (42 nodes)",
                "WIN: \"Calculator\" (ApplicationFrameHost.exe)\ne8 text \"Display is 456\" @(1706,533)\ne19 btn \"Clear\" @(1784,727) [inv]",
            )
            .with_duration(64),
        );
        demo_run.events.push(parachute_core::TraceEvent::new(
            1,
            TraceEventKind::WordSteer,
            "Live 3-Word Steer (6 words)",
            "Full: \"open youtube and go to mrbeast\" | New: \"go to mrbeast\"",
        ));
        demo_run.events.push(
            parachute_core::TraceEvent::new(
                1,
                TraceEventKind::ModelThought,
                "Plan Thought",
                "Open MrBeast channel videos directly via fast-path URL.",
            )
            .with_duration(1820),
        );
        demo_run.events.push(
            parachute_core::TraceEvent::new(1, TraceEventKind::ToolCall, "Tool: open_url", "")
                .with_tool(
                    "open_url",
                    serde_json::json!({ "url": "https://www.youtube.com/@MrBeast/videos" }),
                ),
        );
        demo_run.events.push(
            parachute_core::TraceEvent::new(
                1,
                TraceEventKind::ToolResult,
                "Opening youtube.com/@MrBeast (485ms)",
                "Opened URL https://www.youtube.com/@MrBeast/videos",
            )
            .with_duration(485),
        );
        demo_run.events.push(
            parachute_core::TraceEvent::new(
                2,
                TraceEventKind::DomChangeSteer,
                "Live UIA DOM Change",
                "~ window changed: \"Main: MrBeast - YouTube\" (Dia.exe)\n+ e25 text \"MrBeast, verified\"\n+ e26 text \"@MrBeast\"",
            )
            .with_duration(88),
        );
        demo_run.events.push(
            parachute_core::TraceEvent::new(
                2,
                TraceEventKind::RunCompleted,
                "Done",
                "Opened YouTube and navigated to MrBeast’s channel videos.",
            )
            .with_duration(6420),
        );
        demo_run.total_ms = Some(6420);
        demo_run.success = Some(true);
        let rid = demo_run.run_id.clone();

        Self {
            deps: None,
            app_handle: None,
            tab: ActiveTab::Timeline,
            menu_open: false,
            fresh_session: false,
            goal_edit: TextEdit::new(""),
            custom_test_edit: TextEdit::new("Open Calculator and compute 57 * 8"),
            model_edit: TextEdit::new(&cfg.model),
            hotkey_edit: TextEdit::new(&cfg.hotkeys.toggle_notch),
            openai_key_edit: TextEdit::new(""),
            openai_url_edit: TextEdit::new(""),
            anthropic_key_edit: TextEdit::new(""),
            anthropic_url_edit: TextEdit::new(""),
            gemini_key_edit: TextEdit::new(""),
            freebuff_key_edit: TextEdit::new(""),
            gemini_url_edit: TextEdit::new(""),
            #[cfg(target_os = "linux")]
            jev_key: jev::KeyForm::new(),
            recording_hotkey: false,
            hotkey_error: None,
            byok_testing: false,
            byok_test_status: None,
            local_models: Vec::new(),
            local_testing: None,
            local_note: None,
            sounds: None,
            spoken: None,
            speaker: None,
            network_checking: false,
            network_summary: Some("Online · 24 ms".into()),
            preview_startup: None,
            active_lens_label: None,
            speech_model: SpeechModel::Cohere2Nano,
            speech_installed: true,
            live_word_steer: true,
            text_session: parachute_voice::next_session(),
            text_steerer: IncrementalWordSteerer::new(3),
            details: false,
            settings_page: 0,
            provider_picker: SelectState::new(),
            model_picker: SelectState::new(),
            microphone_picker: SelectState::new(),
            legacy_speech_picker: SelectState::new(),
            connecting: None,
            signout_confirm: None,
            logging_out: false,
            account_name: TextEdit::new(""),
            adding_account: None,
            remove_confirm: false,
            discovery_version: 0,
            listed_with: None,
            talk: talk::TalkState::Closed,
            talk_words: String::new(),
            talk_level: 0.,
            talk_stop: None,
            connection_note: None,
            installing: None,
            setup_error: None,
            onejev_installing: None,
            onejev_error: None,
            reflex_installing: None,
            reflex_error: None,
            ultra_fast_installing: None,
            ultra_fast_error: None,
            setup_page: None,
            intro_seconds: 3.,
            presses: 0,
            sent: 0,
            selected_run_id: Some(rid.clone()),
            toast: None,
            live_status: LiveStatus {
                running: false,
                step: 2,
                goal: "open youtube and go to mrbeast".into(),
                status_text: "Ready · Cohere Transcribe 2 Nano · Alt+Shift+Space".into(),
                last_run_id: None,
                thinking_text: "Open MrBeast channel videos directly via fast-path URL.".into(),
                tool_text: "Opening youtube.com/@MrBeast (485ms)".into(),
                tool_history: vec!["Opening youtube.com/@MrBeast (485ms)".into()],
                output_text: "Opened YouTube and navigated to MrBeast’s channel videos.".into(),
                output_updated_at: None,
                ..LiveStatus::default()
            },
            voice_ui: VoiceUiState {
                ready: true,
                listening: false,
                mic_name: "Microphone (Brio 105)".into(),
                backend_label: "Cohere Transcribe 2 Nano (0.6.0)".into(),
                last_heard: "open youtube and go to mrbeast".into(),
                rms_level: 0.012,
                ..Default::default()
            },
            input_devices: vec![
                "Microphone (Brio 105)".into(),
                "Microphone Array (Intel Smart Sound Technology)".into(),
            ],
            runs: vec![demo_run],
            providers: vec![
                ProviderStatus {
                    kind: ProviderKind::Antigravity,
                    id: "antigravity".into(),
                    label: "Antigravity (agy acp)".into(),
                    short_label: "Antigravity".into(),
                    command: "agy".into(),
                    installed: true,
                    outdated: None,
                    signed_in: Some(true),
                    account_email: None,
                    executable_path: Some(r"C:\Users\alish\AppData\Local\agy\bin\agy.EXE".into()),
                    protocol: "acp-stdio (warm)".into(),
                    login_command: "agy acp --login".into(),
                    supports_effort: true,
                    effort_levels: vec!["low".into(), "medium".into(), "high".into(), "xhigh".into()],
                    supports_vision: true,
                    models: vec![
                        ModelInfo {
                            id: "gemini-helium".into(),
                            name: "Gemini Helium".into(),
                            description: "Ultra-fast default".into(),
                            supported_efforts: vec!["low".into(), "medium".into(), "high".into(), "xhigh".into()],
                        },
                        ModelInfo {
                            id: "gemini-4-neon".into(),
                            name: "Gemini Neon".into(),
                            description: "Balanced reasoning".into(),
                            supported_efforts: vec!["low".into(), "medium".into(), "high".into(), "xhigh".into()],
                        },
                        ModelInfo {
                            id: "gemini-4-carbon".into(),
                            name: "Gemini Carbon".into(),
                            description: "Deep reasoning".into(),
                            supported_efforts: vec!["low".into(), "medium".into(), "high".into()],
                        },
                    ],
                    source: "live-acp".into(),
                },
                ProviderStatus {
                    kind: ProviderKind::Codex,
                    id: "codex".into(),
                    label: "OpenAI Codex".into(),
                    short_label: "Codex".into(),
                    command: "codex".into(),
                    installed: true,
                    outdated: None,
                    signed_in: Some(true),
                    account_email: None,
                    executable_path: Some(r"C:\Users\alish\AppData\Roaming\npm\codex.cmd".into()),
                    protocol: "codex exec".into(),
                    login_command: "codex login".into(),
                    supports_effort: true,
                    effort_levels: vec!["low".into(), "medium".into(), "high".into(), "xhigh".into()],
                    supports_vision: true,
                    models: vec![ModelInfo {
                        id: "gpt-6.3-astra".into(),
                        name: "GPT-6.3-Astra".into(),
                        description: "OpenAI Codex flagship".into(),
                        supported_efforts: vec!["low".into(), "medium".into(), "high".into(), "xhigh".into()],
                    }],
                    source: "live-rpc".into(),
                },
                ProviderStatus {
                    kind: ProviderKind::Claude,
                    id: "claude".into(),
                    label: "Claude Code".into(),
                    short_label: "Claude".into(),
                    command: "claude".into(),
                    installed: true,
                    outdated: None,
                    signed_in: Some(true),
                    account_email: None,
                    executable_path: Some(r"C:\Users\alish\AppData\Roaming\npm\claude.cmd".into()),
                    protocol: "stream-json".into(),
                    login_command: "claude auth login".into(),
                    supports_effort: true,
                    effort_levels: vec!["low".into(), "medium".into(), "high".into()],
                    supports_vision: true,
                    models: vec![ModelInfo {
                        id: "sonnet".into(),
                        name: "Claude Sonnet".into(),
                        description: "Fast Claude model".into(),
                        supported_efforts: vec!["low".into(), "medium".into(), "high".into()],
                    }],
                    source: "catalog".into(),
                },
            ],
            discovering_providers: false,
            test_results: vec![
                TestCaseResult {
                    name: "Live Calculator (57 * 8 = 456)".into(),
                    mode: TestMode::Live,
                    passed: true,
                    steps: 2,
                    duration_ms: 11720,
                    details: "Batched Clear + 57*8 + Enter, verified Display is 456 via UIA DOM.".into(),
                    run_id: Some(rid.clone()),
                },
                TestCaseResult {
                    name: "3-Word Mid-Flight Voice Steer (YouTube -> MrBeast)".into(),
                    mode: TestMode::Live,
                    passed: true,
                    steps: 3,
                    duration_ms: 16610,
                    details: "Steered mid-flight after 1.2s; Chromium UIA woke Dia.exe and navigated to @MrBeast/videos.".into(),
                    run_id: Some(rid.clone()),
                },
            ],
            test_running: false,
            cfg_snapshot: cfg,
        }
    }

    // Startup guards can enter and leave without a trace event. Never reuse a
    // previous provider's label while the user switches models.
    fn cli_starting(&self) -> bool {
        let provider = &self.cfg_snapshot.provider;
        if let Some(deps) = &self.deps {
            deps.harness.providers.startup_status_for(provider).is_some()
        } else {
            self.preview_startup.as_ref() == Some(provider)
        }
    }

    fn sync_from_live(&mut self) {
        let Some(ref deps) = self.deps else { return };
        let prior = self.runs.last().map(|r| r.run_id.clone());
        self.live_status = deps.harness.status();
        self.voice_ui = deps.companion_voice();
        self.runs = deps.harness.traces.runs();
        self.active_lens_label = deps.harness.lens.current().map(|sel| {
            let win = if sel.window_title.is_empty() {
                "selected region".to_string()
            } else {
                truncate(&sel.window_title, 28)
            };
            format!("Dive Lens ({:?}) · {}", sel.mode, win)
        });
        if self.runs.last().map(|r| &r.run_id) != prior.as_ref() {
            self.fresh_session = false;
        }
        if self.selected_run_id.is_none() || self.live_status.running || self.runs.last().map(|r| &r.run_id) != prior.as_ref() {
            if let Some(last) = self.runs.last() {
                self.selected_run_id = Some(last.run_id.clone());
            }
        }
    }

    fn copy_text(&mut self, payload: &str, label: &str) {
        match arboard::Clipboard::new().and_then(|mut cb| cb.set_text(payload.to_string())) {
            Ok(_) => self.toast = Some(format!("Copied {} to clipboard", label)),
            Err(e) => self.toast = Some(format!("Clipboard error: {}", e)),
        }
    }

    fn handle_goal_changed(&mut self) {
        if self.goal_edit.text.trim().is_empty() {
            self.text_steerer.reset();
            self.text_session = parachute_voice::next_session();
            return;
        }
        if !self.live_word_steer { return; }
        if let SteerDecision::EmitPartial { full, delta, word_count, .. } =
            self.text_steerer.on_partial(&self.goal_edit.text, true)
        {
            if let Some(deps) = &self.deps {
                deps.hub.send(SteerEvent::text_partial(full, delta, word_count).in_session(self.text_session));
            }
        }
    }

    fn submit_goal(&mut self) {
        let raw = self.goal_edit.text.trim();
        if raw.is_empty() { return; }
        // Parachute: nothing that acts starts while Talk is open.
        if talk::is_open() {
            self.toast = Some("Close Talk to run a task.".into());
            return;
        }
        if let Some(commands) = parachute_core::app_command::parse(raw).filter(|_| !self.text_steerer.has_started()) {
            if let Some(deps) = &self.deps {
                deps.hub.send_app_commands(&commands);
            }
            self.goal_edit = TextEdit::new("");
            return;
        }
        if let SteerDecision::Finalize { full, word_count, .. } = self.text_steerer.on_final(raw) {
            if let Some(deps) = &self.deps {
                deps.hub.send(SteerEvent::text_final(full, word_count).in_session(self.text_session));
            }
        }
        self.tab = ActiveTab::Timeline;
        self.text_session = parachute_voice::next_session();
        self.goal_edit = TextEdit::new("");
        self.sent = self.sent.wrapping_add(1);
    }

    fn finish_setup(&mut self, settings: bool) {
        // Headless previews exercise real buttons without a live profile.
        if self.deps.is_some() {
            let path = welcome_marker();
            if let Err(err) = std::fs::create_dir_all(path.parent().unwrap()).and_then(|_| std::fs::write(path, "1")) {
                self.toast = Some(format!("Could not remember setup: {err}"));
            }
        }
        self.setup_page = None;
        self.tab = if settings { ActiveTab::Models } else { ActiveTab::Timeline };
        self.settings_page = 0;
    }

    fn connect_provider(&mut self, kind: ProviderKind, installed: bool, logout: bool) {
        let (Some(deps), Some(handle)) = (self.deps.clone(), self.app_handle.clone()) else { return };
        if self.connecting.is_some() || deps.harness.status().running { return; }
        if logout && self.signout_confirm.as_ref() != Some(&kind) {
            self.signout_confirm = Some(kind.clone());
            self.connection_note = Some(if self.cfg_snapshot.account(&kind).is_none() {
                format!("Sign out of the shared {} account? This affects other apps using it.", kind.short_name())
            } else {
                format!("Sign out of this {} account?", kind.short_name())
            });
            return;
        }
        self.signout_confirm = None;
        self.logging_out = logout;
        self.discovery_version += 1;
        self.discovering_providers = false;
        self.connection_note = if kind == ProviderKind::Pi {
            Some("Use /login or /logout in Pi, then close the terminal.".into())
        } else { None };
        let id = self.cfg_snapshot.account_id(&kind);
        let engine = deps.harness.providers.for_account(id);
        self.connecting = Some(kind.clone());
        let onboarding = self.setup_page.is_some();
        let last = self.providers.clone();
        deps.runtime.spawn(async move {
            engine.disconnect(&kind).await;
            let result = crate::dependencies::setup(&kind, installed, id, logout).await;
            engine.disconnect(&kind).await;
            let list = probe_all_providers(false, &last).await;
            handle.update(move |s, _| {
                s.connecting = None;
                s.logging_out = false;
                s.set_providers(list);
                if result.is_ok() && installed { s.reset_session(); }
                if onboarding && result.is_ok() && s.setup_page.is_some() {
                    if s.providers.iter().any(|p| p.kind == kind && p.installed) {
                        s.choose_account(kind, id);
                    }
                }
                s.connection_note = match result {
                    Ok(_) if installed && !logout => {
                        s.prewarm_selected_provider();
                        s.trigger_provider_discovery(true);
                        None
                    }
                    other => Some(other.unwrap_or_else(|e| format!("{e:#}"))),
                };
            });
        });
    }

    /// Switch the recognition language. A model that is not on disk yet only offers its download.
    fn choose_speech_model(&mut self, model: SpeechModel) {
        if self.installing.is_some() || model == self.speech_model { return; }
        self.speech_model = model;
        self.setup_error = None;
        let path = model.installed_path();
        self.speech_installed = path.is_some();
        if let Some(path) = path {
            self.cfg_snapshot.voice.stt_model_path = path;
            self.activate_speech_model("active");
        }
    }

    fn activate_speech_model(&mut self, status: &str) {
        let label = self.speech_model.label();
        self.cfg_snapshot.voice.enabled = true;
        self.speech_installed = true;
        self.commit_config(true);
        if let Some(d) = &self.deps {
            d.voice.reload(self.cfg_snapshot.voice.clone());
            self.voice_ui.last_error = None;
            self.voice_ui.backend_label = format!("Loading {label}…");
        }
        self.toast = Some(format!("{label} {status}"));
    }

    fn install_voice(&mut self) {
        let (Some(deps), Some(handle)) = (self.deps.clone(), self.app_handle.clone()) else { return };
        if self.installing.is_some() { return; }
        let model = self.speech_model;
        let dll_path = std::path::Path::new(&self.cfg_snapshot.voice.transcribe_dll_path);
        let vad_path = std::path::Path::new(&self.cfg_snapshot.voice.vad_model_path);
        let dll_supports_cohere2 = self.cfg_snapshot.voice.transcribe_dll_path.contains("voice-0.6")
            || self.voice_ui.backend_label.contains("0.6.");
        let runtime_ready = dll_path.is_file()
            && vad_path.is_file()
            && (model != SpeechModel::Cohere2Nano || dll_supports_cohere2);
        self.installing = Some(0);
        self.setup_error = None;
        deps.runtime.spawn(async move {
            let result = if runtime_ready {
                let p = crate::install::download_model(model, |percent| {
                    handle.update(move |s, _| { s.installing = Some(percent); });
                }).await;
                p.map(|model_path| (None, Some(model_path)))
            } else {
                async {
                    crate::dependencies::speech_runtime().await?;
                    let dir = crate::install::folder()?;
                    crate::install::download(&dir, model, |percent| {
                        handle.update(move |s, _| { s.installing = Some(percent); });
                    }).await?;
                    Ok::<_, anyhow::Error>((Some(dir), None))
                }.await
            };
            handle.update(move |s, _| {
                s.installing = None;
                match result {
                    Ok((Some(dir), _)) => {
                        crate::install::configure(&mut s.cfg_snapshot.voice, &dir, model);
                        s.activate_speech_model("installed and active");
                    }
                    Ok((None, Some(model_path))) => {
                        s.cfg_snapshot.voice.stt_model_path = model_path.to_string_lossy().into_owned();
                        s.activate_speech_model("installed and active");
                    }
                    Ok((None, None)) => {}
                    Err(e) => s.setup_error = Some(format!("{e:#}")),
                }
            });
        });
    }

    fn toggle_ultra_fast(&mut self) {
        let next = !self.cfg_snapshot.ultra_fast_mode;
        self.cfg_snapshot.set_ultra_fast_mode(next);
        self.commit_config(true);
        self.reset_session();
        if next {
            let missing_mb = crate::install::ultra_fast_missing_mb();
            let runtime_missing = parachute_providers::discover_dive_vision().server_exe.is_none();
            if missing_mb > 0 || runtime_missing {
                self.tab = ActiveTab::Models;
                self.settings_page = 0;
                self.menu_open = false;
            } else if let Some(ref deps) = self.deps {
                let reflex = deps.harness.local_reflex.clone();
                deps.runtime.spawn(async move {
                    let _ = reflex.warm_up().await;
                });
            }
            self.prewarm_selected_provider();
        }
    }

    fn install_reflex(&mut self) {
        let (Some(deps), Some(handle)) = (self.deps.clone(), self.app_handle.clone()) else { return };
        if self.reflex_installing.is_some() || self.ultra_fast_installing.is_some() { return; }
        self.reflex_installing = Some(0);
        self.reflex_error = None;
        let warm_reflex = deps.harness.local_reflex.clone();
        deps.runtime.spawn(async move {
            let result = crate::install::download_reflex(|percent| {
                handle.update(move |s, _| {
                    s.reflex_installing = Some(percent);
                });
            })
            .await;
            if result.is_ok() {
                let _ = warm_reflex.warm_up().await;
            }
            handle.update(move |s, _| {
                s.reflex_installing = None;
                match result {
                    Ok(_) => {
                        s.cfg_snapshot.local_reflex_enabled = true;
                        s.commit_config(true);
                        s.toast = Some("Dive Reflex 0.6B installed and warm".into());
                    }
                    Err(e) => {
                        s.reflex_error = Some(format!("{e:#}"));
                    }
                }
            });
        });
    }

    fn install_ultra_fast_packs(&mut self, enable_local_models: bool) {
        let (Some(deps), Some(handle)) = (self.deps.clone(), self.app_handle.clone()) else { return };
        if self.ultra_fast_installing.is_some() || self.reflex_installing.is_some() || self.onejev_installing.is_some() {
            return;
        }
        self.ultra_fast_installing = Some(0);
        self.ultra_fast_error = None;
        let warm_reflex = deps.harness.local_reflex.clone();
        deps.runtime.spawn(async move {
            let result = async {
                crate::dependencies::ensure_llama_server().await?;
                crate::install::download_ultra_fast_packs(|percent| {
                    handle.update(move |s, _| {
                        s.ultra_fast_installing = Some(percent);
                    });
                })
                .await
            }
            .await;
            if result.is_ok() {
                let _ = warm_reflex.warm_up().await;
            }
            handle.update(move |s, _| {
                s.ultra_fast_installing = None;
                match result {
                    Ok(_) => {
                        if enable_local_models {
                            s.cfg_snapshot.local_reflex_enabled = true;
                            s.cfg_snapshot.onejev_enabled = true;
                            s.commit_config(true);
                        }
                        s.toast = Some("Dive Vision 0.8B installed and ready".into());
                    }
                    Err(e) => {
                        s.ultra_fast_error = Some(format!("{e:#}"));
                    }
                }
            });
        });
    }

    fn install_onejev(&mut self) {
        let (Some(deps), Some(handle)) = (self.deps.clone(), self.app_handle.clone()) else { return };
        if self.onejev_installing.is_some() || self.ultra_fast_installing.is_some() { return; }
        self.onejev_installing = Some(0);
        self.onejev_error = None;
        deps.runtime.spawn(async move {
            let result = crate::install::download_onejev(|percent| {
                handle.update(move |s, _| {
                    s.onejev_installing = Some(percent);
                });
            })
            .await;
            handle.update(move |s, _| {
                s.onejev_installing = None;
                match result {
                    Ok(_) => {
                        s.cfg_snapshot.onejev_enabled = true;
                        s.commit_config(true);
                        s.toast = Some("OneJev-0.8B installed and active (Vision + Text)".into());
                    }
                    Err(e) => {
                        s.onejev_error = Some(format!("{e:#}"));
                    }
                }
            });
        });
    }

    fn test_current_byok(&mut self) {
        let (Some(deps), Some(handle)) = (self.deps.clone(), self.app_handle.clone()) else { return };
        if self.byok_testing { return; }
        self.commit_config(true);
        let kind = self.cfg_snapshot.provider.clone();
        let byok = self.cfg_snapshot.api().clone();
        let model = self.cfg_snapshot.model.clone();
        self.byok_testing = true;
        self.byok_test_status = None;
        deps.runtime.spawn(async move {
            let res = test_byok_connection(&kind, &byok, &model).await;
            handle.update(move |s, _| {
                s.byok_testing = false;
                match res {
                    Ok(msg) => {
                        s.byok_test_status = Some((true, msg.clone()));
                        s.toast = Some(msg);
                    }
                    Err(e) => {
                        let emsg = format!("{e:#}");
                        s.byok_test_status = Some((false, emsg.clone()));
                        s.toast = Some(emsg);
                    }
                }
            });
        });
    }

    fn start_recording_hotkey(&mut self) {
        self.recording_hotkey = !self.recording_hotkey;
        self.hotkey_error = None;
        if self.recording_hotkey {
            self.toast = Some("Press your new shortcut combination (Esc to cancel)".into());
        }
    }

    fn apply_recorded_hotkey(&mut self, chord: String) {
        self.recording_hotkey = false;
        self.hotkey_error = None;
        if self.deps.is_some() {
            if let Err(e) = crate::notch::rebind(&self.cfg_snapshot.hotkeys.toggle_notch, &chord) {
                let msg = e.to_string();
                self.hotkey_error = Some(msg.clone());
                self.toast = Some(msg);
                return;
            }
        }
        self.cfg_snapshot.hotkeys.toggle_notch = chord.clone();
        self.hotkey_edit = TextEdit::new(&chord);
        self.commit_config(true);
        self.toast = Some(format!("Shortcut updated · {}", chord));
    }

    fn select_effort(&mut self, effort: ReasoningEffort) {
        self.cfg_snapshot.reasoning_effort = effort;
        self.commit_config(true);
        self.prewarm_selected_provider();
    }

    fn selected_outdated(&self) -> bool {
        self.providers.iter().any(|p| p.kind == self.cfg_snapshot.provider && p.outdated.is_some())
    }

    /// Does nothing while the selected CLI is known to be too old to start.
    fn prewarm_selected_provider(&self) {
        let Some(ref deps) = self.deps else { return };
        if self.selected_outdated() { return; }
        let providers = deps
            .harness
            .providers
            .for_account(self.cfg_snapshot.account_id(&self.cfg_snapshot.provider))
            .with_cli_isolation(self.cfg_snapshot.cli_isolation_enabled());
        let kind = self.cfg_snapshot.provider.clone();
        let model = self.cfg_snapshot.model.clone();
        let effort = self.cfg_snapshot.reasoning_effort;
        let prompt = parachute_agent::harness::standby_system_prompt(&self.cfg_snapshot);
        deps.runtime.spawn(async move {
            let _ = providers
                .warm_up_session(kind, &model, effort, &prompt)
                .await;
        });
    }

    fn toggle_voice(&mut self) {
        if !self.voice_ui.ready {
            self.tab = ActiveTab::Models;
            self.settings_page = 1;
            return;
        }
        if let Some(ref deps) = self.deps {
            let listening = deps.voice.toggle_listening();
            if cfg!(target_os = "linux") && listening && !deps.harness.status().running {
                deps.hub.send(SteerEvent::prepare_session(""));
            }
            crate::notch::wake();
            self.voice_ui = deps.companion_voice();
        }
    }

    fn select_microphone(&mut self, device: Option<String>) {
        self.cfg_snapshot.voice.input_device = device.clone();
        if let Some(ref deps) = self.deps {
            deps.voice.set_input_device(device.clone());
            crate::notch::wake();
            self.voice_ui = deps.companion_voice();
        }
        self.commit_config(true);
        self.toast = Some(format!(
            "Microphone · {}",
            device.as_deref().unwrap_or("System default")
        ));
    }

    fn refresh_microphones(&mut self) {
        self.input_devices = list_input_devices();
        self.toast = Some(format!("Found {} microphone(s)", self.input_devices.len()));
    }

    fn stop_active(&mut self) {
        if let Some(ref deps) = self.deps {
            let _ = parachute_cursor::emergency_release_all_inputs();
            deps.harness.lens.clear();
            deps.hub.request_cancel();
            deps.voice.stop_listening();
            self.voice_ui = deps.companion_voice();
            crate::notch::wake();
            self.toast = Some("Stopped execution and muted microphone".into());
        }
    }

    fn clear_memory(&mut self) {
        let store = parachute_core::MemoryStore::new_default();
        match store.clear_all() {
            Ok(_) => {
                if let Some(ref deps) = self.deps {
                    deps.new_session_signal.store(true, Ordering::SeqCst);
                }
                self.toast = Some("Cleared saved memory, scratchpad, session log, and recent tabs".into());
            }
            Err(e) => {
                self.toast = Some(format!("Could not clear memory: {e:#}"));
            }
        }
    }

    fn clear_lens(&mut self) {
        if let Some(ref deps) = self.deps {
            deps.harness.lens.clear();
        }
        self.active_lens_label = None;
        self.toast = Some("Cleared Dive Lens selection".into());
    }

    fn check_network_now(&mut self) {
        let (Some(deps), Some(handle)) = (self.deps.clone(), self.app_handle.clone()) else {
            return;
        };
        if self.network_checking {
            return;
        }
        self.network_checking = true;
        let cfg = self.cfg_snapshot.clone();
        let rt = deps.runtime.clone();
        rt.spawn(async move {
            let snap = deps.harness.refresh_network_status(&cfg, true).await;
            crate::notch::wake();
            let summary = match &snap.status {
                parachute_core::NetworkStatus::Healthy { rtt_ms } => format!("Online · {} ms", rtt_ms),
                parachute_core::NetworkStatus::Degraded { rtt_ms, loss_pct, .. } => {
                    format!("Slow network · {} ms ({}% loss)", rtt_ms, loss_pct)
                }
                parachute_core::NetworkStatus::Offline { .. } => {
                    "Offline · no internet reachability".into()
                }
                parachute_core::NetworkStatus::Unknown => "Not checked".into(),
            };
            let toast = snap.user_prompt().unwrap_or_else(|| format!("Internet healthy ({})", summary));
            handle.update(move |s, _| {
                s.network_checking = false;
                s.network_summary = Some(summary);
                s.toast = Some(toast);
                s.sync_from_live();
            });
        });
    }

    /// Hides the window to the tray when that setting is on. Returns `false` when the window
    /// should close as usual, including when there is no tray icon to bring it back.
    fn hide_to_tray(&self, tray_ready: bool) -> bool {
        let Some(app) = &self.app_handle else { return false };
        if !self.cfg_snapshot.close_to_tray || !tray_ready {
            return false;
        }
        app.hide();
        true
    }

    fn commit_config(&mut self, save_to_disk: bool) {
        self.cfg_snapshot.model = self.model_edit.text.trim().to_string();
        self.cfg_snapshot.normalize_model_variant();
        self.model_edit = TextEdit::new(&self.cfg_snapshot.model);
        self.cfg_snapshot.save_model();
        let api = self.cfg_snapshot.accounts.iter_mut()
            .find(|a| a.kind.is_byok() && a.kind == self.cfg_snapshot.provider && a.selected)
            .map_or(&mut self.cfg_snapshot.byok, |a| &mut a.api);
        api.openai_api_key = self.openai_key_edit.text.trim().to_string();
        api.openai_base_url = self.openai_url_edit.text.trim().to_string();
        api.anthropic_api_key = self.anthropic_key_edit.text.trim().to_string();
        api.anthropic_base_url = self.anthropic_url_edit.text.trim().to_string();
        api.gemini_api_key = self.gemini_key_edit.text.trim().to_string();
        api.freebuff_api_key = self.freebuff_key_edit.text.trim().to_string();
        api.gemini_base_url = self.gemini_url_edit.text.trim().to_string();

        if let Some(ref deps) = self.deps {
            let account = self.cfg_snapshot.account_id(&self.cfg_snapshot.provider);
            deps.harness
                .providers
                .for_account(account)
                .invalidate_readiness(&self.cfg_snapshot.provider);
            *deps.config.write() = self.cfg_snapshot.clone();
            crate::notch::wake();
        }
        // Headless previews exercise real switches without a live profile.
        if save_to_disk && self.deps.is_some() {
            match self.cfg_snapshot.save() {
                Ok(_) => self.toast = None,
                Err(e) => self.toast = Some(format!("Save error: {e:#}")),
            }
        }
        // Stefano, January 1: adding a CollectivIQ key must bring CollectivIQ's models. A new key
        // or address for an OpenAI-compatible server reads its list at once.
        if self.openai_list_is_stale() && self.deps.is_some() {
            self.list_served_models();
        }
    }

    /// Asks the OpenAI-compatible server in use what it serves, and offers that list. Only this
    /// connection is asked: no sign-in tool is started. A refusal leaves the list as it was.
    fn list_served_models(&mut self) {
        let (Some(deps), Some(handle)) = (self.deps.clone(), self.app_handle.clone()) else { return };
        let api = self.cfg_snapshot.api().clone();
        deps.runtime.spawn(async move {
            let Some(models) = parachute_providers::discovery::served_models(&api).await else { return };
            handle.update(move |s, _| s.offer_served_models(&api, models));
        });
    }

    /// Puts a server's own list in place of the fixed one, if the connection is still the one that
    /// was asked (the person may have typed another key meanwhile).
    fn offer_served_models(&mut self, asked: &parachute_core::ByokConfig, models: Vec<ModelInfo>) {
        let now = self.cfg_snapshot.api();
        if self.cfg_snapshot.provider != ProviderKind::OpenAiByok
            || now.openai_base_url.trim() != asked.openai_base_url.trim()
            || now.openai_api_key.trim() != asked.openai_api_key.trim()
        {
            return;
        }
        let count = models.len();
        let Some(status) = self.providers.iter_mut().find(|p| p.kind == ProviderKind::OpenAiByok) else { return };
        status.models = models;
        status.source = "server".into();
        self.toast = Some(format!("{count} model{} from your connection", if count == 1 { "" } else { "s" }));
    }

    /// Whether the OpenAI-compatible key or address changed since the model list was read.
    /// Remembers the new pair, so one change asks once.
    fn openai_list_is_stale(&mut self) -> bool {
        if self.cfg_snapshot.provider != ProviderKind::OpenAiByok {
            return false;
        }
        let api = self.cfg_snapshot.api();
        let now = (api.openai_base_url.trim().to_string(), api.openai_api_key.trim().to_string());
        if now.1.is_empty() && parachute_core::address::place(&now.0) != Ok(parachute_core::address::Place::ThisComputer) {
            return false;
        }
        let stale = self.listed_with.as_ref() != Some(&now);
        self.listed_with = Some(now);
        stale
    }

    fn trigger_provider_discovery(&mut self, live: bool) {
        let Some(deps) = self.deps.clone() else { return };
        let Some(handle) = self.app_handle.clone() else { return };
        self.discovery_version += 1;
        let version = self.discovery_version;
        self.discovering_providers = true;
        if live {
            self.toast = Some("Looking for installed providers…".into());
        }
        let last = self.providers.clone();
        deps.runtime.spawn(async move {
            let list = probe_all_providers(live, &last).await;
            handle.update(move |s, _| {
                if version != s.discovery_version { return; }
                s.set_providers(list);
                s.connection_note = None;
                s.discovering_providers = false;
                if live {
                    s.toast = Some("Discovered live subscription models".into());
                }
            });
        });
    }

    /// Every full refresh ends here, so prewarming resumes once the selected CLI is confirmed
    /// supported. Returns whether it did.
    fn set_providers(&mut self, list: Vec<ProviderStatus>) -> bool {
        let held = self.selected_outdated();
        self.providers = list;
        let resumed = held && !self.selected_outdated();
        if resumed { self.prewarm_selected_provider(); }
        resumed
    }

    fn apply_recheck(&mut self, fresh: ProviderStatus) -> bool {
        let mut list = self.providers.clone();
        let Some(old) = list.iter_mut().find(|p| p.kind == fresh.kind) else { return false };
        if old.installed == fresh.installed && old.outdated == fresh.outdated { return false; }
        *old = fresh;
        self.connection_note = None;
        self.set_providers(list)
    }

    /// Picks up a CLI the user updated in their own terminal. Also covers one that went missing
    /// while outdated, since an updater can remove the old copy before adding the new one.
    fn recheck_outdated(&mut self) {
        let (Some(deps), Some(handle)) = (self.deps.clone(), self.app_handle.clone()) else { return };
        if self.connecting.is_some() || self.discovering_providers || self.live_status.running { return; }
        let version = self.discovery_version;
        for (kind, known) in self.providers.iter().filter_map(|p| Some((p.kind.clone(), p.outdated.clone()?))) {
            let handle = handle.clone();
            deps.runtime.spawn(async move {
                let fresh = parachute_providers::discover_provider(kind, false, Some(known)).await;
                handle.update(move |s, _| {
                    if version != s.discovery_version || s.connecting.is_some() { return; }
                    s.apply_recheck(fresh);
                });
            });
        }
    }

    fn run_deterministic_sandbox(&mut self) {
        let Some(deps) = self.deps.clone() else { return };
        let Some(handle) = self.app_handle.clone() else { return };
        if self.test_running {
            return;
        }
        self.test_running = true;
        let cfg = deps.config.read().clone();
        let rt = deps.runtime.clone();
        rt.spawn(async move {
            let res = run_sandbox_deterministic_tests(&deps.harness, &cfg).await;
            handle.update(move |s, _| {
                s.test_results.extend(res);
                s.test_running = false;
            });
        });
    }

    fn run_single_test(&mut self, name: &'static str, goal: String, mode: TestMode) {
        let Some(deps) = self.deps.clone() else { return };
        let Some(handle) = self.app_handle.clone() else { return };
        if self.test_running {
            return;
        }
        self.test_running = true;
        let cfg = deps.config.read().clone();
        let rt = deps.runtime.clone();
        rt.spawn(async move {
            let res = run_test_case(&deps.harness, &cfg, name, goal, mode).await;
            handle.update(move |s, _| {
                s.test_results.push(res);
                s.test_running = false;
                s.sync_from_live();
            });
        });
    }
}

// Use the bundled variable face for both slots, including kit labels and trace values.
// Inter comes with the toolkit's theme. The other three are CollectivIQ's, bundled as TTF with
// their SIL Open Font License files in assets/fonts.
const FONTS: &[&[u8]] = &[
    rune_theme_opencode::FONTS[0],
    include_bytes!("../../../assets/fonts/ZenDots-Regular.ttf"),
    include_bytes!("../../../assets/fonts/IBMPlexMono-Regular.ttf"),
    include_bytes!("../../../assets/fonts/IBMPlexMono-Medium.ttf"),
    include_bytes!("../../../assets/fonts/BrunoAce-Regular.ttf"),
];
const FAMILIES: (&str, &str) = ("Inter", "Inter");

fn inter_style(size: f32, weight: f32) -> TextStyle {
    TextStyle::new(size, weight).tracking(-0.06 * size)
}

/// Zen Dots: one heading per setup screen. One weight, never made bold or slanted.
fn display_style(size: f32) -> TextStyle {
    TextStyle::new(size, 400.).family(rune::Family::Named("Zen Dots")).tracking(-0.01 * size)
}

/// IBM Plex Mono: keys, addresses and model names.
fn mono_style(size: f32) -> TextStyle {
    TextStyle::new(size, 400.).family(rune::Family::Named("IBM Plex Mono"))
}

fn companion_kit() -> Kit {
    let mut k = rune_theme_opencode::kit(pal().dark).clone();
    let ty = &mut k.ty;
    for style in [&mut ty.ui, &mut ty.ui_medium, &mut ty.ui_compact, &mut ty.small,
        &mut ty.small_medium, &mut ty.body, &mut ty.body_medium, &mut ty.text_small,
        &mut ty.text_small_medium, &mut ty.text_xsmall, &mut ty.text_xsmall_medium, &mut ty.mono] {
        // DESIGN.md rule 11: the kit's small styles (11 and 12 px) are raised to the 13 px floor,
        // on a line tall enough for them.
        let size = style.size.max(crate::theme::SMALLEST_TEXT);
        *style = inter_style(size, style.weight).lh(style.line_height.max((size * 1.3).round()));
    }
    // Parachute's motion (DESIGN.md): hover and press take `quick`, a switch takes `move`, all on
    // one ease-out curve, and nothing bounces. Pause motion stills these through the toolkit.
    {
        use crate::theme::{EASE_OUT, MOVE_MS, QUICK_MS, RADIUS_CONTROL, RADIUS_TILE};
        let ease = rune::Easing::cubic(EASE_OUT[0], EASE_OUT[1], EASE_OUT[2], EASE_OUT[3]);
        let quick = rune::Curve::tween(QUICK_MS as f32 / 1000., ease);
        k.motion = k.motion.hover_motion(quick, quick).press_motion(quick, quick);
        k.motion.control = rune::Spring::new(MOVE_MS as f32 / 1000., 0.);
        k.motion.overlay = rune::Spring::new(QUICK_MS as f32 / 1000., 0.);
        k.motion.disclosure = rune::Spring::new(MOVE_MS as f32 / 1000., 0.);
        // Corners get smaller as things nest: a control is 10, a tile 14.
        k.radius.lg = RADIUS_CONTROL;
        k.radius.xl = RADIUS_TILE;
    }
    k.c.page = bg_void();
    k.c.bg_base = bg_surface();
    k.c.bg_deep = bg_code();
    k.c.layer_01 = bg_surface();
    k.c.layer_02 = bg_elevated();
    k.c.layer_03 = bg_hover();
    k.c.layer_04 = if pal().dark { flat(crate::theme::Token(0x32323c, 255)) } else { flat(crate::theme::Token(0xd5d6e2, 255)) };
    // WCAG 1.4.11: a control can be told from what it sits on at 3:1. A field's edge, the edge of
    // a group of choices, and an off switch take the released `outline` token.
    k.c.border_weak = control_outline();
    // A text field's edge is drawn from this list: one inside line, in the outline colour, in
    // place of the toolkit's faint shadow.
    k.elevation = k.elevation.clone().with_input(vec![rune::Shadow {
        x: 0., y: 0., blur: 0., spread: 1., color: control_outline(), inset: true,
    }]);
    let mut switch = rune_kit::SwitchLook::kit(&k);
    switch.track_border = 1.;
    switch.track_border_off = control_outline();
    k.metrics.switch_look = Some(switch);
    let mut choices = rune_kit::SegmentedLook::kit(&k);
    choices.track_border_width = 1.;
    choices.track_border_color = control_outline();
    k.metrics.segmented_look = Some(choices);
    k.c.bg_button_neutral = bg_elevated();
    k.c.bg_contrast = accent();
    k.c.text_contrast = pal().on_action.color();
    k.c.icon_contrast = pal().on_action.color();
    k.c.border_muted = border_subtle();
    k.c.border_base = border_subtle();
    k.c.border_strong = border_strong();
    k.c.border_focus = pal().focus.color();
    k.c.text_base = text_primary();
    k.c.text_muted = text_muted();
    k.c.text_faint = text_dim();
    k.c.bg_accent = brand_accent();
    k.c.text_accent = accent();
    k.c.icon_base = text_primary();
    k.c.icon_muted = text_muted();
    k.c.icon_accent = accent();
    k
}

fn welcome_marker() -> std::path::PathBuf {
    AppConfig::config_path().with_file_name("welcome-v1")
}

/// What one press of the speech download does, said before it starts.
#[cfg(not(windows))]
const SPEECH_DOWNLOAD_NOTE: &str =
    "Downloads from huggingface.co and files.pythonhosted.org. Speech is then recognized on this computer.";
#[cfg(windows)]
const SPEECH_DOWNLOAD_NOTE: &str = "Downloads from huggingface.co and files.pythonhosted.org, and installs Microsoft’s Visual C++ runtime with winget if it is missing. Speech is then recognized on this computer.";

fn speech_label(model: SpeechModel) -> &'static str {
    model.display_name()
}

fn speech_help(model: SpeechModel) -> &'static str {
    match model {
        SpeechModel::Cohere2Nano => "Recommended main model · 14 languages, runs locally",
        SpeechModel::GigaAm => "Russian + English, runs locally",
        SpeechModel::Qwen3Asr => "Indonesian + English, runs locally",
        SpeechModel::WhisperUrdu => "Urdu (Pakistan), runs locally",
        SpeechModel::ParakeetUltra => "Romanian + 24 European languages, runs locally",
        SpeechModel::Moonshine => "Legacy English model (retired — Cohere 2 Nano recommended)",
    }
}

fn speech_options(s: &CompanionState, k: &Kit, id: &'static str, compact: bool) -> El {
    let mut choices = row().key(id).w_full().flex_wrap().gap(6.);
    if compact || s.setup_page.is_some() {
        choices = choices.justify_center();
    }
    for model in SpeechModel::PRIMARY {
        let skin = if model == s.speech_model { ButtonVariant::Contrast } else { ButtonVariant::Neutral };
        choices = choices.child(Button::new(speech_label(model)).help(speech_help(model))
            .control_size(ControlSize::Regular).variant(skin)
            .on_press(move |s: &mut CompanionState| s.choose_speech_model(model))
            .build(k).key(format!("speech-{}", model.languages())));
    }
    choices
}

/// When the welcome screen's drawing-in is finished, in seconds.
const INTRO_DONE: f32 = 1.45;

/// Where the welcome screen's drawing-in stands. With motion paused it is finished from the start
/// (DESIGN.md, Motion: paused, a screen goes straight to its finished state).
fn intro_time(seconds: f32, paused: bool) -> f32 {
    if paused { INTRO_DONE } else { seconds }
}

fn welcome(s: &CompanionState, page: usize, k: &Kit, window: (f32, f32), still: bool) -> El {
    let content_width = (window.0 - 40.).max(0.);
    let small = window.0 < 620.;
    let wrap = |label: El| if content_width < 810. {
        label.w(content_width).wrap().align(rune::Align::Center)
    } else { label };
    let mut center = col().w_full().grow(1.).center().gap(if small { 10. } else { 14. });
    let heading = |title: &str| wrap(text(title.to_owned())
        .font(display_style(if small { 21. } else { 30. }).lh(if small { 27. } else { 40. })).color(text_primary()));
    let note = |line: &str| wrap(text(line.to_owned()).font(inter_style(14., 420.).lh(21.)).color(text_muted()));
    let next = |label: &'static str, id: &'static str, page| Button::new(label)
        .control_size(ControlSize::Large).variant(if page == 2 && !s.voice_ui.ready { ButtonVariant::GhostMuted } else { ButtonVariant::Contrast })
        .on_press(move |s: &mut CompanionState| s.setup_page = Some(page)).build(k).key(id);
    match page {
        0 => {
            let t = intro_time(s.intro_seconds, still);
            let light = 1. - (1. - (t / 1.25).clamp(0., 1.)).powi(4);
            let write = ((t - 0.16) / 1.18).clamp(0., 1.);
            let fade = ((t - 0.84) / 0.52).clamp(0., 1.);
            center = center.child(crate::art::light(content_width.min(600.), light))
                .child(crate::art::signature(write))
                .child(text("Parachute").font(inter_style(if small { 42. } else { 54. }, 610.).lh(62.)).color(text_primary()).opacity(fade))
                .child(note("Speak or type a task. You can step in at any time.").opacity(fade))
                .child(el().h(16.))
                .child(next("Get started", "intro-go", 1));
        }
        1 => {
            center = center.child(crate::art::light(content_width.min(470.), 1.))
                .child(heading("Set up voice input"))
                .child(note("Choose a language for local transcription. You can also continue with text."))
                .child(note("Your chosen model receives commands and screen context."))
                .child(el().h(6.))
                .child(
                    speech_options(s, k, "welcome-speech-model", small),
                )
                .child(el().h(6.))
                .child(voice_setup(s, k))
                .child(el().h(8.))
                .child(next(if s.voice_ui.ready { "Continue" } else { "Continue with text" }, "voice-next", 2));
        }
        _ => {
            center = center.child(logo(84.)).child(heading("You’re in control"))
                .child(note(&format!("{} toggles the microphone. {} ends the task.", shortcut_shown(s),
                    if s.cfg_snapshot.hide_notch { "Esc" } else { "Stop on the notch" })))
                .child(note("Try saying “Open YouTube” or type a task."))
                .child(el().h(12.))
                // Parachute: the first run points to CollectivIQ and its key. Sign-in tools are not
                // offered here; installing one is never a single click on a welcome screen.
                .child(note("Parachute uses CollectivIQ. Add your API key to start."))
                .child(text(s.connection_note.clone().unwrap_or_else(|| {
                        "In CollectivIQ: Settings → Developer Access → Create API key → Developer API.".to_string()
                    }))
                    .w(content_width.min(560.)).wrap().align(rune::Align::Center)
                    .font(inter_style(13., 420.).lh(19.)).color(text_muted()))
                .child(row().w_full().flex_wrap().gap(12.).center()
                    .child(Button::new("Open Parachute").variant(ButtonVariant::Neutral).control_size(ControlSize::Large)
                        .on_press(|s: &mut CompanionState| s.finish_setup(false)).build(k).key("finish"))
                    .child(Button::new("Add API key").variant(ButtonVariant::Contrast).control_size(ControlSize::Large)
                        .on_press(|s: &mut CompanionState| s.finish_setup(true)).build(k).key("add-key")));
        }
    }
    if window.1 < 700. || small {
        center = col().grow(1.).shrink().min_h(0.).w_full()
            .scroll(ScrollSpec::default()).clip_rounded(0.).child(center.py(10.));
    }
    let mut dots = row().w_full().h(if small { 40. } else { 68. }).center().gap(6.);
    for i in 0..3 {
        dots = dots.child(el().size(if page == i { 20. } else { 6. }, 6.).radius(3.)
            .fill(if page == i { text_primary() } else { border_strong() }));
    }
    col().w_full().h_full().fill(bg_void())
        .child(row().w_full().h(if small { 48. } else { 68. }).px(24.).justify_between().items_center()
            .child(Button::new("Back").variant(ButtonVariant::GhostMuted).disabled(page == 0)
                .on_press(move |s: &mut CompanionState| s.setup_page = Some(page.saturating_sub(1)))
                .build(k).key("intro-back").opacity(if page == 0 { 0. } else { 1. }))
            .child(Button::new("Skip setup").variant(ButtonVariant::GhostMuted)
                .on_press(|s: &mut CompanionState| s.finish_setup(false)).build(k).key("intro-skip")))
        .child(center).child(dots)
}

fn build_custom_titlebar(s: &CompanionState) -> El {
    let win_btn = |key: &'static str, ic: &'static Icon, hover_bg: Color, label: &'static str| {
        row()
            .key(key)
            .w(42.0)
            .h(34.0)
            .center()
            .fill(Color::TRANSPARENT)
            .hover(hover_bg)
            .role("button")
            .label(label)
            .focusable(true)
            .child(icon(ic, 12.5).color(text_muted()))
    };

    let status_pill = if s.recording_hotkey {
        row()
            .px(8.0)
            .py(2.0)
            .radius(5.0)
            .fill(text_primary().alpha(0.14))
            .border(1.0, text_primary().alpha(0.55))
            .child(
                text("Recording shortcut · Press keys (Esc to cancel)")
                    .font(inter_style(13., 500.0).lh(18.))
                    .color(text_primary()),
            )
    } else {
        el()
    };

    let kill_switch = if s.live_status.running || s.voice_ui.listening {
        row()
            .key("titlebar-kill-switch")
            .h(25.)
            .px(10.)
            .mr(8.0)
            .gap(5.0)
            .items_center()
            .radius(6.0)
            .fill(warning_color().alpha(0.12))
            .hover(warning_color().alpha(0.22))
            .role("button")
            .label("Stop execution and mic")
            .focusable(true)
            .on_press(|s: &mut CompanionState| s.stop_active())
            .child(icon(&ICON_STOP, 11.).color(warning_color()))
            .child(
                text("Stop")
                    .font(inter_style(13., 560.).lh(18.))
                    .color(warning_color()),
            )
    } else {
        el()
    };

    row()
        .key("custom-titlebar")
        .w_full()
        .h(34.0)
        .fill(bg_void())
        .items_center()
        .child(
            row()
                .grow(1.0)
                .h_full()
                .px(12.0)
                .gap(8.0)
                .items_center()
                .window_drag()
                .child(status_pill)
                .child(el().grow(1.0)),
        )
        .child(kill_switch)
        .child(
            win_btn("win-min", &ICON_WIN_MIN, bg_hover(), "Minimize")
                .on_press(|_: &mut CompanionState, tx: &mut Tx| tx.minimize()),
        )
        .child(
            win_btn("win-max", &ICON_WIN_MAX, bg_hover(), "Maximize")
                .on_press(|_: &mut CompanionState, tx: &mut Tx| tx.toggle_maximized()),
        )
        .child(
            win_btn("win-close", &ICON_WIN_CLOSE, stop_color(), "Close")
                .on_press(|s: &mut CompanionState, tx: &mut Tx| {
                    // `close_window` skips the close-request hook, so check here as well.
                    if !s.hide_to_tray(crate::notch::tray_ready()) {
                        tx.close_window();
                    }
                }),
        )
}

fn speech_model_banner(s: &CompanionState, k: &Kit) -> Option<El> {
    if (s.tab == ActiveTab::Models && s.settings_page == 1) || (s.speech_installed && s.installing.is_none()) {
        return None;
    }
    let model = s.speech_model.label();
    let content = if let Some(p) = s.installing {
        row()
            .w_full()
            .items_center()
            .justify_between()
            .gap(12.0)
            .child(
                text(format!("Installing {model} · {p}%"))
                    .font(inter_style(13., 500.0).lh(18.))
                    .color(text_primary()),
            )
            .child(
                row()
                    .w(160.0)
                    .h(5.0)
                    .radius(2.5)
                    .fill(bg_hover())
                    .child(el().w(1.6 * p as f32).h(5.0).radius(2.5).fill(text_primary())),
            )
    } else {
        row()
            .w_full()
            .items_center()
            .justify_between()
            .gap(12.0)
            .child(
                col()
                    .grow(1.0)
                    .shrink()
                    .min_w(0.0)
                    .gap(2.0)
                    .child(
                        text(format!("{model} voice model not installed"))
                            .font(inter_style(13., 600.0).lh(18.))
                            .color(text_primary()),
                    )
                    .child(
                        text(
                            s.setup_error
                                .clone()
                                .unwrap_or_else(|| format!("{} speech recognition on this computer ({} MB).",
                                    s.speech_model.language_summary(), crate::install::download_mb(s.speech_model, true))),
                        )
                        .font(inter_style(13., 400.0).lh(18.))
                        .color(text_muted())
                        .truncate(),
                    ),
            )
            .child(
                Button::new(&format!("Install {model}"))
                    .variant(ButtonVariant::Contrast)
                    .control_size(ControlSize::Small)
                    .on_press(|s: &mut CompanionState| s.install_voice())
                    .build(k)
                    .key("banner-install-speech"),
            )
    };

    Some(
        row()
            .w_full()
            .px(24.0)
            .pt(12.0)
            .child(
                row()
                    .w_full()
                    .px(14.0)
                    .py(10.0)
                    .radius(10.0)
                    .fill(bg_surface())
                    .border(1.0, border_strong())
                    .child(content),
            ),
    )
}

fn startup_notice(provider: &ProviderKind, (width, height): (f32, f32)) -> El {
    let compact = height < 440. || width < 340.;
    let inset = if compact { 10. } else { 18. };
    let title = format!("Starting {} CLI", provider.short_name());
    let mut copy = col().grow(1.).shrink().min_w(0.).gap(2.)
        .child(text(title.clone()).truncate().font(inter_style(13.5, 560.).lh(18.)).color(text_primary()));
    if !compact {
        copy = copy.child(text("The first launch can take a few seconds.")
            .truncate().font(inter_style(13., 430.).lh(17.)).color(text_muted()));
    }
    row().key("cli-startup").role("status").label(title)
        .pin(None, None, Some(inset), Some(inset))
        .w((width - 2. * inset).clamp(0., if compact { 228. } else { 290. }))
        .items_center().gap(12.).px(14.).py(if compact { 9. } else { 13. })
        .fill(bg_elevated()).border(1., border_strong()).radius(13.)
        .shadow(5., 18., crate::theme::SHADOW.color())
        .children((height >= 270.).then(|| row().size(30., 30.).radius(8.).center().fill(bg_hover())
            .child(icon(&ICON_TERMINAL, 16.).color(accent()))))
        .child(copy)
}

pub fn view(s: &CompanionState, cx: &mut Cx<CompanionState>) -> El {
    // Parachute: the press sound (Signature Kit 10.1). The window has four layouts (setup, narrow,
    // narrow with its menu open, and the full window); all of them get the one observer. It sees
    // every button going down and takes nothing; a press counts when what is under the pointer is
    // something pressable.
    screens(s, cx).on_any_press(|_: &mut CompanionState, button, at, tx| {
        if button != rune::PointerButton::Primary {
            return;
        }
        tx.element_at_with(at.window_x, at.window_y, rune::Pick::new().interactive(true),
            |s: &mut CompanionState, hit, _| {
                if hit.is_some_and(|hit| is_a_button_press(hit.key(), hit.path())) {
                    s.presses = s.presses.wrapping_add(1);
                }
            });
    })
}

/// Whether a press on this element is a press on a control. Three things that take a press are
/// not: a text box (the start of typing, which is always silent), the areas that drag the window,
/// and the send button, which is counted when the request is really sent.
fn is_a_button_press(key: Option<&str>, path: &str) -> bool {
    let text_box = key == Some("input") && path.ends_with("/value/input");
    let drags_window = key == Some("sidebar-brand") || path.contains("/custom-titlebar/") && key.is_none();
    !(text_box || drags_window || key == Some("btn-run"))
}

fn screens(s: &CompanionState, cx: &mut Cx<CompanionState>) -> El {
    // Parachute: Light, Dark or the computer's own, chosen in Settings. Set before anything draws.
    let look = crate::theme::palette(s.cfg_snapshot.appearance, cx.system_dark());
    crate::theme::use_palette(look);
    // The question card is another window, painted on another thread: tell it which appearance.
    // Previews and tests have no such window, and must not change what a running test reads.
    if s.deps.is_some() {
        crate::theme::share_palette(look);
    }
    let k = companion_kit();
    // Parachute: Return and Space press the control that has keyboard focus, and its ring is the
    // design's `focus` colour (DESIGN.md, Accessibility). Text fields keep Return for themselves.
    // A click still leaves focus where it was, so typing carries on in the text box.
    cx.press_on_return();
    cx.focus_ring(2., 2., pal().focus.color());
    // Parachute: Pause motion holds everything still. Off leaves the computer's own setting alone.
    if s.cfg_snapshot.pause_motion {
        cx.reduced_motion(true);
    }
    // Parachute: one soft sound for what just changed.
    if let Some(sounds) = &s.sounds {
        sounds.look(s.seen(), s.may_make_sound(), s.microphone_open_or_opening());
    }

    let layout = layout::Layout::new(cx.window_size());
    let root = col().w_full().h_full();
    if let Some(page) = s.setup_page {
        return root.fill(bg_void())
            .child(build_custom_titlebar(s))
            .child(welcome(s, page, &k, cx.window_size(), cx.is_reduced_motion()).grow(1.).shrink().min_h(0.));
    }

    let mut content = col().key("workspace").grow(1.).shrink().min_w(0.).h_full()
        .fill(bg_void()).child(build_custom_titlebar(s));
    if layout.compact {
        content = content.child(layout::navigation(s));
        if s.menu_open {
            return content.child(build_sidebar(s, &k, false).w_full().grow(1.).shrink().min_h(0.));
        }
    }
    if let Some(banner) = speech_model_banner(s, &k) {
        content = content.child(banner);
    }
    // Keep the notification out of layout and above a docked command bar.
    let mut notice = s.cli_starting().then(|| startup_notice(&s.cfg_snapshot.provider, cx.window_size()));
    content = content.child(match s.tab {
        ActiveTab::Timeline => {
            let input = composer(s, &k, layout.stack);
            if s.runs.is_empty() || (s.fresh_session && !s.live_status.running) {
                layout.home(s, &k, !cx.is_reduced_motion() && cx.window_focused(), input)
            } else {
                col().w_full().grow(1.).shrink().min_h(0.)
                    .child(build_timeline_pane(s, &k, layout.stack).children(notice.take()))
                    .child(input)
            }
        }
        ActiveTab::Models => build_models_pane(s, &k, layout.stack),
        ActiveTab::Tests => build_tests_pane(s, &k),
        ActiveTab::Help => help::pane(s, &k, layout.stack),
        ActiveTab::Talk => talk::pane(s, &k, layout.stack),
    }).children(notice);
    if layout.compact {
        root.child(content)
    } else {
        let glass = (cx.window_backdrop().is_active() || cfg!(target_os = "macos"))
            && !cx.system_reduced_transparency();
        row().w_full().h_full().child(build_sidebar(s, &k, glass)).child(content)
    }
}

fn ultra_fast_switch(s: &CompanionState, k: &Kit, key: &'static str) -> El {
    Switch::new(s.cfg_snapshot.ultra_fast_mode)
        .key(key)
        .label("Ultra-fast mode")
        .hide_label()
        .track_on_color(brand_accent())
        .on_toggle(CompanionState::toggle_ultra_fast)
        .build(k)
}

fn ultra_shortcut(s: &CompanionState, k: &Kit, key: &'static str) -> El {
    let ink = if s.cfg_snapshot.ultra_fast_mode { text_primary() } else { text_muted() };
    // Keep the entire row inside the switch's keyboard and pointer target.
    ultra_fast_switch(s, k, key)
        .h(40.).px(10.).justify_end().items_center()
        .radius(9.).hover(bg_hover())
        .child(row().pin(Some(10.), Some(0.), None, Some(0.)).items_center().gap(10.)
            .a11y_hidden()
            .child(icon(&ICON_BOLT, 17.).color(ink))
            .child(text("Ultra-fast").font(inter_style(13., 500.)).color(ink)))
}

fn build_sidebar(s: &CompanionState, k: &Kit, blurred: bool) -> El {
    let brand = row().key("sidebar-brand").w_full().h(72.).px(20.).gap(9.)
        .window_drag().items_center()
        .child(crate::art::sidebar_mark(34.))
        .child(text("Parachute").font(inter_style(18., 620.).lh(24.)).color(text_primary()))
        .child(pill_badge(APP_SHORT_VERSION, text_muted()));

    let model = row().key("sidebar-model").w_full().h(56.).px(11.).gap(8.)
        .items_center().radius(10.).hover(bg_hover()).role("button").label("Change model").focusable(true)
        .on_press(|s: &mut CompanionState| {
            s.menu_open = false;
            s.tab = ActiveTab::Models;
            s.settings_page = 0;
        })
        .child(col().grow(1.).shrink().min_w(0.).gap(3.)
            .child(text(s.cfg_snapshot.model_effort_label()).truncate()
                .font(inter_style(13.5, 550.).lh(17.)).color(text_primary()))
            .child(text(s.cfg_snapshot.provider.short_name()).truncate()
                .font(inter_style(13., 450.).lh(18.)).color(text_dim())))
        .child(icon(&ICON_NEXT, 14.).color(text_dim()));

    let nav_item = |label: &'static str, ic: &'static Icon, tab: ActiveTab, key: &'static str| {
        let active = s.tab == tab;
        row()
            .key(key).role("button").label(label).focusable(true)
            .w_full().h(37.).px(12.).gap(10.).items_center().radius(9.)
            .fill(if active { text_primary().alpha(0.08) } else { Color::TRANSPARENT })
            .hover(text_primary().alpha(0.11))
            .on_press(move |s: &mut CompanionState| {
                { s.menu_open = false; }
                if tab == ActiveTab::Timeline { s.fresh_session = false; }
                s.tab = tab;
            })
            .child(icon(ic, 17.0).color(if active { text_primary() } else { text_muted() }))
            .child(
                text(label)
                    .font(inter_style(14., if active { 560. } else { 450. }).lh(19.))
                    .color(if active { text_primary() } else { text_muted() }),
            )
    };

    let new_session = row().key("new-session-btn").role("button").label("New session").focusable(true)
        .w_full().h(38.).px(12.).gap(10.).radius(10.).items_center()
        .fill(accent().alpha(0.045)).border(1., border_strong()).hover(accent().alpha(0.11))
        .on_press(|s: &mut CompanionState| {
            s.menu_open = false;
            s.tab = ActiveTab::Timeline;
            if let Some(d) = &s.deps {
                d.new_session_signal.store(true, Ordering::SeqCst);
            }
            s.fresh_session = true;
            s.details = false;
            s.toast = Some("Next command starts a new session. Saved memory stays available.".into());
        })
        .child(icon(&ICON_NEW, 17.).color(accent_on_tint()))
        .child(text("New session").font(inter_style(14., 560.)).color(accent_on_tint()));

    let nav = col()
        .w_full()
        .px(12.)
        .gap(3.)
        .child(new_session.mb(6.))
        .child(nav_item("Timeline", &ICON_TIMELINE, ActiveTab::Timeline, "nav-timeline"))
        .child(nav_item("Talk", &ICON_MIC, ActiveTab::Talk, "nav-talk"))
        .child(nav_item("Settings", &ICON_MODELS, ActiveTab::Models, "nav-models"))
        // Parachute: How to use is always last.
        .child(nav_item("How to use", &ICON_HELP, ActiveTab::Help, "nav-help"));

    let mut runs_list = col().w_full().gap(4.);
    if s.runs.is_empty() {
        runs_list = runs_list.child(text("Your tasks will appear here.")
            .font(inter_style(13., 420.).lh(18.)).color(text_dim()).wrap().px(11.).py(6.));
    }
    for run in s.runs.iter().rev().take(24) {
        let id = run.run_id.clone();
        let selected = !s.fresh_session && s.tab == ActiveTab::Timeline && s.selected_run_id.as_ref() == Some(&id);
        let count = run.events.iter().filter(|e| e.kind == TraceEventKind::RunStarted).count();
        let label = if count > 1 { format!("{count} commands") } else { short_model(&run.model) };
        let status = match run.success { Some(true) => "Completed", Some(false) => "Stopped", None => "Running" };
        let duration = run.total_ms.map(|ms| format!("{:.1} s", ms as f64 / 1000.))
            .unwrap_or_else(|| status.into());
        runs_list = runs_list.child(
            row().key(format!("run-{id}")).role("button").label(format!("{status} · {}", run.goal)).focusable(true)
                .w_full().px(11.).py(10.).gap(10.).radius(9.)
                .fill(if selected { text_primary().alpha(0.065) } else { Color::TRANSPARENT })
                .hover(text_primary().alpha(0.10))
                .on_press(move |s: &mut CompanionState| {
                    s.menu_open = false;
                    s.fresh_session = false;
                    s.selected_run_id = Some(id.clone());
                    s.tab = ActiveTab::Timeline;
                })
                .child(el().size(6., 6.).mt(6.).radius(3.).fill(run_color(run.success)))
                .child(col().grow(1.).shrink().min_w(0.).gap(4.)
                    .child(text(run.goal.clone()).truncate().font(inter_style(13.5, 500.).lh(18.))
                        .color(if selected { text_primary() } else { text_muted() }))
                    .child(text(format!("{label}  ·  {duration}")).key(if selected { "recent-first-meta" } else { "recent-meta" }).truncate()
                        .font(inter_style(13., 420.).lh(18.)).color(if selected { text_muted() } else { text_dim() }))),
        );
    }

    let shortcut = if s.recording_hotkey {
        "Press keys…".to_string()
    } else {
        shortcut_shown(s)
    };
    let shortcut_button = row().key("footer-hotkey-recorder").w_full()
        .h(40.).px(10.).gap(10.).radius(9.).items_center().hover(bg_hover())
        .role("button").label("Change microphone shortcut").focusable(true)
        .help("Record a new shortcut. Press Esc to cancel.")
        .on_press(|s: &mut CompanionState| s.start_recording_hotkey())
        .child(icon(&ICON_MIC, 17.).color(if s.voice_ui.listening { accent() } else { text_muted() }))
        .child(text("Voice").font(inter_style(13., 500.)).color(text_muted()))
        .child(el().grow(1.))
        .child(row().px(7.).py(4.).radius(6.).shrink().min_w(0.)
            .fill(text_primary().alpha(0.055)).border(1., text_primary().alpha(0.08))
            .child(text(shortcut).font(inter_style(13., 500.).lh(18.)).truncate()
                .color(if s.recording_hotkey { accent() } else { text_muted() })));

    let ultra_button = ultra_shortcut(s, k, "sidebar-ultra-fast").w_full();

    let footer = col().w_full().px(12.).pt(8.).pb(12.).gap(5.)
        .border_sides([1., 0., 0., 0.], text_primary().alpha(0.07));
    let footer = footer.child(ultra_button).child(shortcut_button).child(model);

    let sidebar = if blurred && cfg!(target_os = "macos") {
        col().fill(bg_sidebar().alpha(0.90)).system_material(rune::SystemMaterial::Sidebar)
    } else if blurred {
        col().fill(bg_sidebar().alpha(0.88))
    } else {
        col().gradient(bg_surface(), bg_sidebar())
    };
    sidebar
        .key("sidebar")
        .w(layout::SIDEBAR)
        .h_full()
        .border_sides([0., 1., 0., 0.], text_primary().alpha(0.075))
        .child(brand)
        .child(nav)
        .child(text("Recent activity").key("recent-heading").px(23.).pt(24.).pb(9.)
            .font(inter_style(13., 520.).lh(17.)).color(text_muted()))
        .child(
            runs_list
                .px(12.)
                .grow(1.0)
                .shrink()
                .min_h(0.0)
                .scroll(ScrollSpec::default()).clip_rounded(0.),
        )
        .child(footer)
}

fn composer(s: &CompanionState, k: &Kit, stack: bool) -> El {
    let mic_skin = if s.voice_ui.listening {
        ButtonSkin::for_variant(k, ButtonVariant::Neutral)
            .fill(success_color().alpha(0.12)).ink(success_color()).icon(success_color())
    } else {
        ButtonSkin::for_variant(k, ButtonVariant::GhostMuted).icon(text_muted()).ink(text_muted())
    };

    let input = TextInput::new(&s.goal_edit)
        .width(None)
        .height(38.).plain().text_style(inter_style(15., 440.).lh(22.))
        .placeholder(if s.live_status.running { "Add a correction…" } else { "Describe a task…" })
        .on_edit(|s: &mut CompanionState| &mut s.goal_edit)
        .on_change(|s: &mut CompanionState, _| s.handle_goal_changed())
        .on_submit(|s: &mut CompanionState, _| s.submit_goal())
        .label("Command prompt")
        .build(k);

    let action = if s.live_status.running { "Send" } else { "Run" };
    let run_btn = IconButton::new(&ICON_RUN)
        .control_size(ControlSize::ExtraLarge)
        .side(38.)
        .skin(ButtonSkin::for_variant(k, ButtonVariant::Contrast).icon(k.c.icon_contrast))
        .label(action)
        .help(action)
        .on_press(|s: &mut CompanionState| s.submit_goal())
        .build(k)
        .radius(19.)
        .key("btn-run");

    let voice = if s.voice_ui.listening { "Listening" } else { "Voice" };
    let mic_btn = if stack {
        IconButton::new(&ICON_MIC)
            .control_size(ControlSize::ExtraLarge)
            .side(38.)
            .skin(mic_skin)
            .label(voice)
            .help(voice)
            .on_press(|s: &mut CompanionState| s.toggle_voice())
            .build(k)
            .radius(19.)
    } else {
        Button::new(voice)
            .icon(&ICON_MIC)
            .control_size(ControlSize::Large)
            .skin(mic_skin)
            .on_press(|s: &mut CompanionState| s.toggle_voice())
            .build(k)
            .radius(14.)
    }.key("btn-voice");

    let (run_btn, mic_btn) = (run_btn.press_scale(0.96), mic_btn.press_scale(0.96));
    let mut top_row = row()
        .w_full()
        .gap(8.0)
        .items_center();
    let field = if stack && s.live_status.running {
        top_row = top_row.child(el().grow(1.));
        Some(input)
    } else {
        top_row = top_row.child(el().grow(1.).shrink().min_w(0.).child(input));
        None
    };
    top_row = top_row.child(mic_btn).child(run_btn);

    if s.live_status.running {
        let stop_btn = Button::new("Stop")
            .icon(&ICON_STOP)
            .skin(ButtonSkin::for_variant(k, ButtonVariant::Neutral)
                .fill(warning_color().alpha(0.12)).ink(warning_color()).icon(warning_color()))
            .control_size(ControlSize::Large)
            .on_press(|s: &mut CompanionState| s.stop_active())
            .build(k)
            .key("btn-stop");
        top_row = top_row.child(stop_btn);
    }

    // The harness may retain its cold-start label after the first token.
    // Only the selected provider's live startup guard owns that notification.
    let message = if s.live_status.running {
        let status = &s.live_status.status_text;
        let startup = ProviderKind::all_byos().iter()
            .filter_map(parachute_providers::ProviderEngine::cli_startup_label)
            .any(|label| label == status.as_str());
        (!startup).then_some(status)
    }
        else if !s.voice_ui.partial_transcript.is_empty() { Some(&s.voice_ui.partial_transcript) }
        else { s.toast.as_ref() };
    let mut panel = col().w_full().px(28.).pb(26.).pt(14.).gap(10.).fill(bg_void());
    if let Some(ref net_msg) = s.live_status.network_prompt {
        let badge = s
            .live_status
            .network_badge
            .as_deref()
            .unwrap_or("Network notice");
        panel = panel.child(
            row()
                .w_full()
                .px(12.)
                .py(8.)
                .gap(8.)
                .items_center()
                .fill(bg_surface())
                .radius(10.)
                .border(1., border_strong())
                .child(
                    text(badge.to_string())
                        .font(inter_style(13., 650.))
                        .color(warning_color()),
                )
                .child(
                    text(net_msg.clone())
                        .grow(1.)
                        .shrink()
                        .min_w(0.)
                        .font(inter_style(13., 450.))
                        .color(text_muted())
                        .truncate(),
                ),
        );
    }
    if let Some(ref lens_label) = s.active_lens_label {
        panel = panel.child(
            row()
                .w_full()
                .px(12.)
                .py(7.)
                .gap(8.)
                .items_center()
                .justify_between()
                .fill(bg_surface())
                .radius(10.)
                .border(1., border_strong())
                .child(
                    text(lens_label.clone())
                        .grow(1.)
                        .shrink()
                        .min_w(0.)
                        .font(inter_style(13., 550.))
                        .color(text_muted())
                        .truncate(),
                )
                .child(
                    Button::new("Clear")
                        .variant(ButtonVariant::GhostMuted)
                        .control_size(ControlSize::Small)
                        .on_press(|s: &mut CompanionState| s.clear_lens())
                        .build(k)
                        .key("btn-clear-lens"),
                ),
        );
    }
    if s.live_status.running && !s.live_status.thinking_text.is_empty()
        && !s.live_status.thinking_text.starts_with("First-time CLI startup · ") {
        panel = panel.child(text(format!("Thinking  ·  {}", s.live_status.thinking_text))
            .font(inter_style(13., 500.)).color(text_primary()).truncate());
    }
    if let Some(msg) = message {
        panel = panel.child(text(msg.clone()).font(inter_style(13., 440.).lh(18.)).color(text_muted()).truncate().help(msg.clone()));
    }
    if stack {
        panel = panel.px(12.).pb(12.);
    }
    if let Some(input) = field {
        top_row = col().w_full().gap(8.).child(input).child(top_row);
    }
    let frame = top_row.key("composer-frame").pl(16.).pr(9.).py(9.)
        .fill(bg_elevated()).radius(28.)
        .border(1., if s.goal_edit.focused { accent().alpha(0.8) } else { border_strong() });
    panel.child(frame)
}

fn build_timeline_pane(s: &CompanionState, k: &Kit, stack: bool) -> El {
    let selected = s
        .selected_run_id
        .as_deref()
        .and_then(|id| s.runs.iter().find(|r| r.run_id == id))
        .or_else(|| s.runs.last());

    let Some(run) = selected else { return el() };

    let run_id = run.run_id.clone();
    let json_id = run_id.clone();
    let state = match run.success { Some(true) => "Completed", Some(false) => "Stopped", None => "Running" };
    let is_latest = s.runs.last().is_some_and(|l| l.run_id == run.run_id);
    let shown_model = if is_latest && run.model != s.cfg_snapshot.model {
        format!("{} (next: {})", short_model(&run.model), s.cfg_snapshot.model_display_name())
    } else {
        short_model(&run.model)
    };
    let inset = if stack { 16. } else { 32. };
    let duration = run.total_ms.map(|ms| format!("  ·  {:.2} s", ms as f64 / 1000.)).unwrap_or_default();
    let description = col().grow(1.).shrink().min_w(0.).gap(9.)
        .child(text(run.goal.clone()).font(inter_style(24., 590.).lh(30.)).color(text_primary())
            .truncate().help(run.goal.clone()))
        .child(row().w_full().gap(8.).items_center()
            .child(el().size(7., 7.).radius(4.).fill(run_color(run.success)))
            .child(text(state).font(inter_style(13., 500.)).color(run_color(run.success)))
            .child(text(format!("·  {shown_model}{duration}")).truncate().grow(1.).shrink().min_w(0.)
                .font(inter_style(13., 430.)).color(text_dim())));
    let actions = row().gap(5.).items_center().flex_wrap()
        .child(Button::new(if s.details {"Summary"} else {"Details"})
            .variant(ButtonVariant::Neutral).on_press(|s: &mut CompanionState| s.details = !s.details).build(k).key("details"))
        .child(Button::new("Copy run").help("Copy run as Markdown").icon(&ICON_COPY).variant(ButtonVariant::GhostMuted)
            .on_press(move |s: &mut CompanionState| {
                if let Some(r) = s.runs.iter().find(|r| r.run_id == run_id) { s.copy_text(&r.to_markdown(), "Markdown"); }
            }).build(k).key("copy-md"))
        .child(Button::new("Copy data").help("Copy run as JSON").variant(ButtonVariant::GhostMuted)
            .on_press(move |s: &mut CompanionState| {
                if let Some(r) = s.runs.iter().find(|r| r.run_id == json_id) { s.copy_text(&r.to_json_pretty(), "run data"); }
            }).build(k).key("copy-json"));

    let header = if stack {
        col().gap(12.).child(description.w_full()).child(actions.w_full())
    } else {
        row().gap(16.).items_center().child(description).child(actions)
    }.w_full().px(inset).pt(14.).pb(22.);

    let mut feed = col().w_full().px(inset).pb(14.).gap(if s.details { 12. } else { 0. });
    for (idx, ev) in run.events.iter().enumerate().rev() {
        if !s.details {
            let (label, body) = match ev.kind {
                TraceEventKind::RunStarted => ("You", ev.content.trim_start_matches("Goal: ")),
                TraceEventKind::ContextHandoff => ("Handoff", ev.content.as_str()),
                TraceEventKind::WordSteer => ("Update", ev.content.split(" | New:").next()
                    .unwrap_or_default().trim_start_matches("Full: ").trim_matches('"')),
                TraceEventKind::ModelThought if ev.title == "Plan Thought" => ("Thinking", ev.content.as_str()),
                TraceEventKind::ToolResult => ("Action", ev.content.as_str()),
                TraceEventKind::Error => ("Error", ev.content.as_str()),
                TraceEventKind::RunCompleted => ("Done", ev.content.as_str()),
                TraceEventKind::RunCancelled => ("Stopped", ev.content.as_str()),
                _ => continue,
            };
            let tone = match ev.kind {
                TraceEventKind::RunCompleted => success_color(),
                TraceEventKind::RunCancelled | TraceEventKind::Error => warning_color(),
                TraceEventKind::WordSteer | TraceEventKind::RunStarted => accent(),
                _ => text_muted(),
            };
            let mut title = row().w_full().items_center().gap(10.)
                .child(text(label).font(inter_style(13., 530.).lh(18.)).color(tone));
            if let Some(ms) = ev.duration_ms {
                title = title.child(text(format!("{ms} ms")).font(inter_style(13., 420.)).color(text_dim()));
            }
            let marker = col().w(14.).items_center().gap(5.).pt(3.)
                .child(el().size(12., 12.).radius(6.).fill(tone.alpha(0.13)).center()
                    .child(el().size(6., 6.).radius(3.).fill(tone)))
                .child(el().w(1.).grow(1.).fill(border_strong()));
            feed = feed.child(row().key(format!("event-{}", ev.id)).w_full()
                .gap(14.).items_stretch().child(marker)
                .child(col().grow(1.).shrink().min_w(0.).gap(5.).pb(23.)
                    .child(title)
                    .child(text(body.to_owned()).w_full().wrap()
                        .font(inter_style(15., 420.).lh(22.)).color(text_primary()))));
            continue;
        }
        let (tone, tag) = match ev.kind {
            TraceEventKind::ContextHandoff => (text_primary(), "Handoff"),
            TraceEventKind::ReadinessCheck => (text_muted(), "Ready"),
            TraceEventKind::LocalDecision => (text_primary(), "Local"),
            TraceEventKind::WordSteer | TraceEventKind::UserUtterance => (text_primary(), "Voice or text"),
            TraceEventKind::DomChangeSteer => (text_primary(), "Screen change"),
            TraceEventKind::DomSnapshot => (text_muted(), "Screen snapshot"),
            TraceEventKind::ModelThought => (text_primary(), "Thought"),
            TraceEventKind::StreamAction => (text_primary(), "Stream"),
            TraceEventKind::ToolCall => (text_primary(), "Tool call"),
            TraceEventKind::ToolResult => (text_primary(), "Result"),
            TraceEventKind::Verification => (text_primary(), "Verification"),
            TraceEventKind::LensSelection => (text_primary(), "Lens"),
            TraceEventKind::Error => (warning_color(), "Error"),
            TraceEventKind::RunCompleted => (success_color(), "Completed"),
            TraceEventKind::RunCancelled => (warning_color(), "Cancelled"),
            _ => (text_muted(), "Info"),
        };

        let event_id = ev.id.clone();
        let copy_lbl = format!("Step {} {}", ev.step, tag);
        let time_str = ev.timestamp.format("%H:%M:%S%.3f").to_string();

        let mut card_inner = col()
            .grow(1.0)
            .shrink()
            .min_w(0.0)
            .px(16.)
            .py(14.)
            .gap(10.)
            .child(
                row()
                    .w_full()
                    .gap(8.0)
                    .items_center()
                    .flex_wrap()
                    .child(pill_badge(&format!("Step {} · {}", ev.step, tag), tone))
                    .child(if stack {
                        el().grow(1.)
                    } else {
                        text(ev.title.clone()).help(ev.title.clone())
                            .font(inter_style(13., 550.).lh(17.)).color(text_primary())
                            .truncate().grow(1.).shrink().min_w(0.)
                    })
                    .child(
                        text(match ev.duration_ms {
                            Some(ms) => format!("{} ms  ·  {}", ms, time_str),
                            None => time_str,
                        })
                        .font(inter_style(13., 400.0).lh(18.))
                        .color(text_dim()),
                    )
                    .child(
                        Button::new("Copy")
                            .variant(ButtonVariant::GhostMuted)
                            .control_size(ControlSize::Small)
                            .on_press(move |s: &mut CompanionState| {
                                if let Some(ev) = s.runs.iter().flat_map(|r| &r.events).find(|e| e.id == event_id) {
                                    s.copy_text(&ev.to_markdown(), &copy_lbl);
                                }
                            })
                            .build(k)
                            .key(format!("copy-ev-{idx}")),
                    ),
            );

        if stack {
            card_inner = card_inner.child(text(ev.title.clone()).w_full().wrap()
                .font(inter_style(14., 550.).lh(19.)).color(text_primary()));
        }
        if let Some(ref args) = ev.tool_args {
            let pretty = serde_json::to_string_pretty(args).unwrap_or_default();
            card_inner = card_inner.child(code_block(&pretty, text_primary()));
        }

        if !ev.content.trim().is_empty() {
            let is_code = matches!(
                ev.kind,
                TraceEventKind::DomSnapshot | TraceEventKind::DomChangeSteer
            );
            if is_code {
                card_inner = card_inner.child(code_block(ev.content.trim(), text_muted()));
            } else {
                card_inner = card_inner.child(
                    text(ev.content.trim().to_string())
                        .font(inter_style(14., 420.).lh(20.))
                        .color(text_primary().alpha(0.9))
                        .wrap(),
                );
            }
        }

        let card = row()
            .key(format!("ev-card-{}", ev.id))
            .w_full()
            .radius(13.)
            .fill(bg_surface())
            .border(1., border_subtle())
            .child(card_inner);

        feed = feed.child(card);
    }

    col()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .w_full()
        .child(header)
        .child(
            feed.key(format!("feed-{}-{}", run.run_id, s.details)).grow(1.0)
                .shrink()
                .min_h(0.0)
                .scroll(ScrollSpec::default()).clip_rounded(0.),
        )
}

fn provider_button(s: &CompanionState, p: &ProviderStatus, k: &Kit, prefix: &str) -> El {
    let kind = p.kind.clone();
    if kind.is_byok() {
        let pk = kind.clone();
        return Button::new("Configure API")
            .variant(ButtonVariant::Neutral)
            .on_press(move |s: &mut CompanionState| {
                let id = s.cfg_snapshot.account_id(&pk);
                s.choose_account(pk.clone(), id);
                s.settings_page = 0;
            })
            .build(k)
            .key(format!("{prefix}-{}", p.id));
    }
    if let Some(old) = p.needs_update() {
        let label = if prefix == "welcome" {
            format!("Copy {} update command", kind.short_name())
        } else {
            "Copy update command".to_string()
        };
        let command = old.update_command.clone();
        return Button::new(label)
            .variant(ButtonVariant::Neutral)
            .on_press(move |s: &mut CompanionState| {
                s.copy_text(&command, "update command");
                // The welcome screen has no toast.
                s.connection_note = s.toast.as_ref().map(|t| format!("{t}. Run it in a terminal: {command}"));
            })
            .build(k)
            .key(format!("{prefix}-update-{}", p.id));
    }
    let installed = p.installed;
    let is_signed_in = p.signed_in == Some(true);
    let verb = if s.connecting.as_ref() == Some(&kind) {
        if s.logging_out { "Signing out…" } else if installed { "Signing in…" } else { "Installing…" }
    } else if is_signed_in {
        "Signed in"
    } else if installed {
        "Sign in"
    } else if crate::dependencies::package(&kind).is_some() {
        "Install"
    } else {
        "Setup guide"
    };
    let label = if prefix == "welcome" {
        format!("{verb}  ·  {}", kind.short_name())
    } else {
        verb.to_string()
    };
    Button::new(label)
        .variant(if is_signed_in { ButtonVariant::GhostMuted } else { ButtonVariant::Neutral })
        .disabled(is_signed_in || s.connecting.is_some() || s.discovering_providers || s.live_status.running)
        .on_press(move |s: &mut CompanionState| s.connect_provider(kind.clone(), installed, false))
        .build(k)
        .key(format!("{prefix}-{}", p.id))
}

fn voice_setup(s: &CompanionState, k: &Kit) -> El {
    let mut panel = col().w_full().gap(12.).items_center();
    let model = s.speech_model.label();
    if let Some(p) = s.installing {
        return panel.child(field_label(&format!("Installing {model}  ·  {p}%")))
            .child(row().w(280.).h(5.).radius(2.5).fill(bg_hover())
                .child(el().w(2.8 * p as f32).h(5.).radius(2.5).fill(text_primary())));
    }
    if s.voice_ui.ready && s.speech_installed {
        panel = panel.child(field_label(&format!("{} is ready on this computer.", s.voice_ui.backend_label)));
        // Give existing Dive 2 users on Moonshine a direct 1-click upgrade button to Cohere Transcribe 2 Nano!
        if s.speech_model == SpeechModel::Moonshine && SpeechModel::Cohere2Nano.installed_path().is_none() {
            let dll_ok = s.cfg_snapshot.voice.transcribe_dll_path.contains("voice-0.6")
                || s.voice_ui.backend_label.contains("0.6.");
            let runtime_ready = std::path::Path::new(&s.cfg_snapshot.voice.transcribe_dll_path).is_file()
                && std::path::Path::new(&s.cfg_snapshot.voice.vad_model_path).is_file()
                && dll_ok;
            let mb = crate::install::download_mb(SpeechModel::Cohere2Nano, runtime_ready);
            panel = panel
                .child(
                    Button::new(&format!("Install Cohere 2 Nano  ·  {mb} MB"))
                        .variant(ButtonVariant::Contrast)
                        .control_size(ControlSize::Regular)
                        .on_press(|s: &mut CompanionState| {
                            s.choose_speech_model(SpeechModel::Cohere2Nano);
                            s.install_voice();
                        })
                        .build(k)
                        .key("upgrade-cohere2"),
                )
                .child(field_label("Cohere supports 14 languages and runs locally."));
        }
        return panel;
    }
    if s.voice_ui.last_error.is_none() && (s.voice_ui.backend_label.starts_with("Initializing")
        || s.voice_ui.backend_label.starts_with("Loading")) {
        return panel.child(field_label("Checking speech files…"));
    }
    if let Some(error) = &s.setup_error {
        panel = panel.child(text(error.clone()).w_full().max_w(440.).wrap().color(warning_color()));
    }
    let runtime_ready = std::path::Path::new(&s.cfg_snapshot.voice.transcribe_dll_path).is_file()
        && std::path::Path::new(&s.cfg_snapshot.voice.vad_model_path).is_file();
    let label = if s.setup_error.is_some() {
        format!("Retry {model} download")
    } else {
        format!("Download  ·  {} MB", crate::install::download_mb(s.speech_model, runtime_ready))
    };
    panel.child(Button::new(&label)
        .variant(ButtonVariant::Contrast).control_size(ControlSize::Large)
        .on_press(|s: &mut CompanionState| s.install_voice()).build(k).key("install-voice"))
        .child(field_label(&format!(
            "{model} ({}) with voice detection and speech libraries",
            s.speech_model.quant_label()
        )))
        .child(field_label(SPEECH_DOWNLOAD_NOTE))
}

fn build_models_pane(s: &CompanionState, k: &Kit, stack: bool) -> El {
    let inset = if stack { 16. } else { 32. };
    let mut actions = row().gap(8.).items_center();
    if matches!(s.settings_page, 0 | 3) {
        actions = actions.child(Button::new(if s.discovering_providers { "Refreshing…" } else { "Refresh models" })
            .disabled(s.discovering_providers).variant(ButtonVariant::GhostMuted)
            .on_press(|s: &mut CompanionState| s.trigger_provider_discovery(true))
            .build(k).key("btn-discover"));
    }
    actions = actions.child(Button::new("Save").variant(ButtonVariant::Contrast)
        .control_size(ControlSize::Large)
        .on_press(|s: &mut CompanionState| {
            s.commit_config(true);
            if s.toast.is_none() {
                s.toast = Some("Saved settings".into());
            }
        })
        .build(k).key("btn-save"));
    let header = row().w_full().items_center().justify_between().flex_wrap().gap(8.)
        .child(text("Settings").font(inter_style(25., 590.).lh(32.)).color(text_primary()))
        .child(actions);

    let mut tabs = row().key("settings-section").w_full().flex_wrap().gap(if stack { 2. } else { 10. })
        .border_sides([0., 0., 1., 0.], border_subtle());
    for (idx, label) in ["Model", "Voice", "Controls", "Providers", "Updates"].into_iter().enumerate() {
        let active = s.settings_page == idx;
        tabs = tabs.child(row().key(format!("settings-page-{idx}")).role("button").label(label).focusable(true)
            .px(if stack { 7. } else { 10. }).h(39.).center()
            .hover(text_primary().alpha(0.045))
            .border_sides([0., 0., 2., 0.], if active { brand_accent() } else { Color::TRANSPARENT })
            .on_press(move |s: &mut CompanionState| s.settings_page = idx)
            .child(text(label).font(inter_style(if stack { 13. } else { 14. }, if active { 560. } else { 450. }))
                .color(if active { accent() } else { text_muted() })));
    }
    let mut overlays = Vec::new();
    let page = match s.settings_page {
            1 => col().w_full().gap(16.).child(voice_settings(s, k, stack, &mut overlays)).child(voice_setup(s,k))
                .child(Button::new("Review setup").variant(ButtonVariant::GhostMuted)
                    .on_press(|s: &mut CompanionState| {s.intro_seconds = 3.; s.setup_page = Some(0);})
                    .build(k).key("review-setup")),
            2 => control_settings(s, k, stack),
            3 => provider_settings(s, k, stack),
            4 => section_card("App updates", col().w_full().gap(16.)
                .child(row().w_full().items_center().gap(12.)
                    .child(crate::art::sidebar_mark(30.))
                    .child(text("Parachute").font(inter_style(16., 560.)).color(text_primary()))
                    .child(pill_badge(concat!("Version ", env!("CARGO_PKG_VERSION")), text_muted())))
                .child(field_label(UPDATES_NOTE))
                .child(row().child(Button::new("Open Parachute on GitHub").variant(ButtonVariant::Contrast)
                    .on_press(|s: &mut CompanionState| {
                        if s.deps.is_some() {
                            if let Err(err) = parachute_cursor::AppCatalog::open_url(PARACHUTE_HOME_URL) {
                                s.toast = Some(format!("Couldn’t open GitHub: {err}"));
                            }
                        }
                    })
                    .build(k).key("open-parachute-home")))),
            _ => model_settings(s, k, stack, &mut overlays),
        };
    let body = col().key(format!("settings-content-{}", s.settings_page)).w_full()
        .grow(1.).shrink().min_h(0.).scroll(ScrollSpec::default()).clip_rounded(0.).px(inset).py(20.)
        .items_center().child(page.w_full().max_w(960.));
    col().grow(1.).shrink().min_h(0.).w_full()
        .child(col().px(inset).pt(12.).gap(12.).w_full().child(header).child(tabs))
        .child(body)
        .children(s.toast.as_ref().map(|t| text(t.clone()).font(inter_style(13., 450.)).color(text_muted())
            .px(inset).py(10.).w_full().truncate().help(t.clone())))
        .children(overlays)
}

fn model_settings(s: &CompanionState, k: &Kit, stack: bool, overlays: &mut Vec<El>) -> El {
    let label_column = || if stack { col().w_full() } else { col().grow(1.).shrink().min_w(0.) };
    let active_provider = s.providers.iter().find(|p| p.kind == s.cfg_snapshot.provider);
    let provider_models: Vec<ModelInfo> = active_provider
        .map(|p| p.models.clone())
        .filter(|m| !m.is_empty())
        .unwrap_or_else(|| fallback_models(&s.cfg_snapshot.provider));
    let mut supported_efforts: Vec<ReasoningEffort> = if matches!(
        s.cfg_snapshot.provider,
        ProviderKind::AnthropicByok | ProviderKind::FreebuffByok
    ) {
        Vec::new()
    } else {
        let model_efforts = provider_models
            .iter()
            .find(|m| m.id == s.cfg_snapshot.model)
            .map(|m| {
                m.supported_efforts
                    .iter()
                    .filter_map(|e| ReasoningEffort::from_str_loose(e))
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        if !model_efforts.is_empty() {
            model_efforts
        } else if s.cfg_snapshot.provider.is_byok() {
            active_provider
                .map(|p| {
                    p.effort_levels
                        .iter()
                        .filter_map(|e| ReasoningEffort::from_str_loose(e))
                        .collect()
                })
                .unwrap_or_else(|| {
                    vec![
                        ReasoningEffort::None,
                        ReasoningEffort::Low,
                        ReasoningEffort::Medium,
                        ReasoningEffort::High,
                        ReasoningEffort::XHigh,
                    ]
                })
        } else if provider_models.iter().any(|m| m.id == s.cfg_snapshot.model) {
            Vec::new()
        } else {
            active_provider
                .map(|p| {
                    p.effort_levels
                        .iter()
                        .filter_map(|e| ReasoningEffort::from_str_loose(e))
                        .collect()
                })
                .unwrap_or_else(|| {
                    vec![
                        ReasoningEffort::None,
                        ReasoningEffort::Low,
                        ReasoningEffort::Medium,
                        ReasoningEffort::High,
                        ReasoningEffort::XHigh,
                    ]
                })
        }
    };
    if !supported_efforts.is_empty() && !supported_efforts.contains(&ReasoningEffort::None) {
        supported_efforts.insert(0, ReasoningEffort::None);
    }
    let effort_labels: Vec<&'static str> = supported_efforts.iter().map(|e| e.label()).collect();
    let effort_idx = supported_efforts
        .iter()
        .position(|e| *e == s.cfg_snapshot.reasoning_effort)
        .unwrap_or(0);

    let providers = Select::options("provider-picker", ProviderKind::all().iter()
        .map(|p| SelectOption::new(p.id(), p.short_name())))
        .label("Provider").current(Some(s.cfg_snapshot.provider.id()))
        .appearance(SelectAppearance::Field).fill().match_trigger_width().control_size(ControlSize::Large)
        .open_state(&s.provider_picker, |s: &mut CompanionState| &mut s.provider_picker)
        .on_choose(|s: &mut CompanionState, value, _| {
            if let Some(kind) = ProviderKind::all().iter().find(|p| p.id() == value) {
                s.choose_account(kind.clone(), s.cfg_snapshot.account_id(kind));
            }
        })
        .build(k, overlays);

    let models = Select::options("model-picker", provider_models.iter()
        .map(|m| SelectOption::new(m.id.clone(), m.name.clone())))
        .label("Model").placeholder("Custom model").current(Some(&s.cfg_snapshot.model))
        .appearance(SelectAppearance::Field).fill().match_trigger_width().control_size(ControlSize::Large)
        .open_state(&s.model_picker, |s: &mut CompanionState| &mut s.model_picker)
        .on_choose(move |s: &mut CompanionState, value, _| {
            let Some(model) = provider_models.iter().find(|m| m.id == value) else { return };
            s.cfg_snapshot.model = model.id.clone();
            s.model_edit = TextEdit::new(&model.id);
            let effort = s.cfg_snapshot.reasoning_effort;
            if effort != ReasoningEffort::None
                && !model.supported_efforts.iter().any(|e| e.eq_ignore_ascii_case(effort.as_str()))
            {
                if let Some(first) = model.supported_efforts.iter().find_map(|e| ReasoningEffort::from_str_loose(e)) {
                    s.cfg_snapshot.reasoning_effort = first;
                }
            }
            s.commit_config(true);
            s.prewarm_selected_provider();
        }).build(k, overlays);

    let reflex_status = parachute_providers::discover_local_reflex();
    let onejev_status = parachute_providers::discover_onejev();
    let speed = ultra_fast_card(s, k, stack, &reflex_status, &onejev_status);

    let (execution, local_models) = {
        let mut options = col().w_full().gap(12.0);
        if s.cfg_snapshot.provider == ProviderKind::Codex {
            options = options.child(toggle_row(
                "Codex Fast mode",
                "Request priority processing for supported models. This uses more credits. Turn off to follow your terminal settings.",
                s.cfg_snapshot.codex_fast,
                "sw-codex-fast",
                |s: &mut CompanionState| {
                    s.cfg_snapshot.codex_fast = !s.cfg_snapshot.codex_fast;
                    s.commit_config(true);
                },
                k,
            ));
        }
        if s.cfg_snapshot.provider.supports_cli_isolation() {
            options = options.child(toggle_row(
                "Skip personal extensions",
                "Skip skills, connected tools and hooks in Codex or use Claude Code safe mode. Terminal settings stay unchanged.",
                s.cfg_snapshot.cli_isolation,
                "sw-cli-isolation",
                |s: &mut CompanionState| {
                    s.cfg_snapshot.cli_isolation = !s.cfg_snapshot.cli_isolation;
                    s.commit_config(true);
                    s.reset_session();
                },
                k,
            ));
        }
        let reflex_row = if let Some(p) = s.reflex_installing {
            row()
                .w_full()
                .items_center()
                .justify_between()
                .gap(12.0)
                .child(
                    text(format!("Installing Dive Reflex 0.6B · {p}%"))
                        .font(inter_style(13., 500.0).lh(18.))
                        .color(text_primary()),
                )
                .child(
                    row()
                        .w(140.0)
                        .h(5.0)
                        .radius(2.5)
                        .fill(bg_hover())
                        .child(el().w(1.4 * p as f32).h(5.0).radius(2.5).fill(text_primary())),
                )
        } else if reflex_status.model_path.is_none() {
            let sub = s.reflex_error.clone().unwrap_or_else(|| {
                format!(
                    "Guarded offline CPU reflex for instant routine desktop commands. Download size is {} MB.",
                    crate::install::reflex_download_mb()
                )
            });
            row()
                .w_full()
                .items_center()
                .justify_between()
                .gap(12.0)
                .child(
                    col()
                        .grow(1.0)
                        .shrink()
                        .min_w(0.0)
                        .gap(2.0)
                        .child(
                            text("Dive Reflex 0.6B")
                                .font(inter_style(13., 500.0).lh(18.))
                                .color(text_primary()),
                        )
                        .child(
                            text(sub)
                                .font(inter_style(13., 400.0).lh(18.))
                                .color(text_muted())
                                .wrap(),
                        ),
                )
                .child(
                    Button::new("Install Reflex")
                        .variant(ButtonVariant::Contrast)
                        .control_size(ControlSize::Small)
                        .on_press(|s: &mut CompanionState| s.install_reflex())
                        .build(k)
                        .key("btn-install-reflex"),
                )
        } else {
            let summary = reflex_status.summary();
            toggle_row(
                "Dive Reflex 0.6B",
                &summary,
                s.cfg_snapshot.local_reflex_enabled,
                "sw-local-reflex",
                |s: &mut CompanionState| {
                    s.cfg_snapshot.local_reflex_enabled = !s.cfg_snapshot.local_reflex_enabled;
                    s.commit_config(true);
                },
                k,
            )
        };
        let onejev_row = if let Some(p) = s.onejev_installing {
            row()
                .w_full()
                .items_center()
                .justify_between()
                .gap(12.0)
                .child(
                    text(format!("Installing OneJev-0.8B (Vision + Text) · {p}%"))
                        .font(inter_style(13., 500.0).lh(18.))
                        .color(text_primary()),
                )
                .child(
                    row()
                        .w(140.0)
                        .h(5.0)
                        .radius(2.5)
                        .fill(bg_hover())
                        .child(el().w(1.4 * p as f32).h(5.0).radius(2.5).fill(text_primary())),
                )
        } else if !onejev_status.is_installed() {
            let sub = s.onejev_error.clone().unwrap_or_else(|| {
                format!(
                    "Filter side conversations and verify screenshots locally. Download size is {} MB.",
                    crate::install::onejev_download_mb()
                )
            });
            row()
                .w_full()
                .items_center()
                .justify_between()
                .gap(12.0)
                .child(
                    col()
                        .grow(1.0)
                        .shrink()
                        .min_w(0.0)
                        .gap(2.0)
                        .child(
                            text("OneJev 0.8B")
                                .font(inter_style(13., 500.0).lh(18.))
                                .color(text_primary()),
                        )
                        .child(
                            text(sub)
                                .font(inter_style(13., 400.0).lh(18.))
                                .color(text_muted())
                                .wrap(),
                        ),
                )
                .child(
                    Button::new("Install OneJev")
                        .variant(ButtonVariant::Contrast)
                        .control_size(ControlSize::Small)
                        .on_press(|s: &mut CompanionState| s.install_onejev())
                        .build(k)
                        .key("btn-install-onejev"),
                )
        } else {
            let summary = onejev_status.summary();
            toggle_row(
                "OneJev 0.8B",
                &summary,
                s.cfg_snapshot.onejev_enabled,
                "sw-onejev-enabled",
                |s: &mut CompanionState| {
                    s.cfg_snapshot.onejev_enabled = !s.cfg_snapshot.onejev_enabled;
                    s.commit_config(true);
                },
                k,
            )
        };
        let local_models = if onejev_status.is_unified_vision && onejev_status.is_installed() {
            let summary = onejev_status.summary();
            let enabled = s.cfg_snapshot.local_reflex_enabled || s.cfg_snapshot.onejev_enabled;
            col().w_full().gap(12.).child(toggle_row(
                "Dive Vision 0.8B (Unified)",
                &summary,
                enabled,
                "sw-dive-vision",
                |s: &mut CompanionState| {
                    let next = !(s.cfg_snapshot.local_reflex_enabled || s.cfg_snapshot.onejev_enabled);
                    s.cfg_snapshot.local_reflex_enabled = next;
                    s.cfg_snapshot.onejev_enabled = next;
                    s.commit_config(true);
                },
                k,
            ))
        } else if reflex_status.model_path.is_none() && !onejev_status.is_installed() {
            let vision_row = if let Some(p) = s.ultra_fast_installing {
                row()
                    .w_full()
                    .items_center()
                    .justify_between()
                    .gap(12.0)
                    .child(
                        text(format!("Installing Dive Vision 0.8B · {p}%"))
                            .font(inter_style(13., 500.0).lh(18.))
                            .color(text_primary()),
                    )
                    .child(
                        row()
                            .w(140.0)
                            .h(5.0)
                            .radius(2.5)
                            .fill(bg_hover())
                            .child(el().w(1.4 * p as f32).h(5.0).radius(2.5).fill(text_primary())),
                    )
            } else {
                let sub = s.ultra_fast_error.clone().unwrap_or_else(|| {
                    format!(
                        "Unified offline desktop reflex, voice filter, and visual verifier. Download size is {} MB.",
                        crate::install::vision_download_mb()
                    )
                });
                row()
                    .w_full()
                    .items_center()
                    .justify_between()
                    .gap(12.0)
                    .child(
                        col()
                            .grow(1.0)
                            .shrink()
                            .min_w(0.0)
                            .gap(2.0)
                            .child(
                                text("Dive Vision 0.8B (Unified)")
                                    .font(inter_style(13., 500.0).lh(18.))
                                    .color(text_primary()),
                            )
                            .child(
                                text(sub)
                                    .font(inter_style(13., 400.0).lh(18.))
                                    .color(text_muted())
                                    .wrap(),
                            ),
                    )
                    .child(
                        Button::new("Install Dive Vision")
                            .variant(ButtonVariant::Contrast)
                            .control_size(ControlSize::Small)
                            .on_press(|s: &mut CompanionState| s.install_ultra_fast_packs(true))
                            .build(k)
                            .key("btn-install-dive-vision"),
                    )
            };
            col().w_full().gap(12.).child(vision_row)
        } else {
            col().w_full().gap(12.)
                .child(reflex_row)
                .child(onejev_row)
        };
        options = options.child(toggle_row(
                "Real-time mode",
                "Skip cursor glide and start actions as the model replies.",
                s.cfg_snapshot.realtime_mode,
                "sw-realtime-mode",
                |s: &mut CompanionState| {
                    s.cfg_snapshot.realtime_mode = !s.cfg_snapshot.realtime_mode;
                    s.commit_config(true);
                },
                k,
            ))
            .child(toggle_row(
                "Early navigation",
                "Allow the model to open links or switch tabs before it finishes its reply.",
                s.cfg_snapshot.speculative_thought_nav,
                "sw-spec-thought-nav",
                |s: &mut CompanionState| {
                    s.cfg_snapshot.speculative_thought_nav = !s.cfg_snapshot.speculative_thought_nav;
                    s.commit_config(true);
                },
                k,
            ));
        (options, local_models)
    };

    let active_card = section_card(
        "Connection",
        col()
            .w_full()
            .gap(12.0)
            .child((if stack { col() } else { row() }).w_full().gap(14.)
                .child(label_column().gap(6.).child(field_label("Provider")).child(providers))
                .child(label_column().gap(6.).child(field_label("Model")).child(models)))
            .children(s.cfg_snapshot.accounts.iter().any(|a| a.kind == s.cfg_snapshot.provider)
                .then(|| accounts::picker(s, k, &s.cfg_snapshot.provider, "model")))
            .child(
                (if stack { col().w_full().gap(8.) } else { row().w_full().gap(12.).items_center() })
                    .child(
                        label_column()
                            .gap(4.0)
                            .child(field_label("Model identifier"))
                            .child(
                                TextInput::new(&s.model_edit)
                                    .width(None)
                                    .on_edit(|s: &mut CompanionState| &mut s.model_edit)
                                    .on_blur(|s: &mut CompanionState, _| {
                                        s.commit_config(true);
                                        s.prewarm_selected_provider();
                                    })
                                    .label("Model ID")
                                    .build(k),
                            ),
                    )
                    .child(if !effort_labels.is_empty() {
                        let choices = supported_efforts.clone();
                        col()
                            .gap(4.0)
                            .child(field_label("Reasoning effort"))
                            .child(if stack {
                                let mut buttons = row().key("seg-effort").w_full().gap(5.).flex_wrap();
                                for (idx, &effort) in choices.iter().enumerate() {
                                    buttons = buttons.child(Button::new(effort.label())
                                        .variant(if idx == effort_idx { ButtonVariant::Contrast } else { ButtonVariant::Neutral })
                                        .on_press(move |s: &mut CompanionState| s.select_effort(effort))
                                        .build(k).key(format!("effort-{idx}")));
                                }
                                buttons
                            } else {
                                SegmentedControl::new(&effort_labels, Some(effort_idx))
                                    .key("seg-effort").fit()
                                    .on_pick(move |s: &mut CompanionState, idx: usize, _| {
                                        if let Some(&effort) = choices.get(idx) { s.select_effort(effort); }
                                    }).build(k)
                            })
                    } else {
                        el()
                    }),
            )
            .child(if s.cfg_snapshot.provider.is_byok() {
                build_byok_config_section(s, k, stack)
            } else if let Some(p) = active_provider {
                let update = p.needs_update().map(|old| old.message(p.kind.short_name()));
                let note = s.connection_note.as_deref().or(update.as_deref()).unwrap_or_else(|| {
                    if p.signed_in == Some(true) { p.account_email.as_deref().unwrap_or("Signed in on this computer") }
                    else if p.signed_in == Some(false) { "Sign in to connect your account." }
                    else if p.installed { "Manage access in the provider window." }
                    else if crate::dependencies::package(&p.kind).is_some() { crate::dependencies::INSTALL_NOTE }
                    else { "Follow the setup guide, then refresh models." }
                });
                let info = row().items_center().gap(8.)
                    .children((p.signed_in == Some(true)).then(|| el().size(6., 6.).radius(3.).fill(success_color())))
                    .child(field_label(note).grow(1.).shrink().min_w(0.));
                let actions = accounts::controls(s, p, k, "selected");
                if stack {
                    col().w_full().gap(10.).child(info.w_full()).child(actions)
                } else {
                    row().w_full().items_center().gap(16.).child(info.grow(1.).shrink().min_w(0.)).child(actions)
                }
            } else {el()}),
    );
    col().gap(16.)
        .child(speed)
        .child(active_card)
        // Parachute: models OpenCode's settings list on this computer. Drawn only when there are any.
        .child(if s.local_models.is_empty() { el() } else { local::panel(s, k) })
        .child(section_card("Execution", execution))
        .child(section_card("Local models", local_models))
}

fn ultra_fast_card(
    s: &CompanionState,
    k: &Kit,
    stack: bool,
    reflex_status: &parachute_providers::LocalReflexStatus,
    onejev_status: &parachute_providers::OneJevStatus,
) -> El {
    let active = s.cfg_snapshot.ultra_fast_mode;
    let runtime_ready = reflex_status.server_exe.is_some() && onejev_status.server_exe.is_some();
    let all_ready = reflex_status.is_ready() && onejev_status.has_vision();

    let description = if s.cfg_snapshot.provider == ProviderKind::Codex {
        "Reduces reasoning and skips cursor glide. Codex Fast can use more credits."
    } else {
        "Reduces reasoning, skips cursor glide and starts navigation early."
    };
    let heading = col().grow(1.).shrink().min_w(0.).gap(5.)
        .child(text("Ultra-fast mode").font(inter_style(16., 570.).lh(22.)).color(text_primary()))
        .child(text(description).w_full().wrap().font(inter_style(13., 430.).lh(18.)).color(text_muted()));
    let mut card = col().key("ultra-fast-settings").w_full().gap(14.)
        .px(19.).py(18.).radius(14.).fill(bg_surface()).border(1., border_subtle())
        .child(row().w_full().gap(18.).items_center()
            .child(heading)
            .child(ultra_fast_switch(s, k, "sw-ultra-fast")));

    if let Some(p) = s.ultra_fast_installing {
        let progress = p.min(100);
        card = card.child(col().w_full().gap(8.)
            .child(row().w_full().items_center().justify_between()
                .child(field_label("Downloading local models"))
                .child(field_label(&format!("{progress}%"))))
            .child(row().w_full().h(4.).radius(2.).fill(bg_hover())
                .child(el().w_frac(f32::from(progress) / 100.).h_full().radius(2.).fill(accent()))));
    } else if active && !all_ready {
        let missing_mb = crate::install::ultra_fast_missing_mb();
        let needs_pack = missing_mb > 0;
        let mut info = col().gap(4.).min_w(0.);
        if let Some(error) = &s.ultra_fast_error {
            info = info.child(field_label(error).color(warning_color()).w_full());
        } else if needs_pack && !runtime_ready {
            info = info.child(field_label("Install Dive Vision 0.8B and llama.cpp for local processing.").w_full());
        } else if needs_pack {
            info = info.child(field_label("Download Dive Vision 0.8B for local processing.").w_full());
        } else if !runtime_ready {
            info = info.child(field_label("Install llama.cpp runtime to run local models.").w_full());
        }
        let mut setup = if stack {
            col().child(info.w_full())
        } else {
            row().items_center().child(info.grow(1.).shrink())
        };
        if needs_pack || !runtime_ready {
            let label = if s.ultra_fast_error.is_some() {
                if needs_pack { format!("Retry · {missing_mb} MB") } else { "Retry install".into() }
            } else if needs_pack && !runtime_ready {
                format!("Install · {missing_mb} MB")
            } else if needs_pack {
                format!("Download · {missing_mb} MB")
            } else {
                "Install runtime".into()
            };
            setup = setup.child(Button::new(&label)
                .variant(ButtonVariant::Neutral)
                .disabled(s.reflex_installing.is_some() || s.onejev_installing.is_some())
                .on_press(|s: &mut CompanionState| s.install_ultra_fast_packs(false))
                .build(k).key("btn-install-ultra-fast"));
        }
        card = card.child(setup.key("ultra-fast-setup").w_full().pt(13.).gap(12.)
            .border_sides([1., 0., 0., 0.], border_subtle()));
    }
    card
}

fn provider_settings(s: &CompanionState, k: &Kit, stack: bool) -> El {
    let mut roster = col().w_full();
    // Parachute: only the sign-in tools installed on this computer are listed, with the built-in
    // connections (Stefano, December 31, 2026).
    for p in s.providers.iter().filter(|p| p.kind.is_byok() || p.installed) {
        let (status, color) = if p.kind.is_byok() {
            ("Built in", text_muted())
        } else if p.needs_update().is_some() {
            ("Outdated", warning_color())
        } else if p.signed_in == Some(true) {
            ("Signed in", success_color())
        } else {
            ("Installed", text_muted())
        };
        let name = s.cfg_snapshot.account(&p.kind)
            .map(|a| format!("{} · {}", p.short_label, a.name)).unwrap_or_else(|| p.label.clone());
        let detail = format!("{}  ·  {} model{}", p.protocol, p.models.len(), if p.models.len() == 1 { "" } else { "s" });
        let summary = col().gap(4.)
            .child(text(name.clone()).truncate().help(name).font(inter_style(14., 520.)).color(text_primary()))
            .child(text(detail).truncate().font(inter_style(13., 420.)).color(text_dim()));
        let summary = if stack { summary.w_full() } else { summary.grow(1.).shrink().min_w(0.) };
        let actions = row().items_center().gap(12.).flex_wrap()
            .child(pill_badge(status, color)).child(accounts::controls(s, p, k, "roster"));
        let line = if stack { col().child(summary).child(actions.w_full()) }
            else { row().items_center().child(summary).child(actions) };
        roster = roster.child(line.key(format!("roster-{}", p.id))
            .w_full().py(13.).gap(10.).border_sides([1., 0., 0., 0.], border_subtle()));
    }
    let roster_card = col().w_full().gap(14.).child(accounts::panel(s, k));
    #[cfg(target_os = "linux")]
    let roster_card = roster_card.child(jev::panel(s, k, stack));
    let roster_card = roster_card
        .child(section_card("Provider availability", col().w_full().gap(10.)
            .child(field_label(s.connection_note.as_deref().unwrap_or("Each provider uses its selected account.")))
            .child(roster)));
    roster_card
}

fn voice_settings(s: &CompanionState, k: &Kit, stack: bool, overlays: &mut Vec<El>) -> El {
    let line = || if stack { col().w_full().gap(8.) } else { row().w_full().items_center().justify_between().gap(12.) };
    let label_column = || if stack { col().w_full() } else { col().grow(1.).shrink().min_w(0.) };
    let devices = std::iter::once(SelectOption::new("", "System default"))
        .chain(s.input_devices.iter().map(|name| SelectOption::new(name, name)));
    let current = s.cfg_snapshot.voice.input_device.as_deref().unwrap_or_default().trim();
    let microphone = Select::options("microphone-picker", devices)
        .current(Some(current)).placeholder("Device unavailable").label("Input device")
        .appearance(SelectAppearance::Field).fill().match_trigger_width().control_size(ControlSize::Large)
        .open_state(&s.microphone_picker, |s: &mut CompanionState| &mut s.microphone_picker)
        .on_choose(|s: &mut CompanionState, name, _| {
            s.select_microphone((!name.is_empty()).then(|| name.to_owned()));
        }).build(k, overlays);
    let meter_width = if stack { 60. } else { 136. };
    let listening = s.voice_ui.listening;
    let level = if listening { (s.voice_ui.rms_level * 1800.).clamp(0., meter_width) } else { 0. };
    let name = if s.voice_ui.mic_name.is_empty() { "Waiting for microphone…" } else { &s.voice_ui.mic_name };
    let input = section_card("Microphone", col().w_full().gap(14.)
        .child(row().w_full().gap(12.).items_center()
            .child(col().grow(1.).shrink().min_w(0.).child(microphone))
            .child(Button::new("Refresh").variant(ButtonVariant::GhostMuted)
                .on_press(|s: &mut CompanionState| s.refresh_microphones())
                .build(k).key("btn-refresh-mics")))
        .child(row().w_full().gap(10.).items_center()
            .child(pill_badge(if listening { "Listening" } else { "Muted" },
                if listening { success_color() } else { text_muted() }))
            .child(text(name.to_owned()).grow(1.).min_w(0.).shrink().truncate()
                .font(inter_style(13., 440.)).color(text_muted()))
            .child(row().w(meter_width).h(5.).radius(3.).fill(bg_hover())
                .child(el().w(level).h_full().radius(3.).fill(success_color()))))
            .children(cfg!(target_os = "macos").then(|| {
                row()
                    .w_full()
                    .items_center()
                    .justify_between()
                    .gap(10.0)
                    .child(
                        text("Sound from this Mac is left out. To leave out other people and noise, start listening and choose Voice Isolation.")
                            .font(inter_style(13., 400.0).lh(18.))
                            .color(text_muted()),
                    )
                    .child(
                        Button::new("Voice Isolation")
                            .variant(ButtonVariant::GhostMuted)
                            .control_size(ControlSize::Small)
                            .on_press(|_: &mut CompanionState| {
                                #[cfg(target_os = "macos")]
                                parachute_voice::show_microphone_modes();
                            })
                            .build(k)
                            .key("btn-mic-modes"),
                    )
            }))
    );
    let legacy_speech = Select::options(
        "legacy-speech-picker",
        SpeechModel::LEGACY
            .iter()
            .map(|m| SelectOption::new(m.file_name(), format!("{} · Retired", m.display_name()))),
    )
    .label("Legacy models")
    .placeholder("Legacy models (Moonshine Medium · Retired)")
    .current(s.speech_model.is_legacy().then(|| s.speech_model.file_name()))
    .appearance(SelectAppearance::Field)
    .fill()
    .match_trigger_width()
    .control_size(ControlSize::Regular)
    .open_state(&s.legacy_speech_picker, |s: &mut CompanionState| {
        &mut s.legacy_speech_picker
    })
    .on_choose(|s: &mut CompanionState, file, _| {
        let picked = SpeechModel::from_path(file);
        s.choose_speech_model(picked);
    })
    .build(k, overlays);
    let voice_card = section_card("Speech recognition", col().w_full().gap(12.)
            .child(field_label("Cohere Transcribe 2 Nano is the main model. Speech is transcribed locally on this computer."))
            .child(speech_options(s, k, "seg-speech-model", stack))
            .child(legacy_speech)
            .children((s.speech_model == SpeechModel::ParakeetUltra).then(|| {
                toggle_row(
                    "Romanian speech (Română)",
                    "Write what you say with Romanian letters. Turn off for languages other than Romanian and English.",
                    s.cfg_snapshot.voice.romanian_speech,
                    "sw-romanian-speech",
                    |s: &mut CompanionState| {
                        s.cfg_snapshot.voice.romanian_speech = !s.cfg_snapshot.voice.romanian_speech;
                        s.commit_config(true);
                        if let Some(ref deps) = s.deps {
                            deps.voice.reload(s.cfg_snapshot.voice.clone());
                        }
                    },
                    k,
                )
            }))
            .children((s.speech_model == SpeechModel::Cohere2Nano).then(|| {
                toggle_row(
                    "Vietnamese speech (Tiếng Việt)",
                    "Use Vietnamese for speech recognition. Turn off to detect the language automatically.",
                    s.cfg_snapshot.voice.cohere_vietnamese,
                    "sw-cohere-vietnamese",
                    |s: &mut CompanionState| {
                        s.cfg_snapshot.voice.cohere_vietnamese = !s.cfg_snapshot.voice.cohere_vietnamese;
                        s.commit_config(true);
                        if let Some(ref deps) = s.deps {
                            deps.voice.reload(s.cfg_snapshot.voice.clone());
                        }
                    },
                    k,
                )
            }))
            .child(toggle_row(
                "Listen on startup",
                "The shortcut toggles listening. Stop cancels the task.",
                s.cfg_snapshot.voice.always_listening,
                "sw-always-listen",
                |s: &mut CompanionState| {
                    s.cfg_snapshot.voice.always_listening = !s.cfg_snapshot.voice.always_listening;
                    if s.cfg_snapshot.voice.always_listening {
                        if let Some(ref deps) = s.deps {
                            deps.voice.start_listening();
                        }
                    } else if let Some(ref deps) = s.deps {
                        deps.voice.stop_listening();
                    }
                    if let Some(ref deps) = s.deps {
                        s.voice_ui = deps.companion_voice();
                    }
                    s.commit_config(true);
                },
                k,
            ))
            .child(
                line()
                    .child(
                        label_column()
                            .gap(2.0)
                            .child(
                                text("Unload speech model when idle")
                                    .font(inter_style(13.0, 500.0).lh(18.))
                                    .color(text_primary()),
                            )
                            .child(
                                text("Free memory after a pause. The shortcut reloads the model.")
                                    .font(inter_style(13., 400.0).lh(18.))
                                    .color(text_dim())
                                    .wrap(),
                            ),
                    )
                    .child({
                        const IDLE_SECS: [u64; 5] = [0, 60, 300, 900, 1800];
                        let idle_idx = IDLE_SECS
                            .iter()
                            .position(|&v| v == s.cfg_snapshot.voice.idle_unload_secs)
                            .unwrap_or(2);
                        SegmentedControl::new(&["Never", "1m", "5m", "15m", "30m"], Some(idle_idx))
                            .key("seg-voice-idle-unload")
                            .fit()
                            .on_pick(|s: &mut CompanionState, idx: usize, _| {
                                s.cfg_snapshot.voice.idle_unload_secs = IDLE_SECS[idx];
                                s.commit_config(true);
                                if let Some(ref deps) = s.deps {
                                    deps.voice.reload(s.cfg_snapshot.voice.clone());
                                }
                            })
                            .build(k)
                    }),
            ),
    );

    #[cfg(target_os = "linux")]
    let voice_card = voice_card.child(toggle_row(
        "Filter side conversations with Jev",
        &format!(
            "When the intended listener is unclear, Parachute sends the final transcript to TypeSafe. Usage charges may apply. {}",
            if s.deps.is_some() && parachute_providers::jev::is_configured() {
                "Manage the key under Providers."
            } else {
                "Unavailable until you add a key under Providers or set TYPESAFE_API_KEY."
            }
        ),
        s.cfg_snapshot.jev_voice_filter,
        "sw-jev-voice-filter",
        |s: &mut CompanionState| {
            s.cfg_snapshot.jev_voice_filter = !s.cfg_snapshot.jev_voice_filter;
            s.commit_config(true);
        },
        k,
    ));
    col().w_full().gap(16.).child(input).child(voice_card)
}

fn control_settings(s: &CompanionState, k: &Kit, stack: bool) -> El {
    let line = || if stack { col().w_full().gap(8.) } else { row().w_full().items_center().justify_between().gap(12.) };
    let label_column = || if stack { col().w_full() } else { col().grow(1.).shrink().min_w(0.) };
    let notch_mode_idx = match s.cfg_snapshot.notch_mode {
        NotchMode::Compact => 0,
        NotchMode::Detailed => 1,
    };
    let appearance = section_card(
        "Window and startup",
        col()
            .w_full()
            .gap(10.0)
            .child(
                line()
                    .child(
                        label_column()
                            .gap(2.0)
                            .child(
                                text("Notch style")
                                    .font(inter_style(13.0, 500.0).lh(18.))
                                    .color(text_primary()),
                            )
                            .child(
                                text("Choose how much detail to show. Click the notch to switch views.")
                                    .font(inter_style(13., 400.0).lh(18.))
                                    .color(text_dim())
                                    .wrap(),
                            ),
                    )
                    .child(
                        SegmentedControl::new(&["Compact", "Detailed"], Some(notch_mode_idx))
                            .key("seg-notch-mode")
                            .fit()
                            .on_pick(|s: &mut CompanionState, idx: usize, _| {
                                s.cfg_snapshot.notch_mode = if idx == 0 {
                                    NotchMode::Compact
                                } else {
                                    NotchMode::Detailed
                                };
                                s.commit_config(true);
                                crate::notch::wake();
                            })
                            .build(k),
                    ),
            )
            .child(toggle_row(
                "Floating notch",
                "Show a rounded panel with a gap at the top of the screen.",
                s.cfg_snapshot.floating_notch,
                "sw-floating-notch",
                |s: &mut CompanionState| {
                    s.cfg_snapshot.floating_notch = !s.cfg_snapshot.floating_notch;
                    s.commit_config(true);
                    crate::notch::wake();
                },
                k,
            ))
            .child(toggle_row(
                "Hide notch",
                &format!("Keep the top notch off screen. Shortcuts, the {TRAY} icon and Esc to stop still work."),
                s.cfg_snapshot.hide_notch,
                "sw-hide-notch",
                |s: &mut CompanionState| {
                    s.cfg_snapshot.hide_notch = !s.cfg_snapshot.hide_notch;
                    s.commit_config(true);
                },
                k,
            ))
            .children(cfg!(unix).then(|| toggle_row(
                "Answers on screen",
                "Write replies on a blank part of the screen instead of in the notch, and skip confirmations of things you can see. Esc hides a reply.",
                s.cfg_snapshot.answers_on_screen,
                "sw-answers-on-screen",
                |s: &mut CompanionState| {
                    s.cfg_snapshot.answers_on_screen = !s.cfg_snapshot.answers_on_screen;
                    s.commit_config(true);
                    crate::notch::wake();
                },
                k,
            )))
            .child(toggle_row(
                &format!("Close to {TRAY}"),
                &format!("Closing the window hides it to the {TRAY} while keeping the Dynamic Notch and shortcuts active."),
                s.cfg_snapshot.close_to_tray,
                "sw-close-tray",
                |s: &mut CompanionState| {
                    s.cfg_snapshot.close_to_tray = !s.cfg_snapshot.close_to_tray;
                    s.commit_config(true);
                },
                k,
            ))
            .child(if cfg!(target_os = "macos") { el() } else { toggle_row(
                startup_words().0,
                startup_words().1,
                s.cfg_snapshot.launch_at_startup,
                "sw-launch-startup",
                |s: &mut CompanionState| {
                    let next = !s.cfg_snapshot.launch_at_startup;
                    match crate::startup::set_launch_at_startup(next) {
                        Ok(()) => {
                            s.cfg_snapshot.launch_at_startup = next;
                            s.commit_config(true);
                            s.toast = Some(if next {
                                startup_words().2.into()
                            } else {
                                startup_words().3.into()
                            });
                        }
                        Err(e) => {
                            s.toast = Some(format!("Startup setting failed: {e:#}"));
                        }
                    }
                },
                k,
            ) }),
    );
    let tasks = section_card("Task execution", col().w_full().gap(10.)
            .child(toggle_row("Live typing", "Start after three words while typing", s.live_word_steer,
                "sw-3word", |s| s.live_word_steer = !s.live_word_steer, k))
            .child(toggle_row(
                "Show agent cursor",
                "Show the current action beside the agent pointer.",
                s.cfg_snapshot.animate_cursor,
                "sw-cursor",
                |s: &mut CompanionState| {
                    s.cfg_snapshot.animate_cursor = !s.cfg_snapshot.animate_cursor;
                    s.commit_config(true);
                },
                k,
            ))
            .child(toggle_row(
                "Follow screen changes",
                "Watch for changes during a task.",
                s.cfg_snapshot.dom_event_steering,
                "sw-dom",
                |s: &mut CompanionState| {
                    s.cfg_snapshot.dom_event_steering = !s.cfg_snapshot.dom_event_steering;
                    s.commit_config(true);
                },
                k,
            ))
            .child(toggle_row(
                "Mouse override",
                "Cancel when you move the mouse quickly during a glide.",
                s.cfg_snapshot.human_override_enabled,
                "sw-override",
                |s: &mut CompanionState| {
                    s.cfg_snapshot.human_override_enabled = !s.cfg_snapshot.human_override_enabled;
                    s.commit_config(true);
                },
                k,
            ))
            .child(toggle_row(
                "Stream actions incrementally",
                "Dispatch validated actions as tokens arrive instead of waiting for full replies.",
                s.cfg_snapshot.streaming_execution,
                "sw-stream-exec",
                |s: &mut CompanionState| {
                    s.cfg_snapshot.streaming_execution = !s.cfg_snapshot.streaming_execution;
                    s.commit_config(true);
                },
                k,
            ))
            .child(toggle_row(
                "Pointer-independent mode",
                if cfg!(target_os = "linux") { "Use accessible controls or independent touch taps on Hyprland. Block gestures that need your mouse." } else { if cfg!(windows) { "Never move the real Windows cursor; explain if a gesture needs foreground pointer." } else { "Never move your pointer. Parachute says so when a gesture needs it." } },
                s.cfg_snapshot.pointer_independent_mode,
                "sw-ptr-indep",
                |s: &mut CompanionState| {
                    s.cfg_snapshot.pointer_independent_mode = !s.cfg_snapshot.pointer_independent_mode;
                    s.commit_config(true);
                },
                k,
            ))
            .child(toggle_row(
                "Number controls in screenshots",
                "Label up to 48 targets to help the model click the right control.",
                s.cfg_snapshot.set_of_mark_enabled,
                "sw-som",
                |s: &mut CompanionState| {
                    s.cfg_snapshot.set_of_mark_enabled = !s.cfg_snapshot.set_of_mark_enabled;
                    s.commit_config(true);
                },
                k,
            )),
    );
    let safety = section_card("Permissions and network", col().w_full().gap(10.)
            .child(toggle_row(
                "Track network health",
                "Tell a weak connection from a slow AI. Contacts Cloudflare, Google and GitHub every 30 seconds.",
                s.cfg_snapshot.network_health_monitoring,
                "sw-net-health",
                |s: &mut CompanionState| {
                    s.cfg_snapshot.network_health_monitoring = !s.cfg_snapshot.network_health_monitoring;
                    s.commit_config(true);
                },
                k,
            ))
            .child(
                row()
                    .w_full()
                    .items_center()
                    .justify_between()
                    .gap(12.0)
                    .child(
                        text(
                            s.network_summary
                                .clone()
                                .or_else(|| s.live_status.network_badge.clone())
                                .unwrap_or_else(|| "Internet health · ready to check".into()),
                        )
                        .font(inter_style(13., 450.0).lh(18.))
                        .color(if s.live_status.network_badge.is_some() {
                            warning_color()
                        } else {
                            text_muted()
                        }),
                    )
                    .child(
                        Button::new(if s.network_checking { "Checking…" } else { "Check network" })
                            .disabled(s.network_checking)
                            .variant(ButtonVariant::Neutral)
                            .control_size(ControlSize::Small)
                            .on_press(|s: &mut CompanionState| s.check_network_now())
                            .build(k)
                            .key("btn-check-network"),
                    ),
            ),
    );
    let other = section_card("Voice and memory", col().w_full().gap(10.)
            .children(cfg!(windows).then(|| toggle_row(
                "Unfiltered microphone",
                "Skips the noise removal of the audio driver, which can cut the first sounds of words.",
                s.cfg_snapshot.voice.raw_microphone,
                "sw-raw-mic",
                |s: &mut CompanionState| {
                    s.cfg_snapshot.voice.raw_microphone = !s.cfg_snapshot.voice.raw_microphone;
                    s.commit_config(true);
                    if let Some(ref deps) = s.deps {
                        deps.voice.reload(s.cfg_snapshot.voice.clone());
                    }
                },
                k,
            )))
            .child(toggle_row(
                "Context speech correction",
                "Normalize app & channel names from screen context without changing dictated text.",
                s.cfg_snapshot.voice.contextual_correction,
                "sw-ctx-corr",
                |s: &mut CompanionState| {
                    s.cfg_snapshot.voice.contextual_correction =
                        !s.cfg_snapshot.voice.contextual_correction;
                    s.commit_config(true);
                },
                k,
            ))
            .child(
                line().pt(8.)
                    .child(
                        col()
                            .grow(1.0)
                            .shrink()
                            .min_w(0.0)
                            .gap(2.0)
                            .child(
                                text("Saved memory & history")
                                    .font(inter_style(13.0, 500.0).lh(18.))
                                    .color(text_primary()),
                            )
                            .child(
                                text("Wipe local scratchpad, long-term memory, recent tabs, and session logs, and start a fresh context.")
                                    .font(inter_style(13., 400.0).lh(18.))
                                    .color(text_dim())
                                    .wrap(),
                            ),
                    )
                    .child(
                        Button::new("Clear memory")
                            .variant(ButtonVariant::Neutral)
                            .control_size(ControlSize::Small)
                            .on_press(|s: &mut CompanionState| s.clear_memory())
                            .build(k)
                            .key("btn-clear-memory"),
                    ),
            )
            .child(
                line().pt(8.)
                    .child(
                        col()
                            .grow(1.0)
                            .shrink()
                            .min_w(0.0)
                            .gap(2.0)
                            .child(
                                text("Microphone shortcut")
                                    .font(inter_style(13.0, 500.0).lh(18.))
                                    .color(text_primary()),
                            )
                            .child(
                                text(
                                    s.hotkey_error
                                        .clone()
                                        .unwrap_or_else(|| {
                                            if s.recording_hotkey {
                                                "Press Ctrl/Alt/Shift + key now (Esc to cancel)".into()
                                            } else if s.deps.is_some() && !crate::notch::registered() {
                                                "Current shortcut unavailable — record a new one".into()
                                            } else {
                                                "You can also change this from the sidebar.".into()
                                            }
                                        }),
                                )
                                .font(inter_style(13., 400.0).lh(18.))
                                .color(text_dim()),
                            ),
                    )
                    .child(
                        row()
                            .gap(8.0)
                            .items_center()
                            .flex_wrap()
                            .child(pill_badge(
                                if s.recording_hotkey {
                                    "Listening for keys…".to_owned()
                                } else {
                                    shortcut_shown(s)
                                }.as_str(),
                                text_primary(),
                            ))
                            .child(
                                Button::new(if s.recording_hotkey { "Cancel" } else { "Record shortcut" })
                                    .variant(if s.recording_hotkey {
                                        ButtonVariant::Contrast
                                    } else {
                                        ButtonVariant::Neutral
                                    })
                                    .control_size(ControlSize::Regular)
                                    .on_press(|s: &mut CompanionState| s.start_recording_hotkey())
                                    .build(k)
                                    .key("btn-record-hotkey"),
                            ),
                    ),
            ),
    );
    let appearance_idx = match s.cfg_snapshot.appearance {
        crate::theme::Appearance::Light => 0,
        crate::theme::Appearance::Dark => 1,
        crate::theme::Appearance::System => 2,
    };
    let motion_and_sound = section_card("Appearance, motion and sound", col().w_full().gap(10.)
            .child(row().w_full().py(6.).items_center().justify_between().gap(18.)
                .child(col().grow(1.).shrink().min_w(0.).gap(4.)
                    .child(text("Appearance").w_full().wrap().font(inter_style(14., 510.).lh(19.)).color(text_primary()))
                    .child(text("System follows your computer, also when it changes while Parachute is open.").w_full().wrap()
                        .font(inter_style(13., 420.).lh(18.)).color(text_dim())))
                .child(SegmentedControl::new(&["Light", "Dark", "System"], Some(appearance_idx))
                    .key("seg-appearance")
                    .fit()
                    .on_pick(|s: &mut CompanionState, idx: usize, _| {
                        s.choose_appearance(match idx {
                            0 => crate::theme::Appearance::Light,
                            1 => crate::theme::Appearance::Dark,
                            _ => crate::theme::Appearance::System,
                        });
                    })
                    .build(k)))
            .child(toggle_row(
                "Pause motion",
                "Hold this window and the bar still. When off, this window follows your computer’s motion setting.",
                s.cfg_snapshot.pause_motion,
                "sw-pause-motion",
                |s: &mut CompanionState| {
                    s.cfg_snapshot.pause_motion = !s.cfg_snapshot.pause_motion;
                    s.commit_config(true);
                },
                k,
            ))
            .child(toggle_row(
                "Sound",
                "Soft sounds for a press, a switch, a question and a result. Silent while the microphone is on.",
                s.cfg_snapshot.sound,
                "sw-sound",
                |s: &mut CompanionState| {
                    s.cfg_snapshot.sound = !s.cfg_snapshot.sound;
                    s.commit_config(true);
                },
                k,
            )));
    col().w_full().gap(16.).child(appearance).child(motion_and_sound).child(tasks).child(safety).child(other)
}

fn build_tests_pane(s: &CompanionState, k: &Kit) -> El {
    let busy = s.test_running;
    let header = row()
        .w_full()
        .items_center()
        .justify_between()
        .child(
            col()
                .gap(2.0)
                .child(
                    text("Tests")
                        .font(inter_style(17.0, 600.0).lh(22.0))
                        .color(text_primary()),
                )
                .child(
                    text("Sandbox tests use a temporary window. Live tests control your desktop.")
                        .font(inter_style(13., 400.0).lh(17.0))
                        .color(text_muted()),
                ),
        )
        .child(
            Button::new("Clear results")
                .variant(ButtonVariant::GhostMuted)
                .control_size(ControlSize::Regular)
                .on_press(|s: &mut CompanionState| s.test_results.clear())
                .build(k)
                .key("btn-clear-tests"),
        );

    let suite_row = row()
        .w_full()
        .flex_wrap()
        .gap(8.0)
        .child(
            Button::new("Sandbox controls")
                .disabled(busy)
                .variant(ButtonVariant::Neutral)
                .control_size(ControlSize::Large)
                .on_press(|s: &mut CompanionState| s.run_deterministic_sandbox())
                .build(k)
                .key("btn-t1"),
        )
        .child(
            Button::new("Sandbox agent")
                .disabled(busy)
                .variant(ButtonVariant::Neutral)
                .control_size(ControlSize::Large)
                .on_press(|s: &mut CompanionState| {
                    s.run_single_test(
                        "Sandbox End-to-End (LLM)",
                        "In the Parachute Sandbox Target window, type 'Hello Rune' into the text box, click Submit Query, toggle Enable Turbo, and click Increment Counter, then call done.".into(),
                        TestMode::Sandbox,
                    );
                })
                .build(k)
                .key("btn-t2"),
        )
        .child(
            Button::new("Live calculator")
                .disabled(busy)
                .variant(ButtonVariant::Neutral)
                .control_size(ControlSize::Large)
                .on_press(|s: &mut CompanionState| {
                    s.run_single_test(
                        "Live Calculator 57*8",
                        "Open Calculator and compute 57 * 8, then report the result.".into(),
                        TestMode::Live,
                    );
                })
                .build(k)
                .key("btn-t3"),
        )
        .child(
            Button::new("Live YouTube")
                .disabled(busy)
                .variant(ButtonVariant::Neutral)
                .control_size(ControlSize::Large)
                .on_press(|s: &mut CompanionState| {
                    s.run_single_test(
                        "Live YouTube MrBeast",
                        "Open YouTube and go directly to MrBeast’s channel videos.".into(),
                        TestMode::Live,
                    );
                })
                .build(k)
                .key("btn-t4"),
        );

    let custom_bar = row()
        .w_full()
        .gap(8.0)
        .items_center()
        .child(
            el().grow(1.0).shrink().min_w(0.0).child(
                TextInput::new(&s.custom_test_edit)
                    .width(None)
                    .placeholder("Enter a desktop task")
                    .on_edit(|s: &mut CompanionState| &mut s.custom_test_edit)
                    .label("Custom benchmark prompt")
                    .build(k),
            ),
        )
        .child(
            Button::new("Run on desktop")
                .disabled(busy)
                .variant(ButtonVariant::Contrast)
                .control_size(ControlSize::Regular)
                .on_press(|s: &mut CompanionState| {
                    let p = s.custom_test_edit.text.trim().to_string();
                    if !p.is_empty() {
                        s.run_single_test("Desktop task", p, TestMode::Live);
                    }
                })
                .build(k)
                .key("btn-custom-test"),
        );

    let mut results_col = col().w_full().gap(8.0);
    if s.test_results.is_empty() {
        results_col = results_col.child(
            text("Your results will appear here.")
                .font(inter_style(13., 400.0).lh(17.0))
                .color(text_dim())
                .py(10.0),
        );
    } else {
        for (i, r) in s.test_results.iter().rev().enumerate() {
            let accent = if r.passed { success_color() } else { warning_color() };
            let mut row_top = row()
                .w_full()
                .gap(8.0)
                .items_center()
                .child(pill_badge(if r.passed { "Passed" } else { "Failed" }, accent))
                .child(
                    text(r.name.clone())
                        .font(inter_style(13.0, 600.0).lh(17.0))
                        .color(text_primary())
                        .grow(1.0)
                        .shrink()
                        .min_w(0.0),
                )
                .child(
                    text(format!("{:?} · {} steps · {} ms", r.mode, r.steps, r.duration_ms))
                        .font(inter_style(13., 400.0).lh(18.))
                        .color(text_muted()),
                );
            if let Some(ref rid) = r.run_id {
                let rid = rid.clone();
                row_top = row_top.child(
                    Button::new("Inspect trace")
                        .variant(ButtonVariant::GhostMuted)
                        .control_size(ControlSize::Small)
                        .on_press(move |s: &mut CompanionState| {
                            s.fresh_session = false;
                            s.selected_run_id = Some(rid.clone());
                            s.tab = ActiveTab::Timeline;
                        })
                        .build(k)
                        .key(format!("btn-tr-{i}")),
                );
            }
            results_col = results_col.child(
                col()
                    .key(format!("res-{i}"))
                    .w_full()
                    .px(14.0)
                    .py(11.0)
                    .gap(5.0)
                    .radius(8.0)
                    .fill(bg_code())
                    .border(1.0, border_subtle())
                    .child(row_top)
                    .child(
                        text(r.details.clone())
                            .font(inter_style(13., 400.0).lh(18.))
                            .color(text_muted())
                            .wrap(),
                    ),
            );
        }
    }

    col()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .w_full()
        .px(24.0)
        .py(20.0)
        .gap(16.0)
        .scroll(ScrollSpec::default())
        .child(header)
        .child(section_card("Choose a test", col().w_full().gap(10.0).child(suite_row).child(custom_bar)))
        .child(section_card("Results", results_col))
}

fn section_card(title: &str, content: El) -> El {
    col().w_full().gap(13.).px(19.).py(18.).radius(14.)
        .fill(bg_surface()).border(1., border_subtle())
        .child(text(title.to_owned()).font(inter_style(16., 570.).lh(22.)).color(text_primary()))
        .child(content)
}

/// A card without its own title line, for pages that set their headings themselves.
fn section_card_plain(key: &'static str, content: El) -> El {
    col().key(key).w_full().px(22.).py(20.).radius(crate::theme::RADIUS_CARD)
        .fill(bg_surface()).border(1., border_subtle())
        .child(content)
}

/// The action colour for words on a tinted surface (the sidebar's button). In Light the plain
/// indigo is under 4.5:1 there, so the darker `action-hover` is used; Dark keeps white.
fn accent_on_tint() -> Color {
    if pal().dark { pal().action.color() } else { pal().action_hover.color() }
}

/// A brand colour that words can be read in, on this appearance's surface.
fn brand_text() -> Color {
    if pal().dark { crate::theme::ICE.color() } else { crate::theme::ACCENT.color() }
}

fn field_label(label: &str) -> El {
    text(label.to_owned()).font(inter_style(13., 460.).lh(18.)).color(text_muted()).wrap()
}

fn pill_badge(label: &str, color: Color) -> El {
    row().px(8.).py(4.).radius(6.).fill(color.alpha(0.08))
        .child(text(label.to_owned()).font(inter_style(13., 510.).lh(18.)).color(color))
}

fn code_block(content: &str, color: Color) -> El {
    el().w_full().px(14.).py(11.).radius(8.).fill(bg_code())
        .child(text(content.to_owned()).font(inter_style(13., 420.).lh(19.)).color(color).wrap())
}

fn toggle_row(
    title: &str,
    subtitle: &str,
    checked: bool,
    key: &'static str,
    on_toggle: impl Fn(&mut CompanionState) + 'static,
    k: &Kit,
) -> El {
    row().w_full().py(6.).items_center().justify_between().gap(18.)
        .child(col().grow(1.).shrink().min_w(0.).gap(4.)
            .child(text(title.to_owned()).w_full().wrap()
                .font(inter_style(14., 510.).lh(19.)).color(text_primary()))
            .child(text(subtitle.to_owned()).w_full().wrap()
                .font(inter_style(13., 420.).lh(18.)).color(text_dim())))
        .child(Switch::new(checked).key(key).label(title).hide_label()
            .track_on_color(brand_accent()).on_toggle(on_toggle).build(k))
}

fn truncate(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        format!("{}…", s.chars().take(max.saturating_sub(1)).collect::<String>())
    }
}

fn short_model(m: &str) -> String {
    m.replace("gemini-4-", "").replace("gemini-", "")
}

/// NVIDIA's hosted models (build.nvidia.com). A key is free; the free tier is for testing.
const NVIDIA_FREE_API: &str = "https://integrate.api.nvidia.com/v1";

/// 1-click addresses for a key or server that speaks the OpenAI chat API. CollectivIQ comes first.
const OPENAI_BYOK_PRESETS: &[(&str, &str)] = &[
    ("CollectivIQ", parachute_core::COLLECTIVIQ_GATEWAY),
    ("NVIDIA (free key)", NVIDIA_FREE_API),
    ("OpenAI", "https://api.openai.com/v1"),
    ("Groq (Fast)", "https://api.groq.com/openai/v1"),
    ("Cerebras (Fast)", "https://api.cerebras.ai/v1"),
    ("Fireworks", "https://api.fireworks.ai/inference/v1"),
    ("OpenRouter", "https://openrouter.ai/api/v1"),
    ("AI/ML API", "https://api.aimlapi.com/v1"),
    ("Ollama (Local)", "http://127.0.0.1:11434/v1"),
    ("LM Studio (Local)", "http://127.0.0.1:1234/v1"),
];

/// Inline BYOK API Key + Custom endpoint + live "Test API" card rendered right inside
/// the OpenAI / Anthropic / Gemini provider area in Settings → Model.
fn build_byok_config_section(s: &CompanionState, k: &Kit, stack: bool) -> El {
    let (key_label, key_placeholder, url_placeholder, key_edit, kind) =
        match s.cfg_snapshot.provider {
            ProviderKind::OpenAiByok => (
                "API key",
                "Paste your key",
                parachute_core::COLLECTIVIQ_GATEWAY,
                &s.openai_key_edit,
                ProviderKind::OpenAiByok,
            ),
            ProviderKind::AnthropicByok => (
                "Anthropic access key",
                "sk-ant-...",
                "https://api.anthropic.com",
                &s.anthropic_key_edit,
                ProviderKind::AnthropicByok,
            ),
            ProviderKind::FreebuffByok => (
                "Codebuff access key",
                "codebuff.com/api-keys",
                "",
                &s.freebuff_key_edit,
                ProviderKind::FreebuffByok,
            ),
            _ => (
                "Gemini access key",
                "AIza...",
                "https://generativelanguage.googleapis.com",
                &s.gemini_key_edit,
                ProviderKind::GeminiByok,
            ),
        };

    let key_input = match kind {
        ProviderKind::OpenAiByok => TextInput::new(key_edit)
            .secure()
            .width(None)
            .placeholder(key_placeholder)
            .on_edit(|s: &mut CompanionState| &mut s.openai_key_edit)
            .on_blur(|s: &mut CompanionState, _| s.commit_config(true))
            .label(key_label)
            .build(k),
        ProviderKind::AnthropicByok => TextInput::new(key_edit)
            .secure()
            .width(None)
            .placeholder(key_placeholder)
            .on_edit(|s: &mut CompanionState| &mut s.anthropic_key_edit)
            .on_blur(|s: &mut CompanionState, _| s.commit_config(true))
            .label(key_label)
            .build(k),
        ProviderKind::FreebuffByok => TextInput::new(key_edit)
            .secure()
            .width(None)
            .placeholder(key_placeholder)
            .on_edit(|s: &mut CompanionState| &mut s.freebuff_key_edit)
            .on_blur(|s: &mut CompanionState, _| s.commit_config(true))
            .label(key_label)
            .build(k),
        _ => TextInput::new(key_edit)
            .secure()
            .width(None)
            .placeholder(key_placeholder)
            .on_edit(|s: &mut CompanionState| &mut s.gemini_key_edit)
            .on_blur(|s: &mut CompanionState, _| s.commit_config(true))
            .label(key_label)
            .build(k),
    };

    let url_input = match kind {
        ProviderKind::OpenAiByok => TextInput::new(&s.openai_url_edit)
            .width(None)
            .placeholder(url_placeholder)
            .on_edit(|s: &mut CompanionState| &mut s.openai_url_edit)
            .on_blur(|s: &mut CompanionState, _| s.commit_config(true))
            .label("Custom endpoint")
            .build(k),
        ProviderKind::AnthropicByok => TextInput::new(&s.anthropic_url_edit)
            .width(None)
            .placeholder(url_placeholder)
            .on_edit(|s: &mut CompanionState| &mut s.anthropic_url_edit)
            .on_blur(|s: &mut CompanionState, _| s.commit_config(true))
            .label("Custom endpoint")
            .build(k),
        ProviderKind::FreebuffByok => field_label("Testing and usage require separate Codebuff credits. See the setup guide."),
        _ => TextInput::new(&s.gemini_url_edit)
            .width(None)
            .placeholder(url_placeholder)
            .on_edit(|s: &mut CompanionState| &mut s.gemini_url_edit)
            .on_blur(|s: &mut CompanionState, _| s.commit_config(true))
            .label("Custom endpoint")
            .build(k),
    };

    let status_el = if let Some((ok, ref msg)) = s.byok_test_status {
        text(msg.clone())
            .font(inter_style(13., 500.).lh(17.))
            .color(if ok { success_color() } else { warning_color() })
            .truncate()
            .grow(1.0)
            .shrink()
            .min_w(0.0)
    } else {
        field_label("Changes save when you leave a field or click Save.")
    };

    // AI-8: say it while the address is still in the field, before anything is sent to it.
    let address_note = (kind == ProviderKind::OpenAiByok).then(|| s.openai_url_edit.text.trim()).filter(|a| !a.is_empty()).and_then(
        |address| match parachute_core::address::place(address) {
            // NVIDIA's free tier terms, in view before anything is sent there.
            _ if address.trim_end_matches('/').eq_ignore_ascii_case(NVIDIA_FREE_API) => Some(
                "NVIDIA’s free key is for testing. NVIDIA records what’s sent, including pictures of your screen. Get a key at build.nvidia.com.".to_string(),
            ),
            Ok(parachute_core::address::Place::LocalNetwork) => Some(
                "This address isn’t encrypted. Fine at home, but others on a shared network could see what’s sent.".to_string(),
            ),
            Ok(_) => None,
            Err(why) => Some(why.to_string()),
        },
    );

    col().w_full().pt(14.).gap(12.)
        .border_sides([1., 0., 0., 0.], border_subtle())
        .child(
            (if stack { col() } else { row() }).w_full().gap(12.)
                .child(
                    col()
                        .grow(1.0)
                        .shrink()
                        .min_w(0.0)
                        .gap(4.0)
                        .child(field_label(key_label))
                        .child(key_input.key("byok-key-field")),
                )
                .child(
                    col()
                        .grow(1.0)
                        .shrink()
                        .min_w(0.0)
                        .gap(4.0)
                        .child(field_label(match kind {
                            ProviderKind::FreebuffByok => "Freebuff credits unavailable",
                            ProviderKind::OpenAiByok => "Server address",
                            _ => "Custom endpoint (optional)",
                        }))
                        .child(url_input),
                ),
        )
        .child(match address_note {
            Some(note) => text(note).w_full().wrap().font(inter_style(13., 500.).lh(17.)).color(warning_color()),
            None => el(),
        })
        .child(if kind == ProviderKind::OpenAiByok {
            let mut presets = row().w_full().flex_wrap().gap(6.0).items_center();
            presets = presets.child(field_label("Presets"));
            for &(label, url) in OPENAI_BYOK_PRESETS {
                let active = s.openai_url_edit.text.trim().eq_ignore_ascii_case(url);
                let target_url = url.to_string();
                presets = presets.child(
                    row()
                        .key(format!("byok-preset-{label}"))
                        .role("button")
                        .label(format!("Use {label}"))
                        .focusable(true)
                        .px(8.0)
                        .py(4.0)
                        .radius(5.0)
                        .fill(if active { bg_hover() } else { bg_elevated() })
                        .border(1.0, if active { text_primary().alpha(0.55) } else { border_subtle() })
                        .hover(bg_hover())
                        .on_press(move |s: &mut CompanionState| {
                            s.openai_url_edit = TextEdit::new(&target_url);
                            s.commit_config(true);
                        })
                        .child(
                            text(label)
                                .font(inter_style(13., if active { 600.0 } else { 400.0 }).lh(18.))
                                .color(if active { text_primary() } else { text_muted() }),
                        ),
                );
            }
            presets
        } else if kind == ProviderKind::GeminiByok {
            toggle_row(
                "Free Gemini key",
                "Sends fewer requests by waiting for the end of your sentence, and asks another free model when one is at its limit. With Flash-Lite selected, Helium draws and plans complex tasks.",
                s.cfg_snapshot.api().gemini_free_key,
                "sw-gemini-free-key",
                |s: &mut CompanionState| {
                    let api = s.cfg_snapshot.api_mut();
                    api.gemini_free_key = !api.gemini_free_key;
                    s.commit_config(true);
                },
                k,
            )
        } else {
            row()
        })
        .child(
            row()
                .w_full()
                .gap(10.0)
                .items_center()
                .child(
                    Button::new(if s.byok_testing { "Testing…" } else { "Test connection" })
                        .disabled(s.byok_testing)
                        .variant(ButtonVariant::Contrast)
                        .control_size(ControlSize::Small)
                        .on_press(|s: &mut CompanionState| s.test_current_byok())
                        .build(k)
                        .key("btn-test-byok"),
                )
                .child(status_el.shrink().min_w(0.).grow(1.)),
        )
}

/// Captures a live key chord when interactive shortcut recording is active.
fn handle_key_capture(s: &mut CompanionState, ev: &KeyEvent, _tx: &mut Tx) -> bool {
    if !s.recording_hotkey {
        return false;
    }
    #[cfg(target_os = "linux")]
    if s.tab == ActiveTab::Models && s.settings_page == 3 && s.jev_key.edit.focused {
        // A shortcut recording left open in Controls must not capture key entry or paste.
        s.recording_hotkey = false;
        return false;
    }
    if ev.key == Key::Escape {
        s.recording_hotkey = false;
        s.hotkey_error = None;
        s.toast = Some("Shortcut recording cancelled".into());
        return true;
    }
    if matches!(ev.key, Key::Modifier { .. }) {
        return true;
    }

    let key_part = match &ev.key {
        Key::Text(t) if t == " " => Some("Space".to_string()),
        Key::Text(t) if t.len() == 1 && t.as_bytes()[0].is_ascii_alphanumeric() => {
            Some(t.to_ascii_uppercase())
        }
        Key::Command(' ') => Some("Space".to_string()),
        Key::Command(c) if c.is_ascii_alphanumeric() => Some(c.to_ascii_uppercase().to_string()),
        Key::Function(n) if (1..=24).contains(n) && *n != 12 => Some(format!("F{}", n)),
        _ => None,
    };

    let Some(key_name) = key_part else {
        s.hotkey_error = Some("Use Ctrl, Alt, or Shift + Space, letter, digit, or F1–F11".into());
        return true;
    };

    let mut parts = Vec::new();
    #[cfg(target_os = "macos")]
    if ev.mods.cmd {
        parts.push("Cmd".to_string());
    }
    if ev.mods.ctrl || (ev.mods.cmd && cfg!(not(target_os = "macos"))) {
        parts.push("Ctrl".to_string());
    }
    if ev.mods.alt {
        parts.push("Alt".to_string());
    }
    if ev.mods.shift {
        parts.push("Shift".to_string());
    }
    if parts.is_empty() {
        s.hotkey_error = Some("Hold at least one modifier (Ctrl, Alt, or Shift) with the key".into());
        return true;
    }
    parts.push(key_name);
    let chord = parts.join("+");
    s.apply_recorded_hotkey(chord);
    true
}

/// Where the app lives while its window is closed.
const TRAY: &str = if cfg!(target_os = "macos") { "menu bar" } else { "tray" };

/// Handles closes that come from the system, such as Alt+F4, Cmd+W or the taskbar's Close window.
fn handle_close_request(s: &mut CompanionState, _tx: &mut Tx) -> CloseResponse {
    if s.hide_to_tray(crate::notch::tray_ready()) {
        CloseResponse::Defer
    } else {
        CloseResponse::Close
    }
}

/// Applies the executable's embedded Parachute PNG icon (`parachute.ico` resource #1) to our Win32 window
/// so the Windows taskbar and Alt-Tab switcher show the crisp Parachute logo instead of a generic exe icon.
#[cfg(windows)]
fn apply_window_icon_from_exe() {
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::WindowsAndMessaging::{
        FindWindowW, LoadImageW, SendMessageW, ICON_BIG, ICON_SMALL, IMAGE_ICON, LR_DEFAULTCOLOR,
        WM_SETICON,
    };
    unsafe {
        let hwnd = FindWindowW(PCWSTR::null(), w!("Parachute")).unwrap_or_default();
        if hwnd.0.is_null() {
            return;
        }
        let Ok(hmod) = GetModuleHandleW(None) else { return };
        let res_id = PCWSTR(1usize as *const u16);
        if let Ok(sm) = LoadImageW(hmod, res_id, IMAGE_ICON, 16, 16, LR_DEFAULTCOLOR) {
            if !sm.is_invalid() {
                let _ = SendMessageW(hwnd, WM_SETICON, WPARAM(ICON_SMALL as usize), LPARAM(sm.0 as isize));
            }
        }
        if let Ok(lg) = LoadImageW(hmod, res_id, IMAGE_ICON, 64, 64, LR_DEFAULTCOLOR) {
            if !lg.is_invalid() {
                let _ = SendMessageW(hwnd, WM_SETICON, WPARAM(ICON_BIG as usize), LPARAM(lg.0 as isize));
            }
        }
    }
}

/// Launches the pure-Rust GPU-rendered Rune Companion App window.
pub fn run_rune_companion(deps: Arc<AppDeps>) {
    // Rune's default fast exit ends the process via TerminateProcess/_exit without returning
    // from `App::run()`, which would skip hotkey cleanup and instance release.
    rune::orderly_exit();
    let spec = AppSpec::<CompanionState> {
        fonts: FONTS,
        families: FAMILIES,
        ..AppSpec::new(
            "Parachute",
            (1140.0, 720.0),
            CompanionState::preview_demo,
            view,
        )
    };

    let app = App::new(spec)
        .color_scheme(ColorScheme::Dark)
        .titlebar(Titlebar::new(34.0).controls(false))
        .on_key_capture(handle_key_capture)
        .on_close_request(handle_close_request);
    // Keep the workspace opaque. Only the sidebar reveals the system surface.
    #[cfg(windows)]
    let app = app.transparent(true).window_backdrop(rune::WindowBackdrop::Acrylic);
    #[cfg(target_os = "linux")]
    let app = app.transparent(true).window_backdrop(rune::WindowBackdrop::Blur);
    #[cfg(target_os = "macos")]
    let app = app.transparent(true);
    let handle = app.handle();
    {
        // Refresh the companion as startup guards enter and leave, even while idle.
        let startup_handle = handle.clone();
        deps.harness.providers.set_startup_notify(move || {
            crate::notch::wake();
            startup_handle.update(|_, _| {});
        });
    }
    let ready_handle = handle.clone();
    let init_handle = handle.clone();
    let init_deps = Arc::clone(&deps);
    let ready_deps = Arc::clone(&deps);

    app.init(move || CompanionState::from_deps(Arc::clone(&init_deps), Some(init_handle.clone())))
        .on_ready(move |_| {
            #[cfg(windows)]
            apply_window_icon_from_exe();
            if ready_deps.start_in_background && crate::notch::tray_ready() {
                ready_handle.hide();
            }
            #[cfg(unix)]
            crate::notch::attach(ready_handle.clone());
            if !welcome_marker().is_file() {
                let intro = ready_handle.clone();
                ready_deps.runtime.spawn(async move {
                    let start = std::time::Instant::now();
                    loop {
                        let seconds = start.elapsed().as_secs_f32();
                        intro.update(move |s, _| s.intro_seconds = seconds);
                        if seconds >= INTRO_DONE { break; }
                        tokio::time::sleep(Duration::from_millis(16)).await;
                    }
                });
            }
            // Reconcile external CLI sign-ins as well as browser callbacks after the login terminal exits.
            let auth_handle = ready_handle.clone();
            let auth_deps = Arc::clone(&ready_deps);
            ready_deps.runtime.spawn(async move {
                loop {
                    tokio::time::sleep(Duration::from_secs(15)).await;
                    let (tx, outdated) = tokio::sync::oneshot::channel();
                    auth_handle.update(move |s, _| {
                        s.recheck_outdated();
                        let _ = tx.send(s.selected_outdated());
                    });
                    // Only the recheck above may probe a CLI that is known to be outdated.
                    if outdated.await.unwrap_or(true) { continue; }
                    let kind = ProviderKind::Antigravity;
                    let cfg = auth_deps.config.read().clone();
                    if cfg.provider != kind || auth_deps.harness.status().running { continue; }
                    let id = cfg.account_id(&kind);
                    let fresh = parachute_providers::discovery::discover_provider(kind.clone(), false, None).await;
                    if fresh.signed_in.is_none() { continue; }
                    auth_handle.update(move |s, _| {
                        if s.connecting.is_some() || s.live_status.running || s.cfg_snapshot.provider != kind
                            || s.cfg_snapshot.account_id(&kind) != id || s.selected_outdated() { return; }
                        let Some(old) = s.providers.iter_mut().find(|p| p.kind == kind) else { return };
                        if old.signed_in == fresh.signed_in && old.account_email == fresh.account_email {return;}
                        *old = fresh;
                        s.connection_note = None;
                        s.reset_session();
                        if let Some(deps) = &s.deps {
                            let engine = deps.harness.providers.for_account(id);
                            deps.runtime.spawn(async move { engine.disconnect(&kind).await; });
                        }
                        s.trigger_provider_discovery(true);
                    });
                }
            });
            // 1. Initial fast CLI probe + automatic background live model discovery
            let probe_handle = ready_handle.clone();
            let probe_deps = Arc::clone(&ready_deps);
            probe_deps.runtime.spawn(async move {
                let quick = probe_all_providers(false, &[]).await;
                let last = quick.clone();
                probe_handle.update(move |s, _| {
                    if s.discovery_version != 0 { return; }
                    s.set_providers(quick);
                    s.discovering_providers = false;
                });
                let live = probe_all_providers(true, &last).await;
                probe_handle.update(move |s, _| {
                    if s.discovery_version != 0 { return; }
                    s.set_providers(live);
                });
            });

            // 2. Reactive TraceStore event stream -> pushes UI updates immediately (0% idle spin!)
            let trace_handle = ready_handle.clone();
            let trace_deps = Arc::clone(&ready_deps);
            let trace_rt = trace_deps.runtime.clone();
            trace_rt.spawn(async move {
                let mut rx = trace_deps.harness.traces.subscribe();
                while !matches!(rx.recv().await, Err(tokio::sync::broadcast::error::RecvError::Closed)) {
                    while rx.try_recv().is_ok() {}
                    trace_handle.update(|s, _| s.sync_from_live());
                }
            });

            // 3. Lightweight heartbeat ONLY while voice/agent is active or Notch requested Companion focus
            let pulse_handle = ready_handle.clone();
            let pulse_deps = Arc::clone(&ready_deps);
            let pulse_rt = pulse_deps.runtime.clone();
            pulse_rt.spawn(async move {
                let mut was_active = false;
                let mut was_running = false;
                let mut voice_state = None;
                #[cfg(target_os = "linux")]
                let mut last_meter = (0u8, String::new(), false, false);
                let mut notch_hidden = pulse_deps.config.read().hide_notch;
                loop {
                    tokio::time::sleep(Duration::from_millis(120)).await;
                    if pulse_deps.quit_signal.load(Ordering::SeqCst) {
                        pulse_handle.quit();
                        break;
                    }
                    let running = pulse_deps.harness.status().running;
                    let listening = pulse_deps.voice.is_listening();
                    let open_req = pulse_deps
                        .open_companion_signal
                        .swap(false, Ordering::SeqCst)
                        | pulse_deps.instance.open_requested();

                    if open_req { pulse_handle.open(); }
                    if (running || listening) && !was_active { crate::notch::wake(); }
                    let pulse_voice = pulse_deps.companion_voice();
                    let next = (pulse_voice.ready, pulse_voice.listening, pulse_voice.last_error.clone());
                    let voice_changed = voice_state.as_ref() != Some(&next);
                    voice_state = Some(next);
                    // Voice can change this setting. Without this, the next save here would undo it.
                    let hidden = pulse_deps.config.read().hide_notch;
                    if std::mem::replace(&mut notch_hidden, hidden) != hidden {
                        pulse_handle.update(move |s, _| s.cfg_snapshot.hide_notch = hidden);
                    }
                    #[cfg(target_os = "linux")]
                    let needs_pulse = {
                        // Don't rebuild the companion for silent microphone frames.
                        let meter = ((layout::level(&pulse_voice) * 10.) as u8,
                            pulse_voice.partial_transcript.clone(), listening, running);
                        let changed = meter != last_meter;
                        last_meter = meter;
                        running || was_running || (changed && (listening || was_active))
                    };
                    #[cfg(not(target_os = "linux"))]
                    let needs_pulse = running || listening || was_active;
                    if needs_pulse || open_req || voice_changed {
                        let pulse_deps_status = pulse_deps.harness.status();
                        pulse_handle.update(move |s, _| {
                            s.live_status = pulse_deps_status;
                            // A queued frame must not relight the mic after Stop.
                            if let Some(deps) = &s.deps {
                                s.voice_ui = capture_state(pulse_voice, deps.voice.is_listening());
                            }
                            if !running && was_running { s.sync_from_live(); }
                        });
                    }
                    was_active = running || listening;
                    was_running = running;
                }
            });
        })
        .run();
}

fn preview_runtime(state: CompanionState, size: (f32, f32), scale: f32) -> rune::Runtime<CompanionState> {
    let mut rt = rune::Runtime::new(state, view, size, rune::Env::new(true, scale));
    for font in FONTS {
        rt.add_font(font.to_vec());
    }
    rt.set_font_families(FAMILIES.0, FAMILIES.1);
    rt
}

/// Paint a sample companion window without starting the agent, voice or tray.
pub fn render_headless_snap(out_path: &str, tab: ActiveTab, screen: &str) -> anyhow::Result<()> {
    let mut state = CompanionState::preview_demo();
    state.tab = tab;
    // Parachute: "light-<screen>" draws any screen in the Light appearance.
    let (light, screen) = match screen.strip_prefix("light-") {
        Some(rest) => (true, rest),
        None => (false, screen),
    };
    if light {
        state.cfg_snapshot.appearance = crate::theme::Appearance::Light;
    }
    match screen {
        "welcome" => state.setup_page = Some(0),
        "setup" => {state.setup_page = Some(1); state.voice_ui.ready = false; state.voice_ui.listening = false;}
        "ready" => state.setup_page = Some(2),
        "fresh" => {
            state.setup_page = Some(2);
            for p in &mut state.providers {p.installed = false; p.signed_in = None;}
        }
        "outdated" | "outdated-model" | "outdated-providers" => {
            for p in state.providers.iter_mut().filter(|p| p.kind != ProviderKind::Claude) {
                let (installed, required, update_command) = if p.kind == ProviderKind::Codex {
                    ("0.1.2504161551", "0.100.0", "npm install -g --prefix /Users/you/.npm-global @openai/codex@latest")
                } else {
                    ("1.5.10", "1.5.28", "/Users/you/.gemini/bin/agy update")
                };
                p.signed_in = None;
                p.outdated = Some(parachute_providers::OutdatedCli {
                    installed: installed.into(), required: required.into(), update_command: update_command.into(),
                });
            }
            if screen == "outdated" {
                state.setup_page = Some(2);
            } else {
                state.tab = ActiveTab::Models;
                state.settings_page = if screen == "outdated-model" { 0 } else { 3 };
                state.cfg_snapshot.provider = ProviderKind::Codex;
            }
        }
        "home" => {
            state.runs.clear();
            state.live_status.running = false;
            state.voice_ui.listening = false;
            state.voice_ui.partial_transcript.clear();
        }
        "startup" | "startup-timeline" | "startup-settings" => {
            state.preview_startup = Some(state.cfg_snapshot.provider.clone());
            if screen == "startup" {
                state.runs.clear();
            } else if screen == "startup-settings" {
                state.tab = ActiveTab::Models;
            }
        }
        "home-ultra" => {
            state.runs.clear();
            state.live_status.running = false;
            state.voice_ui.listening = false;
            state.voice_ui.partial_transcript.clear();
            state.cfg_snapshot.provider = ProviderKind::Codex;
            state.cfg_snapshot.model = "gpt-6-luna".into();
            state.cfg_snapshot.set_ultra_fast_mode(true);
        }
        "models-ultra" => {
            state.tab = ActiveTab::Models;
            state.settings_page = 0;
            state.cfg_snapshot.provider = ProviderKind::Codex;
            state.cfg_snapshot.model = "gpt-6-luna".into();
            state.model_edit = TextEdit::new("gpt-6-luna");
            state.cfg_snapshot.set_ultra_fast_mode(true);
        }
        "listening" => {
            state.runs.clear();
            state.live_status.running = false;
            state.voice_ui.listening = true;
        }
        "details" => state.details = true,
        "provider-menu" => { state.tab = ActiveTab::Models; state.provider_picker.open(); }
        "model-menu" => { state.tab = ActiveTab::Models; state.model_picker.open(); }
        "microphone-menu" => {
            state.tab = ActiveTab::Models;
            state.settings_page = 1;
            state.microphone_picker.open();
        }
        "providers" => { state.tab = ActiveTab::Models; state.settings_page = 3; }
        "help" => { state.tab = ActiveTab::Help; }
        "talk" => { state.tab = ActiveTab::Talk; }
        "talk-on" => {
            state.tab = ActiveTab::Talk;
            state.talk = talk::TalkState::Talking;
            state.talk_words = "Hi, I’m Parachute. What would you like to talk about?".into();
            state.talk_level = 0.08;
        }
        // Parachute: the Model page with two sample local models, for visual checks.
        "local" => {
            state.tab = ActiveTab::Models;
            state.settings_page = 0;
            let model = |id: &str, name: &str, sees| parachute_core::local_models::LocalModel {
                id: id.into(), name: name.into(), service: "LM Studio".into(),
                address: "http://127.0.0.1:1234/v1".into(), sees,
            };
            state.local_models = vec![model("vision-8b", "Vision 8B", true), model("text-3b", "Text 3B", false)];
        }
        #[cfg(target_os = "linux")]
        "jev" => {
            state.tab = ActiveTab::Models;
            state.settings_page = 3;
            state.jev_key.edit.paste("demo-only-masked-input");
        }
        "add-provider" => {
            state.tab = ActiveTab::Models;
            state.settings_page = 3;
            state.adding_account = Some(ProviderKind::Codex);
            state.account_name = TextEdit::new("Work");
        }
        "accounts" => {
            state.tab = ActiveTab::Models;
            state.settings_page = 3;
            state.cfg_snapshot.add_account(ProviderKind::Codex, "Work", "gpt-6-luna")?;
            if let Some(p) = state.providers.iter_mut().find(|p| p.kind == ProviderKind::Codex) {
                p.signed_in = Some(false);
            }
        }
        "updates" => { state.tab = ActiveTab::Models; state.settings_page = 4; }
        "controls" => { state.tab = ActiveTab::Models; state.settings_page = 2; }
        "byok" => {
            state.tab = ActiveTab::Models;
            state.settings_page = 0;
            state.cfg_snapshot.provider = ProviderKind::OpenAiByok;
            state.cfg_snapshot.model = "gpt-5.4-mini".into();
            state.model_edit = TextEdit::new("gpt-5.4-mini");
        }
        "voice" => { state.tab = ActiveTab::Models; state.settings_page = 1; }
        // The README picture: CollectivIQ chosen, its own model list open. The names are from
        // CollectivIQ's list on January 1, 2027; the key field is a placeholder.
        "collectiviq" | "collectiviq-menu" => {
            state.tab = ActiveTab::Models;
            state.settings_page = 0;
            state.cfg_snapshot.provider = ProviderKind::OpenAiByok;
            state.cfg_snapshot.byok.openai_base_url = parachute_core::COLLECTIVIQ_GATEWAY.into();
            state.openai_url_edit = TextEdit::new(parachute_core::COLLECTIVIQ_GATEWAY);
            state.cfg_snapshot.model = "claude-haiku-5-5".into();
            state.model_edit = TextEdit::new("claude-haiku-5-5");
            let served = [("claude-haiku-5-5", "Claude Haiku 5.5"), ("claude-sonnet-5-5", "Claude Sonnet 5.5"),
                ("claude-opus-5-5", "Claude Opus 5.5"), ("gpt-6-luna", "GPT 6 Luna"), ("gpt-6.2-astra", "GPT 6.2 Astra"),
                ("gemini-4-neon", "Gemini 4 Neon"), ("grok-4.7", "Grok 4.7"), ("kimi-k3", "Kimi K3"), ("qwen4-max", "Qwen4 Max")];
            let models: Vec<ModelInfo> = served.iter().map(|(id, name)| ModelInfo {
                id: (*id).into(), name: (*name).into(), description: String::new(), supported_efforts: Vec::new(),
            }).collect();
            match state.providers.iter_mut().find(|p| p.kind == ProviderKind::OpenAiByok) {
                Some(p) => { p.models = models; p.source = "server".into(); }
                None => {
                    let mut p = state.providers[0].clone();
                    p.kind = ProviderKind::OpenAiByok;
                    p.id = ProviderKind::OpenAiByok.id().into();
                    p.label = ProviderKind::OpenAiByok.display_name().into();
                    p.short_label = ProviderKind::OpenAiByok.short_name().into();
                    p.installed = true;
                    p.signed_in = None;
                    p.models = models;
                    p.source = "server".into();
                    state.providers.push(p);
                }
            }
            if screen == "collectiviq-menu" { state.model_picker.open(); }
        }
        _ => {}
    }
    let w_pt = 1180.0f32;
    let h_pt = 740.0f32;
    let scale = 1.5f32;
    let (w_pt, h_pt, scale) = match std::env::var("PARACHUTE_SNAP_SIZE") {
        Ok(value) => {
            let (w, h) = value.split_once('x').ok_or_else(|| anyhow::anyhow!("Expected WIDTHxHEIGHT"))?;
            (w.parse::<u16>()?.clamp(240, 3840) as f32, h.parse::<u16>()?.clamp(200, 2160) as f32, 1.0f32)
        }
        Err(_) => (w_pt, h_pt, scale),
    };
    let mut rt = preview_runtime(state, (w_pt, h_pt), scale);
    rt.frame(0.0);
    rt.frame(0.1);
    let (px_w, px_h, rgba) = paint_rgba(&mut rt, (w_pt, h_pt), scale)?;
    let fp = rune::FramePixels { width: px_w, height: px_h, scale, rgba: rgba.into() };
    let png = fp.to_png().ok_or_else(|| anyhow::anyhow!("FramePixels::to_png returned None"))?;
    std::fs::write(out_path, png)?;
    Ok(())
}

/// Paints what `rt` shows into straight RGBA pixels, on the CPU. Used by the `snap` command and by
/// the tests that measure what is really drawn.
fn paint_rgba(rt: &mut rune::Runtime<CompanionState>, (w_pt, h_pt): (f32, f32), scale: f32) -> anyhow::Result<(u32, u32, Vec<u8>)> {
    use rune::render::cpu_boot::{CpuPainter, Scene, Target};
    let px_w = (w_pt * scale).round() as u32;
    let px_h = (h_pt * scale).round() as u32;
    let stride = px_w as usize * 4;
    let mut bgra = vec![0u8; stride * px_h as usize];
    let mut painter = CpuPainter::new(2);
    {
        let core = rt.core_mut();
        painter.fill_masks(&mut core.text.atlas);
        let scene = Scene::new(
            &core.instances,
            &core.text.atlas,
            &core.images,
            (px_w, px_h),
            core.clear_color(),
        )
        .srgb_blend(core.srgb_blend())
        .fade_stops(core.fade_stops())
        .font_smoothing(core.font_smoothing())
        .spatial_nodes(core.spatial_nodes());
        painter
            .paint(&scene, &mut Target::with_stride(&mut bgra, px_w, px_h, stride))
            .map_err(|e| anyhow::anyhow!("Rune CpuPainter failed: {:?}", e))?;
    }

    // Convert BGRA (premultiplied) -> straight RGBA for FramePixels::to_png()
    let mut rgba = vec![0u8; bgra.len()];
    for (src, dst) in bgra.chunks_exact(4).zip(rgba.chunks_exact_mut(4)) {
        let a = src[3];
        if a == 255 {
            dst[0] = src[2];
            dst[1] = src[1];
            dst[2] = src[0];
            dst[3] = 255;
        } else if a > 0 {
            let af = a as f32 / 255.0;
            dst[0] = ((src[2] as f32 / af).round().clamp(0.0, 255.0)) as u8;
            dst[1] = ((src[1] as f32 / af).round().clamp(0.0, 255.0)) as u8;
            dst[2] = ((src[0] as f32 / af).round().clamp(0.0, 255.0)) as u8;
            dst[3] = a;
        }
    }
    Ok((px_w, px_h, rgba))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn runtime(close_to_tray: bool) -> rune::Runtime<CompanionState> {
        let app = App::new(AppSpec::new(
            "Parachute test",
            (1140.0, 720.0),
            CompanionState::preview_demo,
            view,
        ));
        let handle = app.handle();
        app.init(move || {
            let mut state = CompanionState::preview_demo();
            state.app_handle = Some(handle);
            state.cfg_snapshot.close_to_tray = close_to_tray;
            state
        })
        .headless_runtime((1140.0, 720.0), rune::Env::new(true, 1.0))
    }

    #[cfg(unix)]
    #[test]
    fn update_warning_and_prewarming_wait_for_a_supported_version() {
        use std::os::unix::fs::PermissionsExt;
        const ROOT: &str = "PARACHUTE_RECHECK_TEST";
        let Some(root) = std::env::var_os(ROOT).map(std::path::PathBuf::from) else {
            // Use a new process so no other tests inherit the fixture PATH.
            let root = std::env::temp_dir().join(format!("parachute-recheck-{}", parachute_core::Uuid::new_v4()));
            std::fs::create_dir(&root).unwrap();
            let status = std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "companion::tests::update_warning_and_prewarming_wait_for_a_supported_version"])
                .env("PATH", format!("{}:/usr/bin:/bin", root.display())).env("HOME", &root).env(ROOT, &root)
                .status().unwrap();
            std::fs::remove_dir_all(root).unwrap();
            assert!(status.success());
            return;
        };
        let (cli, version, calls) = (root.join("codex"), root.join("version"), root.join("calls"));
        std::fs::write(&cli, format!("#!/bin/sh\necho \"$*\" >> '{}'\ncat '{}'\n", calls.display(), version.display())).unwrap();
        std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o755)).unwrap();

        let rt = tokio::runtime::Runtime::new().unwrap();
        let mut state = CompanionState::preview_demo();
        state.cfg_snapshot.provider = ProviderKind::Codex;
        // Returns whether prewarming resumed, whether it is blocked, and what the CLI was asked.
        let mut step = |output: &str| {
            std::fs::write(&version, output).unwrap();
            let _ = std::fs::remove_file(&calls);
            let codex = state.providers.iter().find(|p| p.kind == ProviderKind::Codex).unwrap();
            let fresh = rt.block_on(parachute_providers::discover_provider(ProviderKind::Codex, false, codex.outdated.clone()));
            let resumed = state.apply_recheck(fresh);
            (resumed, state.selected_outdated(), std::fs::read_to_string(&calls).unwrap())
        };
        assert_eq!(step("codex-cli 0.99.0"), (false, true, "--version\n".into()));
        assert_eq!(step("updating"), (false, true, "--version\n".into()));
        assert_eq!(step("codex-cli 0.180.0"), (true, false, "--version\nlogin status\n".into()));
        assert_eq!(step("codex-cli 0.180.0"), (false, false, "--version\nlogin status\n".into()));
    }

    /// NVIDIA's free key is a one-click address. Its free tier records what is sent (pictures of
    /// the screen included) and allows testing only, so choosing it shows that, in words, before
    /// anything is sent.
    #[test]
    fn nvidias_free_key_is_offered_with_its_terms_in_view() {
        assert!(OPENAI_BYOK_PRESETS.contains(&("NVIDIA (free key)", NVIDIA_FREE_API)), "no NVIDIA preset");
        assert_eq!(OPENAI_BYOK_PRESETS[0].0, "CollectivIQ", "CollectivIQ stays first");
        let mut state = CompanionState::preview_demo();
        state.tab = ActiveTab::Models;
        state.settings_page = 0;
        state.cfg_snapshot.provider = ProviderKind::OpenAiByok;
        state.openai_url_edit = TextEdit::new(NVIDIA_FREE_API);
        let mut rt = preview_runtime(state, (1140., 1400.), 1.);
        rt.frame(0.);
        let words: Vec<String> = rt.elements().into_iter().filter_map(|e| e.text).collect();
        let note = words.iter().find(|w| w.contains("NVIDIA records")).cloned().unwrap_or_default();
        assert!(note.contains("pictures of your screen"), "the note does not say screens are recorded: {note:?}");
        assert!(note.contains("testing"), "the note does not say it is for testing: {note:?}");
        // Another address shows no NVIDIA note.
        let mut state = CompanionState::preview_demo();
        state.tab = ActiveTab::Models;
        state.cfg_snapshot.provider = ProviderKind::OpenAiByok;
        state.openai_url_edit = TextEdit::new(parachute_core::COLLECTIVIQ_GATEWAY);
        let mut rt = preview_runtime(state, (1140., 1400.), 1.);
        rt.frame(0.);
        assert!(!rt.elements().into_iter().filter_map(|e| e.text).any(|w| w.contains("NVIDIA records")));
    }

    /// CollectivIQ is the first one-click choice, at its fixed address, and the screen does not
    /// call the key an OpenAI key.
    #[test]
    fn the_connection_card_offers_collectiviq_first_and_names_the_key_plainly() {
        assert_eq!(OPENAI_BYOK_PRESETS[0], ("CollectivIQ", parachute_core::COLLECTIVIQ_GATEWAY));
        // Every one-click address passes Parachute's own address rules.
        for (label, url) in OPENAI_BYOK_PRESETS {
            assert!(parachute_core::address::place(url).is_ok(), "{label}: {url}");
        }
        let mut state = CompanionState::preview_demo();
        state.tab = ActiveTab::Models;
        state.settings_page = 0;
        let mut rt = preview_runtime(state, (1140., 720.), 1.);
        rt.frame(0.);
        assert!(rt.find_by_role("text", "API key").is_ok(), "the key is called an API key");
        assert!(rt.find_by_role("text", "Server address").is_ok());
        assert!(rt.find_by_role("text", "OpenAI access key").is_err(), "the key is not called an OpenAI key");
        // The preview starts on another address; one click returns to CollectivIQ.
        rt.click("byok-preset-OpenAI");
        rt.frame(0.1);
        assert_eq!(rt.state.cfg_snapshot.byok.openai_base_url, "https://api.openai.com/v1");
        rt.click("byok-preset-CollectivIQ");
        rt.frame(0.2);
        assert_eq!(rt.state.cfg_snapshot.byok.openai_base_url, parachute_core::COLLECTIVIQ_GATEWAY);
    }

    /// This file's text up to its tests, with Windows line endings removed, so a test that reads
    /// the source sees the same text on every system.
    fn screens_source() -> String {
        let source = include_str!("companion.rs").replace("\r\n", "\n");
        let end = source.find("#[cfg(test)]\nmod tests").expect("the tests module");
        source[..end].to_string()
    }

    fn two_local_models() -> Vec<parachute_core::local_models::LocalModel> {
        let model = |id: &str, name: &str, sees| parachute_core::local_models::LocalModel {
            id: id.into(),
            name: name.into(),
            service: "My server".into(),
            address: "http://127.0.0.1:8081/v1".into(),
            sees,
        };
        vec![model("qwen:q4", "Qwen (local)", true), model("tiny", "Tiny text model", false)]
    }

    /// "Keep it on this computer": the models from OpenCode settings are listed with their server
    /// and whether the settings say they take pictures.
    #[test]
    fn local_models_from_opencode_are_listed_with_their_server() {
        let mut state = CompanionState::preview_demo();
        state.tab = ActiveTab::Models;
        state.settings_page = 0;
        state.local_models = two_local_models();
        let mut rt = preview_runtime(state, (1140., 900.), 1.);
        rt.frame(0.);
        assert!(rt.find_by_role("text", "On this computer").is_ok());
        assert!(rt.find_by_role("text", "Qwen (local)").is_ok());
        assert!(rt.find_by_role("text", "My server · http://127.0.0.1:8081/v1 · takes pictures").is_ok());
        assert!(rt.find_by_role("text", "My server · http://127.0.0.1:8081/v1 · pictures not listed").is_ok());
        assert!(rt.find("use-local-0").is_some() && rt.find("use-local-1").is_some());

        // With none found, the section is not drawn at all.
        let mut state = CompanionState::preview_demo();
        state.tab = ActiveTab::Models;
        state.settings_page = 0;
        let mut rt = preview_runtime(state, (1140., 900.), 1.);
        rt.frame(0.);
        assert!(rt.find_by_role("text", "On this computer").is_err());
    }

    /// Only a model that passed the sample-picture test replaces the connection (rule AI-1).
    #[test]
    fn a_local_model_replaces_the_connection_only_after_it_passes_the_picture_test() {
        let mut state = CompanionState::preview_demo();
        state.local_models = two_local_models();
        state.cfg_snapshot.byok.openai_api_key = "ciq-key".into();
        state.openai_key_edit = TextEdit::new("ciq-key");
        let before = (state.cfg_snapshot.byok.openai_base_url.clone(), state.cfg_snapshot.model.clone());
        assert_eq!(before.0, parachute_core::COLLECTIVIQ_GATEWAY);

        for (outcome, note) in [
            (Ok(false), "Qwen (local) answered, but didn’t describe the sample picture. Your connection is unchanged."),
            (Err("connection refused".to_string()), "Qwen (local) couldn’t be tested: connection refused. Your connection is unchanged."),
        ] {
            state.finish_local_test(0, outcome);
            assert_eq!((state.cfg_snapshot.byok.openai_base_url.clone(), state.cfg_snapshot.model.clone()), before);
            assert_eq!(state.cfg_snapshot.byok.openai_api_key, "ciq-key");
            assert_eq!(state.local_note.as_deref(), Some(note));
        }

        state.finish_local_test(0, Ok(true));
        let cfg = &state.cfg_snapshot;
        assert_eq!(cfg.provider, ProviderKind::OpenAiByok);
        assert_eq!(cfg.api().openai_base_url, "http://127.0.0.1:8081/v1");
        assert_eq!(cfg.model, "qwen:q4");
        // AI-3: the CollectivIQ key belongs to CollectivIQ. The local server gets none of it.
        assert_eq!(cfg.api().openai_api_key, "", "the CollectivIQ key would be sent to the local server");
        assert_eq!(state.openai_key_edit.text, "");
        assert_eq!(state.local_note.as_deref(), Some("Now using Qwen (local) on this computer."));
        // The CollectivIQ connection is kept as it was, key included, to return to without pasting.
        assert_eq!(cfg.byok.openai_base_url, parachute_core::COLLECTIVIQ_GATEWAY);
        assert_eq!(cfg.byok.openai_api_key, "ciq-key", "the CollectivIQ key was thrown away");
        let local = cfg.account(&ProviderKind::OpenAiByok).expect("the local model has its own connection");
        assert_eq!(local.name, "On this computer");

        // Choosing another local model reuses that one connection instead of adding a second.
        state.finish_local_test(1, Ok(true));
        let cfg = &state.cfg_snapshot;
        assert_eq!(cfg.accounts.iter().filter(|a| a.name == "On this computer").count(), 1);
        assert_eq!(cfg.model, "tiny");
        assert_eq!(cfg.byok.openai_api_key, "ciq-key");
        // A result for a model that is no longer in the list changes nothing.
        let after = state.cfg_snapshot.model.clone();
        state.finish_local_test(7, Ok(true));
        assert_eq!(state.cfg_snapshot.model, after);
    }

    /// The window is drawn in Parachute's colours: the brand palette from theme.rs, not the
    /// original app's greys.
    #[test]
    fn the_window_uses_parachutes_palette() {
        use crate::theme as t;
        assert_eq!(bg_void(), t::PAGE.color());
        assert_eq!(bg_surface(), t::SURFACE_SOLID.color());
        assert_eq!(text_primary(), t::TEXT.color());
        assert_eq!(text_muted(), t::TEXT_2.color());
        assert_eq!(text_dim(), t::TEXT_3.color());
        assert_eq!(success_color(), t::OK.color());
        assert_eq!(warning_color(), t::WARN.color());
        assert_eq!(accent(), t::ACTION.color(), "the main button is white in Dark");
        assert_eq!(brand_accent(), t::ACCENT.color(), "what is on or selected is CollectivIQ indigo");
        let k = companion_kit();
        // The main button, the words on it, keyboard focus, and what is switched on.
        assert_eq!(k.c.bg_contrast, t::ACTION.color());
        assert_eq!(k.c.text_contrast, t::ON_ACTION.color());
        assert_eq!(k.c.icon_contrast, t::ON_ACTION.color());
        assert_eq!(k.c.border_focus, t::FOCUS.color());
        assert_eq!(k.c.bg_accent, t::ACCENT.color());
        assert_eq!(k.c.page, t::PAGE.color());
        // No grey of the original app is left in the palette functions.
        for old in [0x09090B, 0x111113, 0x1C1C1F, 0x1D1D20, 0x303034, 0xF4F4F5, 0xB8B8C0, 0x94949D, 0xE4E4E7, 0x81D7BC, 0xF3AB9E] {
            let old = Color::srgb(old);
            for (name, now) in [("bg_surface", bg_surface()), ("bg_elevated", bg_elevated()), ("bg_hover", bg_hover()),
                ("border_subtle", border_subtle()), ("border_strong", border_strong()), ("text_primary", text_primary()),
                ("text_muted", text_muted()), ("text_dim", text_dim()), ("accent", accent()),
                ("success_color", success_color()), ("warning_color", warning_color())] {
                assert_ne!(now, old, "{name} still has the original colour");
            }
        }
    }

    /// DESIGN.md, Color: "Switches that are on, a selected menu item" use the accent, CollectivIQ
    /// indigo. Status colours come from the palette too. No stray colour is written in the screens.
    #[test]
    fn what_is_on_or_selected_is_indigo_and_no_stray_colour_is_left() {
        let screens = screens_source();
        let palette_end = screens.find("fn run_color").expect("the palette comes first");
        let stray: Vec<&str> = screens[palette_end..]
            .lines()
            .filter(|l| l.contains("Color::srgb(0x") || l.contains("Color::srgba(0x"))
            .map(str::trim)
            .collect();
        assert!(stray.is_empty(), "raw colours in the screens: {stray:#?}");
        // Both switch builders light up in indigo, and the selected tab is underlined in it.
        assert_eq!(screens.matches(".track_on_color(brand_accent())").count(), 2);
        assert!(screens.contains("if active { brand_accent() } else { Color::TRANSPARENT }"));
        assert_eq!(brand_accent(), crate::theme::ACCENT.color());
    }

    /// DESIGN.md, Type: Zen Dots for setup headings, Inter for what is read or pressed, IBM Plex
    /// Mono for keys and addresses. Every bundled family ships with its licence.
    #[test]
    fn the_brand_typefaces_are_bundled_registered_and_used() {
        // Each family is a real font the toolkit accepts, under the name the styles ask for.
        let mut rt = preview_runtime(CompanionState::preview_demo(), (1140., 720.), 1.);
        let mut families: Vec<String> = FONTS.iter().flat_map(|font| rt.add_font(font.to_vec())).collect();
        families.sort();
        families.dedup();
        for wanted in ["Zen Dots", "IBM Plex Mono", "Inter"] {
            assert!(families.iter().any(|f| f == wanted), "{wanted} is not registered: {families:?}");
        }
        assert_eq!(display_style(30.).family, rune::Family::Named("Zen Dots"));
        assert_eq!(mono_style(13.).family, rune::Family::Named("IBM Plex Mono"));
        assert_eq!(inter_style(14., 400.).family, rune::Family::Sans);
        // Zen Dots has one weight and is never made bold or slanted.
        assert_eq!(display_style(30.).weight, 400.);
        assert!(!display_style(30.).italic);

        let fonts = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../assets/fonts");
        let files: Vec<String> = std::fs::read_dir(&fonts).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        for (font, licence) in [("ZenDots-", "ZenDots-OFL.txt"), ("BrunoAce-", "BrunoAce-OFL.txt"), ("IBMPlexMono-", "IBMPlexMono-OFL.txt"), ("Inter-", "Inter-LICENSE.txt")] {
            assert!(files.iter().any(|f| f.starts_with(font) && f.ends_with(".ttf")), "{font} font missing");
            let text = std::fs::read_to_string(fonts.join(licence)).unwrap_or_default();
            assert!(text.contains("SIL OPEN FONT LICENSE") || text.contains("SIL Open Font License"), "{licence} is not an OFL text");
        }
    }

    /// Setup headings are set in Zen Dots, and an address is set in the mono face.
    #[test]
    fn setup_headings_and_addresses_use_their_typefaces() {
        let screens = screens_source();
        assert!(screens.contains("let heading = |title: &str| wrap(text(title.to_owned())\n        .font(display_style("), "the setup heading is not in the display face");
        let local = include_str!("companion/local.rs");
        assert!(local.contains("mono_style("), "a server address is not in the mono face");
    }

    /// Settings, Controls, Appearance: Light, Dark and System. The choice is remembered, every
    /// colour follows it, and System follows the computer (DESIGN.md, Color).
    #[test]
    fn appearance_offers_light_dark_and_system_and_every_colour_follows() {
        use crate::theme::{Appearance, DARK, LIGHT};
        let mut state = CompanionState::preview_demo();
        state.tab = ActiveTab::Models;
        state.settings_page = 2;
        assert_eq!(state.cfg_snapshot.appearance, Appearance::Dark, "the app starts as it always was");
        let mut rt = preview_runtime(state, (1140., 1400.), 1.);
        rt.frame(0.);
        assert!(rt.find_by_role("text", "Appearance").is_ok());
        assert!(rt.find("seg-appearance").is_some());
        assert_eq!(text_primary(), DARK.text.color());

        rt.update(|s, _| s.choose_appearance(Appearance::Light));
        rt.frame(0.1);
        assert_eq!(rt.state.cfg_snapshot.appearance, Appearance::Light);
        assert_eq!(text_primary(), LIGHT.text.color());
        assert_eq!(bg_void(), LIGHT.page.color());
        assert_eq!(bg_surface(), LIGHT.surface_solid.color());
        assert_eq!(accent(), LIGHT.action.color(), "the main button is indigo in Light");
        assert_eq!(brand_accent(), LIGHT.accent.color());
        assert_eq!(warning_color(), LIGHT.warn.color());
        let k = companion_kit();
        assert_eq!((k.c.page, k.c.text_base, k.c.bg_contrast, k.c.text_contrast),
            (LIGHT.page.color(), LIGHT.text.color(), LIGHT.action.color(), LIGHT.on_action.color()));

        // System follows the computer, in both directions.
        rt.update(|s, _| s.choose_appearance(Appearance::System));
        rt.set_system_dark(true);
        rt.frame(0.2);
        assert_eq!(text_primary(), DARK.text.color());
        rt.set_system_dark(false);
        rt.frame(0.3);
        assert_eq!(text_primary(), LIGHT.text.color());

        rt.update(|s, _| s.choose_appearance(Appearance::Dark));
        rt.frame(0.4);
        assert_eq!((text_primary(), bg_void()), (DARK.text.color(), DARK.page.color()));
    }

    /// The released Parachute's rule: a change of appearance never speaks into an open microphone
    /// or over a task. The microphone would hear the line as a request, and a task is listening
    /// for Stop. The words are still shown, and the interface sounds keep the same manners.
    #[test]
    fn nothing_is_spoken_or_sounded_while_the_microphone_is_open_or_a_task_runs() {
        let _questions = crate::confirm::ASKING_IN_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        use crate::theme::Appearance;
        let mut state = CompanionState::preview_demo();
        state.voice_ui.listening = true;
        state.choose_appearance(Appearance::Light);
        assert_eq!(state.spoken_for_test(), None, "a line was spoken into the open microphone");
        assert_eq!(state.toast.as_deref(), Some("Light Mode Activated"), "the words are not shown");
        state.voice_ui.listening = false;
        state.live_status.running = true;
        state.choose_appearance(Appearance::Dark);
        assert_eq!(state.spoken_for_test(), None, "a line was spoken over a running task");
        state.live_status.running = false;
        state.choose_appearance(Appearance::Light);
        assert_eq!(state.spoken_for_test(), Some(crate::sound::Spoken::Light), "quiet again, and still nothing is spoken");

        // The interface sounds: a switch pressed while the microphone is open is silent.
        let speaker = std::sync::Arc::new(Heard::default());
        let mut state = CompanionState::preview_demo();
        state.tab = ActiveTab::Models;
        state.settings_page = 2;
        state.sounds = Some(Sounds::new(crate::sound::Manners::new(speaker.clone())));
        let mut rt = preview_runtime(state, (1140., 1400.), 1.);
        let frame = |rt: &mut rune::Runtime<CompanionState>, seconds: f64| {
            rt.state.sounds.as_ref().unwrap().test_ms.store((seconds * 1000.0) as u64, std::sync::atomic::Ordering::Relaxed);
            rt.frame(seconds);
        };
        frame(&mut rt, 0.0);
        rt.click("sw-pause-motion");
        frame(&mut rt, 1.0);
        assert_eq!(speaker.0.lock().unwrap().len(), 1, "a switch makes its sound when nothing is listening");
        rt.update(|s, _| s.voice_ui.listening = true);
        frame(&mut rt, 2.0);
        rt.click("sw-pause-motion");
        frame(&mut rt, 3.0);
        assert_eq!(speaker.0.lock().unwrap().len(), 1, "a sound played into the open microphone");
        rt.update(|s, _| { s.voice_ui.listening = false; });
        frame(&mut rt, 4.0);
        rt.click("sw-pause-motion");
        frame(&mut rt, 5.0);
        assert_eq!(speaker.0.lock().unwrap().len(), 2, "sound did not come back when the microphone closed");
        // A task running with the microphone closed: the soft sounds still play. The question
        // sound is the one that calls a person back to the screen, and it comes during a task.
        rt.update(|s, _| s.live_status.running = true);
        frame(&mut rt, 6.0);
        {
            let _open = crate::confirm::Asking::begin();
            rt.update(|_, _| {});
            frame(&mut rt, 7.0);
            let heard = speaker.0.lock().unwrap().clone();
            if crate::confirm::takes_a_spoken_answer() {
                // Windows and Linux: the question listens for its answer, so it is silent.
                assert_eq!(heard.len(), 2, "a question that listens for its answer made a sound");
            } else {
                assert_eq!(heard.len(), 3, "the question made no sound during a task");
                assert_eq!(heard[2], length_of(crate::sound::Sound::Dialog));
            }
        }
        // The real order on Windows and Linux: the question opens FIRST, and it is the question
        // that turns the microphone on, a moment later. The window's copy of "listening" lags by
        // up to 120 ms, so it cannot be what keeps the sound out of the microphone. Where a spoken
        // answer is accepted, a question that can be heard makes no sound at all.
        rt.update(|s, _| { s.voice_ui.listening = false; s.voice_ui.ready = true; });
        frame(&mut rt, 7.5);
        {
            let before = speaker.0.lock().unwrap().len();
            let _open = crate::confirm::Asking::begin();
            rt.update(|_, _| {});
            frame(&mut rt, 7.6);
            let made = speaker.0.lock().unwrap().len() - before;
            let spoken_answers = cfg!(any(windows, target_os = "linux"));
            assert_eq!(made, usize::from(!spoken_answers),
                "a question that is about to open the microphone made {made} sound(s) (spoken answers accepted: {spoken_answers})");
            assert_eq!(crate::confirm::takes_a_spoken_answer(), spoken_answers);
        }
        rt.update(|s, _| { s.voice_ui.ready = false; });
        frame(&mut rt, 7.8);
        // The same question with the microphone open, as it is on Windows and Linux where a spoken
        // answer is accepted: silent. A sound must never be mistaken for an answer.
        rt.update(|s, _| { s.live_status.running = true; s.voice_ui.listening = true; });
        frame(&mut rt, 8.0);
        {
            let before = speaker.0.lock().unwrap().len();
            let _open = crate::confirm::Asking::begin();
            rt.update(|_, _| {});
            frame(&mut rt, 9.0);
            assert_eq!(speaker.0.lock().unwrap().len(), before, "the question sounded into the open microphone");
        }
    }

    /// The four recorded lines: only an explicit change to Light or Dark speaks, with its exact
    /// words shown as well. System, startup and Sound off are silent (DESIGN.md, Accessibility).
    #[test]
    fn choosing_light_or_dark_speaks_its_line_and_system_does_not() {
        use crate::theme::Appearance;
        let mut state = CompanionState::preview_demo();
        assert_eq!(state.spoken_for_test(), None, "a line was queued at startup");
        state.choose_appearance(Appearance::Light);
        assert_eq!(state.spoken_for_test(), Some(crate::sound::Spoken::Light));
        assert_eq!(state.toast.as_deref(), Some("Light Mode Activated"));
        state.choose_appearance(Appearance::Dark);
        assert_eq!(state.spoken_for_test(), Some(crate::sound::Spoken::Dark));
        assert_eq!(state.toast.as_deref(), Some("Dark Mode Activated"));
        // Choosing what is already chosen says nothing again.
        state.choose_appearance(Appearance::Dark);
        assert_eq!(state.spoken_for_test(), None);
        // System has no spoken line.
        state.choose_appearance(Appearance::System);
        assert_eq!(state.spoken_for_test(), None);
        // With Sound off the words are still shown, and nothing is spoken.
        state.cfg_snapshot.sound = false;
        state.choose_appearance(Appearance::Light);
        assert_eq!(state.spoken_for_test(), None);
        assert_eq!(state.toast.as_deref(), Some("Light Mode Activated"));
    }

    /// DESIGN.md rule 11: nothing smaller than 13 px. Every text size in the screens is written
    /// as inter_style(size, …), display_style(size) or mono_style(size).
    #[test]
    fn no_words_in_the_window_are_smaller_than_13_px() {
        let mut small = Vec::new();
        for (file, source) in [("companion.rs", screens_source()), ("companion/local.rs", include_str!("companion/local.rs").replace("\r\n", "\n")),
            ("companion/accounts.rs", include_str!("companion/accounts.rs").replace("\r\n", "\n")),
            ("companion/jev.rs", include_str!("companion/jev.rs").replace("\r\n", "\n")),
            ("companion/layout.rs", include_str!("companion/layout.rs").replace("\r\n", "\n"))] {
            for call in ["inter_style(", "display_style(", "mono_style("] {
                for (at, _) in source.match_indices(call) {
                    let rest = &source[at + call.len()..];
                    // The size is the first argument: everything up to the comma or bracket that
                    // closes it. It may be a number, or a choice such as `if small { 12.5 } else { 14. }`,
                    // so every number in it is read. (A reviewer found a 12.5 this test had missed
                    // because it only read sizes written as a plain number.)
                    let mut depth = 0usize;
                    let end = rest.char_indices().find(|(_, c)| match c {
                        '(' | '{' => { depth += 1; false }
                        ')' | '}' if depth > 0 => { depth -= 1; false }
                        ',' | ')' => depth == 0,
                        _ => false,
                    }).map_or(rest.len(), |(i, _)| i);
                    let argument = &rest[..end];
                    let line = source[..at].matches('\n').count() + 1;
                    let mut found = false;
                    for word in argument.split(|c: char| !(c.is_ascii_digit() || c == '.')) {
                        let Ok(size) = word.trim_end_matches('.').parse::<f32>() else { continue };
                        found = true;
                        if size < crate::theme::SMALLEST_TEXT {
                            small.push(format!("{file}:{line} {call}{argument}"));
                        }
                    }
                    // A size that holds no number at all is a name: it must be one of the few that
                    // are known to be 13 or more.
                    if !found {
                        let known = ["style.size", "size", "TEXT_SIZES"];
                        assert!(known.iter().any(|name| argument.trim().starts_with(name)),
                            "{file}:{line} a text size this test cannot read: {call}{argument}");
                    }
                }
            }
        }
        assert!(small.is_empty(), "{} places under 13 px: {small:#?}", small.len());
    }

    /// The toolkit's own controls (buttons, menus, tabs) take their sizes from the kit, not from
    /// inter_style: the 13 px floor has to hold there as well.
    #[test]
    fn no_control_in_the_kit_writes_smaller_than_13_px() {
        crate::theme::use_palette(&crate::theme::DARK);
        let k = companion_kit();
        let ty = &k.ty;
        let mut small = Vec::new();
        for (name, style) in [("ui", &ty.ui), ("ui_medium", &ty.ui_medium), ("ui_compact", &ty.ui_compact),
            ("small", &ty.small), ("small_medium", &ty.small_medium), ("body", &ty.body), ("body_medium", &ty.body_medium),
            ("text_small", &ty.text_small), ("text_small_medium", &ty.text_small_medium),
            ("text_xsmall", &ty.text_xsmall), ("text_xsmall_medium", &ty.text_xsmall_medium), ("mono", &ty.mono)] {
            small.push(format!("{name} {} px", style.size));
        }
        small.retain(|line| line.split(' ').nth(1).and_then(|n| n.parse::<f32>().ok()).is_some_and(|n| n < crate::theme::SMALLEST_TEXT));
        assert!(small.is_empty(), "kit styles under 13 px: {small:?}");
    }

    /// DESIGN.md, Motion: hover and press take `quick` (200 ms), a switch takes `move` (400 ms),
    /// everything eases out on Parachute's own curve, and nothing bounces.
    #[test]
    fn controls_move_on_parachutes_timings_and_never_bounce() {
        use crate::theme::{EASE_OUT, MOVE_MS, QUICK_MS};
        crate::theme::use_palette(&crate::theme::DARK);
        let k = companion_kit();
        let ease = rune::Easing::cubic(EASE_OUT[0], EASE_OUT[1], EASE_OUT[2], EASE_OUT[3]);
        let quick = rune::Curve::tween(QUICK_MS as f32 / 1000., ease);
        for (name, pair) in [("hover", k.motion.hover), ("press", k.motion.press)] {
            let (enter, exit) = pair.unwrap_or_else(|| panic!("{name} still uses the toolkit's own motion"));
            assert_eq!(enter.curve, quick, "{name}, on the way in");
            assert_eq!(exit.curve, quick, "{name}, on the way out");
        }
        for (name, spring, ms) in [("a switch", k.motion.control, MOVE_MS), ("a menu", k.motion.overlay, QUICK_MS),
            ("a section", k.motion.disclosure, MOVE_MS)] {
            assert_eq!(spring.bounce, 0., "{name} bounces");
            assert!((spring.duration - ms as f32 / 1000.).abs() < 0.001, "{name} takes {} s", spring.duration);
        }
        // Corners get smaller as things nest (DESIGN.md): a control is 10, a tile 14.
        assert_eq!((k.radius.lg, k.radius.xl), (crate::theme::RADIUS_CONTROL, crate::theme::RADIUS_TILE));
        assert!(k.radius.xs < k.radius.sm && k.radius.sm < k.radius.md && k.radius.md < k.radius.lg);
    }

    /// The screens' own hover and press effects do not bounce either: no spring with a bounce and
    /// no overshoot curve is written anywhere in them.
    #[test]
    fn no_screen_writes_a_bounce() {
        for (file, source) in [("companion.rs", screens_source()), ("companion/layout.rs", include_str!("companion/layout.rs").replace("\r\n", "\n")),
            ("companion/local.rs", include_str!("companion/local.rs").replace("\r\n", "\n")),
            ("companion/help.rs", include_str!("companion/help.rs").replace("\r\n", "\n"))] {
            for (at, _) in source.match_indices("Spring::new(") {
                let args: String = source[at + 12..].chars().take_while(|c| *c != ')').collect();
                let bounce = args.split(',').nth(1).map(str::trim).unwrap_or("");
                assert!(matches!(bounce, "0." | "0.0" | "0"), "{file}: a spring with bounce {bounce:?}");
            }
            for word in ["OVERSHOOT", "motion::POP", "BOUNCY"] {
                assert!(!source.contains(word), "{file} uses {word}");
            }
        }
    }

    /// DESIGN.md, Words: curly quotes, no "Confirm" on a button, and the quiet choice says what
    /// will happen. Checked over every string the screens show.
    #[test]
    fn the_screens_use_parachutes_words() {
        for (file, source) in [("companion.rs", screens_source()),
            ("companion/accounts.rs", include_str!("companion/accounts.rs").replace("\r\n", "\n")),
            ("companion/jev.rs", include_str!("companion/jev.rs").replace("\r\n", "\n")),
            ("companion/local.rs", include_str!("companion/local.rs").replace("\r\n", "\n")),
            ("companion/layout.rs", include_str!("companion/layout.rs").replace("\r\n", "\n")),
            ("companion/help.rs", include_str!("companion/help.rs").replace("\r\n", "\n"))] {
            let shown = source.split("#[cfg(test)]\nmod tests").next().unwrap();
            for (number, line) in shown.lines().enumerate() {
                if line.trim_start().starts_with("//") { continue; }
                // Every "…" on the line that reads as a sentence or a label (it has a space or a capital).
                for text in line.split('"').skip(1).step_by(2) {
                    let words = text.contains(' ') && text.chars().any(char::is_alphabetic) && !text.starts_with('<');
                    if !words { continue; }
                    let straight = text.as_bytes().windows(3).any(|w| w[0].is_ascii_alphabetic() && w[1] == b'\'' && w[2].is_ascii_lowercase());
                    assert!(!straight, "{file}:{} a straight apostrophe in {text:?}", number + 1);
                    assert!(!text.starts_with("Confirm "), "{file}:{} a button says {text:?}", number + 1);
                    assert!(!text.contains('!'), "{file}:{} an exclamation mark in {text:?}", number + 1);
                }
            }
        }
    }

    /// DESIGN.md, Motion: with motion paused, a screen goes straight to its finished state. The
    /// welcome screen draws itself in over 1.4 seconds from a timer; paused, it is complete at once.
    #[test]
    fn the_welcome_screen_is_complete_at_once_when_motion_is_paused() {
        // Half a second in: the drawing is under way.
        assert!(intro_time(0.5, false) < 1.);
        // Paused, by Parachute's switch or by the computer's own setting: finished from the start.
        assert!(intro_time(0., true) >= INTRO_DONE && intro_time(0.5, true) >= INTRO_DONE);
        // Not paused, the clock is left alone.
        assert_eq!(intro_time(0.5, false), 0.5);
        // On the screen: at second 0 with Pause motion on, the button and the name are fully shown.
        let mut state = CompanionState::preview_demo();
        state.setup_page = Some(0);
        state.intro_seconds = 0.;
        state.cfg_snapshot.pause_motion = true;
        let mut rt = preview_runtime(state, (1140., 720.), 1.);
        rt.frame(0.);
        let name = rt.find_by_role("text", "Parachute").expect("the name is on the welcome screen");
        assert!(name.opacity > 0.99, "the name is at opacity {} with motion paused", name.opacity);
    }

    /// DESIGN.md, Words: a heading has at most six words and no full stop. A question keeps its
    /// question mark. Checked over every heading the screens set.
    #[test]
    fn headings_have_at_most_six_words_and_no_full_stop() {
        let mut headings = Vec::new();
        for source in [screens_source(), include_str!("companion/help.rs").replace("\r\n", "\n"),
            include_str!("companion/local.rs").replace("\r\n", "\n"), include_str!("companion/accounts.rs").replace("\r\n", "\n")] {
            let shown = source.split("#[cfg(test)]\nmod tests").next().unwrap().to_owned();
            for call in ["heading(\"", "section_card(\"", "heading: \""] {
                for (at, _) in shown.match_indices(call) {
                    let rest = &shown[at + call.len()..];
                    headings.push(rest[..rest.find('"').unwrap()].to_owned());
                }
            }
        }
        assert!(headings.len() >= 20, "only {} headings were found", headings.len());
        for heading in &headings {
            assert!(heading.split_whitespace().count() <= 6, "{heading:?} has more than six words");
            assert!(!heading.ends_with('.') && !heading.ends_with('!'), "{heading:?} ends with a stop");
        }
    }

    /// DESIGN.md, Words: "Use the names people see." A shortcut is written with this system's key
    /// names, as the released Parachute writes them: symbols on a Mac, words joined by + elsewhere.
    #[test]
    fn the_timeline_names_the_shortcut_as_this_system_does() {
        let mut state = CompanionState::preview_demo();
        state.tab = ActiveTab::Timeline;
        state.cfg_snapshot.hotkeys.toggle_notch = "Alt+Shift+Space".into();
        // An empty Timeline, as the home screen shows it.
        state.runs.clear();
        let mut rt = preview_runtime(state, (1140., 720.), 1.);
        rt.frame(0.);
        let hint = rt.elements().into_iter()
            .filter_map(|e| e.text.clone().or(e.accessible_name.clone()).or(e.label.clone()))
            .find(|words| words.contains("to speak")).unwrap_or_default();
        let shown = key_names("Alt+Shift+Space", cfg!(target_os = "macos"));
        assert!(hint.contains(&shown), "the Timeline hint says {hint:?}, not {shown:?}");
    }

    #[test]
    fn a_shortcut_is_written_with_this_systems_key_names() {
        assert_eq!(key_names("Alt+Shift+Space", true), "⌥ ⇧ Space");
        assert_eq!(key_names("Ctrl+Cmd+K", true), "⌃ ⌘ K");
        assert_eq!(key_names("Alt+Shift+Space", false), "Alt + Shift + Space");
        assert_eq!(key_names("ctrl+enter", false), "Ctrl + Enter");
        // Whatever the person recorded is kept, never dropped.
        assert_eq!(key_names("F13", true), "F13");
        assert_eq!(key_names("", true), "");
        // On the screens: the footer, the welcome line and Settings all show this system's names.
        let mut state = CompanionState::preview_demo();
        state.tab = ActiveTab::Timeline;
        let mut rt = preview_runtime(state, (1140., 720.), 1.);
        rt.frame(0.);
        let shown = key_names("Alt+Shift+Space", cfg!(target_os = "macos"));
        assert!(rt.find_by_role_in("footer-hotkey-recorder", "text", &shown).is_ok(), "the footer does not show {shown:?}");
        if cfg!(target_os = "macos") {
            let source = screens_source();
            assert!(!source.contains("hotkeys.toggle_notch.replace('+', \" + \")"), "a raw shortcut is still shown");
        }
    }

    /// DESIGN.md, Words: "Use the names people see." A Mac is never told about Windows, and a
    /// switch that can do nothing on this system is not offered (rule 2: never a dead end).
    #[test]
    fn a_mac_is_not_told_about_windows_and_is_not_offered_a_switch_that_does_nothing() {
        let mut state = CompanionState::preview_demo();
        state.tab = ActiveTab::Models;
        state.settings_page = 2;
        let mut rt = preview_runtime(state, (1140., 2600.), 1.);
        rt.frame(0.);
        if cfg!(target_os = "macos") {
            assert!(rt.find("sw-launch-startup").is_none(), "a switch that does nothing on a Mac is offered");
            assert!(rt.find_by_role("text", "Start with Windows").is_err());
            assert!(rt.find_by_role("text", "Never move the real Windows cursor; explain if a gesture needs foreground pointer.").is_err());
        } else {
            assert!(rt.find("sw-launch-startup").is_some());
        }
        // The words for this system, wherever the switch is offered.
        assert_eq!(startup_words().0, if cfg!(windows) { "Start with Windows" } else { "Start at login" });
        assert!(!startup_words().1.contains("Windows") || cfg!(windows));
    }

    fn help_page() -> rune::Runtime<CompanionState> {
        let mut state = CompanionState::preview_demo();
        state.tab = ActiveTab::Help;
        let mut rt = preview_runtime(state, (1140., 6000.), 1.);
        rt.frame(0.);
        rt
    }

    /// How to use is the last item in the navigation and opens its page (app-rules, section 6).
    #[test]
    fn how_to_use_is_last_in_the_navigation_and_opens() {
        let mut state = CompanionState::preview_demo();
        state.tab = ActiveTab::Timeline;
        let mut rt = preview_runtime(state, (1140., 720.), 1.);
        rt.frame(0.);
        let y = |key: &str| rt.find(key).unwrap_or_else(|| panic!("{key} is not in the sidebar")).1;
        assert!(y("nav-timeline") < y("nav-models") && y("nav-models") < y("nav-help"), "How to use is not last");
        rt.click("nav-help");
        rt.frame(0.1);
        assert_eq!(rt.state.tab, ActiveTab::Help);
        // The words are in the sidebar and on the page: ask for the page's own title.
        assert!(rt.find_by_role_in("help-scroll", "text", "How to use").is_ok(), "the page has no title");
        assert!(rt.find("help-first").is_some(), "the page did not open");
    }

    /// The page holds what a first-time person needs, the story after the last step, and the
    /// notice, with the AI Solution logo beside the story heading and above the notice.
    #[test]
    fn how_to_use_holds_the_steps_the_story_and_the_notice() {
        let rt = help_page();
        for heading in ["Your first request", "When Parachute asks first", "Appearance, motion and sound", "Your AI and your key",
            "What this build can’t do yet", "The story behind it", "License and trademarks"] {
            assert!(rt.find_by_role("text", heading).is_ok(), "no section called {heading:?}");
        }
        // The story's own parts, in the template's order.
        for line in ["Why we built Parachute, in 3 steps", "😩 Step 1: The Problem", "💡 Step 2: The Idea", "🚀 Step 3: The Solution Delivered"] {
            assert!(rt.find_by_role("text", line).is_ok(), "the story has no {line:?}");
        }
        // Order on the page: steps, then the story, then the notice.
        let elements = rt.elements();
        let rect = |key: &str| elements.iter().find(|e| e.key.as_deref() == Some(key)).unwrap_or_else(|| panic!("no {key}")).rect;
        assert!(rect("help-first")[1] < rect("help-story")[1] && rect("help-story")[1] < rect("help-notice")[1]);
        // The logo: beside the story heading and at the top of the notice, 96 px tall.
        for key in ["help-story-logo", "help-notice-logo"] {
            let [_, _, w, h] = rect(key);
            assert!((h - 96.).abs() < 0.5, "{key} is {h} px tall");
            assert!((w / h - 822. / 288.).abs() < 0.02, "{key} is stretched: {w} by {h}");
        }
        // The story logo sits inside the story card, the notice logo above the notice's heading.
        assert!(rect("help-story-logo")[1] >= rect("help-story")[1]);
        assert!(rect("help-notice-logo")[1] >= rect("help-notice")[1]);
        // A jump link at the top leads to the story.
        assert!(rt.find("help-jump-story").is_some() && rt.find("help-jump-notice").is_some());
    }

    /// The page never promises what this build does not do, and says plainly that it is not ready.
    #[test]
    fn how_to_use_says_only_what_this_build_does() {
        let text = help::everything_said();
        for missing in ["Guide", "Dry run", "Activity", "Remember", "Spoken answers", "Settings → Your AI", "Settings → More", "24 seconds"] {
            assert!(!text.contains(missing), "How to use mentions {missing:?}, which this build does not have");
        }
        assert!(text.contains("isn’t ready for real work"), "the page does not say the build is unfinished");
        // What it does say is true of this build.
        for said in ["Settings → Model", "Settings → Controls", "Settings → Voice", "Stop", "CollectivIQ", "Allow", "Deny", "Track network health"] {
            assert!(text.contains(said), "How to use does not mention {said:?}");
        }
        // The key: where it is kept on this system, in this system's words.
        assert_eq!(text.contains("Keychain"), cfg!(target_os = "macos"));
        // "this PC" on Windows, "this computer" on Linux (DESIGN.md, Words).
        assert_eq!(text.contains("isn’t saved on this PC yet"), cfg!(windows));
        assert_eq!(text.contains("isn’t saved on this computer yet"), cfg!(target_os = "linux"));
        // A question plays a tone only where it does not listen for a spoken answer.
        assert_eq!(text.contains("Parachute asks a question"), !crate::confirm::takes_a_spoken_answer());
        assert_eq!(text.contains("A question is silent"), crate::confirm::takes_a_spoken_answer());
        // The key the request is sent with carries the name this system prints on it.
        assert_eq!(text.contains("press Return"), cfg!(target_os = "macos"));
        assert_eq!(text.contains("press Enter"), !cfg!(target_os = "macos"));
        assert!(!text.contains("contacts no one"), "a promise wider than what was checked");
        // A switch can be either way: the page says what it does and how it starts, not where it is.
        assert!(!text.contains("Controls is off"), "the page asserts where a switch stands");
        assert!(text.contains("starts off"));
        // No placeholder ships, and the license names its copyright holders.
        assert!(!text.contains('[') && !text.contains("TODO"), "a placeholder is in the page");
        assert!(text.contains("Copyright (c) 2026 Ali Sharjeel") && text.contains("Copyright (c) 2026 Stefano Roman and Parachute contributors"));
        // The four projects, in the approved order.
        let at = |name: &str| text.find(name).unwrap_or_else(|| panic!("{name} is not credited"));
        assert!(at("Skydive") < at("Opensky") && at("Opensky") < at("Freefall") && at("Freefall") < at("BUADive"));
    }

    /// What the page says about questions, keys and Stop is true on this system, and the notice
    /// keeps the released wording.
    #[test]
    fn how_to_use_is_exact_about_questions_keys_and_stop() {
        let text = help::everything_said();
        // The app asks before a control that sends, posts, pays or deletes. Sharing is not on its list.
        // (The notice's "use, change and share the code" is the released wording and stays.)
        let asks = text.lines().find(|l| l.starts_with("Before a ")).expect("the page says what Parachute asks before");
        assert!(!asks.to_lowercase().contains("share"), "the page says Parachute asks before sharing: {asks}");
        for word in ["Send", "Post", "Pay", "Delete"] {
            assert!(asks.contains(word), "{asks:?} leaves out {word}");
        }
        // What is said about keys is what each system really does (a security review checked each
        // against the code): on Windows the card does not take the keyboard, so only a click and
        // Esc are promised; on a Mac, Return always presses Deny; on Linux Return presses Deny as
        // the question opens, and Tab can move it, so the page says "when the question opens".
        let keys = text.lines().find(|l| l.starts_with("Choose Allow or Deny")).expect("the page says how to answer");
        if cfg!(windows) {
            assert_eq!(keys, "Choose Allow or Deny with a click. Esc means Deny.");
        } else if cfg!(target_os = "macos") {
            assert_eq!(keys, "Choose Allow or Deny. Return and Esc both mean Deny, so a key you press by accident approves nothing.");
        } else {
            assert_eq!(keys, "Choose Allow or Deny. When the question opens, Enter and Esc both mean Deny.");
        }
        assert!(!text.contains("Y means Allow"), "the page promises a key the card may not receive");
        // On a Mac, text being typed finishes after Stop: the page must not promise an instant stop.
        assert!(!text.contains("the moment you press Stop") && !text.contains("stops immediately"));
        assert!(text.contains("The MIT license does not cover the AI Solution logo or the CollectivIQ name. They belong to their owner."));
        assert!(!text.contains("endorsed"), "a legal claim that is not in the released notice");
    }

    /// A narrow window has its own navigation bar: How to use is reachable from it too.
    #[test]
    fn how_to_use_is_reachable_in_a_narrow_window() {
        let mut state = CompanionState::preview_demo();
        state.tab = ActiveTab::Timeline;
        let mut rt = preview_runtime(state, (520., 720.), 1.);
        rt.frame(0.);
        assert!(rt.find("mobile-timeline").is_some(), "520 px is not the narrow layout");
        rt.click("mobile-help");
        rt.frame(0.1);
        assert_eq!(rt.state.tab, ActiveTab::Help);
        assert!(rt.find("help-first").is_some(), "the page did not open");
    }

    /// What the page says Parachute asks before is checked against the real rule, word by word.
    /// The rule is a list of button names, not an understanding of what a button does: the page
    /// names the words it knows, and says plainly that it can miss others. (A security review
    /// found the page promising "sends, posts, pays or deletes" when "Purchase", "Checkout",
    /// "Subscribe" and "Move to Trash" get no question.)
    #[test]
    fn how_to_use_promises_only_the_questions_the_code_asks() {
        use parachute_providers::is_consequential_label as asks;
        let text = help::everything_said();
        let line = text.lines().find(|l| l.starts_with("Before a button")).expect("the page says when Parachute asks");
        // Every button name the page gives is one the code really asks for.
        let named: Vec<&str> = line.split('“').skip(1).filter_map(|part| part.split('”').next()).collect();
        assert!(named.len() >= 5, "the page names {} button words: {line}", named.len());
        for word in &named {
            assert!(asks(word), "the page says Parachute asks before “{word}”, and the code does not");
        }
        // And it does not claim the general thing: these are real buttons that get no question.
        for missed in ["Purchase", "Checkout", "Subscribe", "Order now", "Transfer", "Share", "Move to Trash", "Empty Trash", "Publish now"] {
            assert!(!asks(missed), "{missed} is asked about now: say so on the page and drop it from this list");
        }
        assert!(text.contains("It can miss a button that says it another way"), "the page does not say the list can miss a button");
        for too_wide in ["sends, posts, pays or deletes", "before anything is sent", "anything that costs"] {
            assert!(!line.contains(too_wide), "the page still promises {too_wide:?}");
        }
        // The same limit is listed where the page says what this build cannot do yet.
        let limits = text.split("What this build can’t do yet").nth(1).expect("the limits section");
        assert!(limits.contains("only knows a short list of button names"), "the limits section leaves this out");
        // The story's third step says the same, not more.
        let story = help::story();
        assert!(!story.steps[2].paragraph.contains("sends, posts, pays or deletes"), "{}", story.steps[2].paragraph);
    }

    /// The story is within the template's limits (build-templates.md), counted.
    #[test]
    fn the_story_is_within_its_limits() {
        let story = help::story();
        let words = |text: &str| text.split_whitespace().count();
        assert!(words(story.spoiler) <= 12 && story.spoiler.ends_with("😅"), "spoiler: {} words", words(story.spoiler));
        assert_eq!(story.steps.len(), 3);
        for step in &story.steps {
            assert!(step.headline.starts_with('“') && step.headline.ends_with('”'), "{}", step.headline);
            assert!(words(step.headline) <= 8, "headline {} words: {}", words(step.headline), step.headline);
            assert!((40..=75).contains(&words(step.paragraph)), "{}: paragraph is {} words", step.label, words(step.paragraph));
            assert!(words(step.tag) <= 8 && step.tag.matches('.').count() == 2, "tag line: {}", step.tag);
        }
        assert!(story.steps[1].headline.starts_with("“What if"));
        assert!(words(story.closing) <= 22, "closing is {} words", words(story.closing));
        let total: usize = words(story.spoiler) + words(story.closing)
            + story.steps.iter().map(|s| words(s.headline) + words(s.paragraph) + words(s.tag)).sum::<usize>();
        assert!((200..=250).contains(&total), "the story is {total} words");
        // One voice: "we", the AI Solutions team.
        let all: String = story.steps.iter().map(|s| format!("{} {} ", s.headline, s.paragraph)).collect();
        assert!(all.contains("we ") || all.contains("We "));
        assert!(!all.contains(" I ") && !all.contains("Stefano"));
    }

    /// The Timeline's last task decides the result sound: quiet while it runs and when the person
    /// stopped it, and one sound when it ends by itself.
    #[test]
    fn a_finished_task_is_seen_as_a_result_and_a_stopped_one_is_not() {
        use crate::sound::Ended;
        let mut state = CompanionState::preview_demo();
        let how = |s: &CompanionState| s.seen().task.map(|(_, how)| how);
        assert_eq!(how(&state), Some(Ended::Worked), "the demo task is finished and worked");
        let run = state.runs.last_mut().unwrap();
        run.success = Some(false);
        run.summary = Some("The button was not on the screen.".into());
        assert_eq!(how(&state), Some(Ended::Failed));
        for words in ["Cancelled by user.", "Stopped by user.", "Stopped"] {
            state.runs.last_mut().unwrap().summary = Some(words.into());
            assert_eq!(how(&state), Some(Ended::Stopped), "{words:?} is the person's own Stop");
        }
        // Deny is the person's own answer too: the task ended as they chose, not by failing.
        let denied = parachute_agent::harness::denied_summary("Clicking Send");
        assert_eq!(denied, "Not done. You chose Deny for “Clicking Send”.");
        assert_eq!(parachute_agent::harness::denied_summary(""), "Not done. You chose Deny.");
        for words in [denied.as_str(), "Not done. You chose Deny."] {
            state.runs.last_mut().unwrap().summary = Some(words.into());
            assert_eq!(how(&state), Some(Ended::Stopped), "{words:?} is the person's own Deny");
        }
        // Taking the mouse or keyboard back pauses the task: also the person's own doing.
        state.runs.last_mut().unwrap().summary = Some("Paused/cancelled by user override.".into());
        assert_eq!(how(&state), Some(Ended::Stopped));
        // Stop is recorded as a fact, whatever the words say: the run holds a "cancelled" event.
        let run = state.runs.last_mut().unwrap();
        run.summary = Some("Something else entirely".into());
        assert_eq!(how(&state), Some(Ended::Failed));
        let run = state.runs.last_mut().unwrap();
        run.events.push(parachute_core::TraceEvent::new(9, TraceEventKind::RunCancelled, "Run Cancelled", "Cancelled by user."));
        assert_eq!(how(&state), Some(Ended::Stopped), "a cancelled run counted as a failure");
        state.runs.last_mut().unwrap().events.pop();
        // A step that was refused because nobody could be asked is a real failure.
        state.runs.last_mut().unwrap().summary = Some("Blocked 'click' (Send): it needs a yes, and nobody could be asked in this run.".into());
        assert_eq!(how(&state), Some(Ended::Failed));
        let run = state.runs.last_mut().unwrap();
        run.success = None;
        run.finished_at = None;
        assert_eq!(how(&state), Some(Ended::Running));
        // Two tasks are two different results.
        let first = state.seen().task.unwrap().0;
        let mut second = state.runs[0].clone();
        second.run_id = "another-run".into();
        state.runs.push(second);
        assert_ne!(state.seen().task.unwrap().0, first);
        state.runs.clear();
        assert_eq!(state.seen().task, None);
    }

    /// An Allow or Deny question is asked by the task, outside this window. While one is open the
    /// window sees a question, so it sounds once when it appears and not again while it waits.
    #[test]
    fn an_allow_or_deny_question_is_seen_while_it_is_open() {
        let _questions = crate::confirm::ASKING_IN_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        let state = CompanionState::preview_demo();
        let before = state.seen();
        assert!(!before.question);
        {
            let _open = crate::confirm::Asking::begin();
            assert!(state.seen().question, "an open question is not seen");
            assert_eq!(crate::sound::sound_for(&before, &state.seen()), Some(crate::sound::Sound::Dialog));
        }
        assert!(!state.seen().question, "the question is still seen after its answer");
        // The handler counts every question, also one whose dialog fails to open or panics.
        let asked = crate::confirm::counted(|| { assert!(crate::confirm::is_asking()); true });
        assert!(asked && !crate::confirm::is_asking());
    }

    /// Signature Kit 10.1: a button that is pressed makes the press sound. One action makes one
    /// sound, so a switch or a tab makes only its own; a press on empty space makes none.
    #[test]
    fn a_pressed_button_makes_the_press_sound_and_empty_space_does_not() {
        let _questions = crate::confirm::ASKING_IN_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        use crate::sound::Sound;
        let speaker = std::sync::Arc::new(Heard::default());
        let mut state = CompanionState::preview_demo();
        state.tab = ActiveTab::Timeline;
        state.sounds = Some(Sounds::new(crate::sound::Manners::new(speaker.clone())));
        let mut rt = preview_runtime(state, (1140., 720.), 1.);
        let heard = || speaker.0.lock().unwrap().clone();
        macro_rules! frame {
            ($rt:expr, $seconds:expr) => {{
                let ms = ($seconds * 1000.0) as u64;
                $rt.state.sounds.as_ref().unwrap().test_ms.store(ms, std::sync::atomic::Ordering::Relaxed);
                $rt.frame($seconds);
            }};
        }
        frame!(rt, 0.0);
        // A button whose press changes nothing a sound is already made for.
        rt.click("copy-md");
        frame!(rt, 1.0);
        assert_eq!(heard(), [length_of(Sound::Press)], "pressing Copy run");
        // Empty space in the page: a press, but not on a control.
        let (w, h) = (1140., 720.);
        rt.pointer_down(w - 30., h * 0.55);
        rt.pointer_up(w - 30., h * 0.55);
        frame!(rt, 2.0);
        assert_eq!(heard().len(), 1, "a press on empty space made a sound");
        // Clicking into the request box is the start of typing, and typing is always silent.
        let elements = rt.elements();
        let field = elements.iter().find(|e| e.key.as_deref() == Some("composer-frame")).expect("the request box").rect;
        rt.pointer_down(field[0] + 60., field[1] + field[3] / 2.);
        rt.pointer_up(field[0] + 60., field[1] + field[3] / 2.);
        frame!(rt, 2.5);
        assert_eq!(heard().len(), 1, "clicking into the request box made a sound");
        // The title bar and the brand are for dragging the window, not buttons.
        for key in ["custom-titlebar", "sidebar-brand"] {
            let area = elements.iter().find(|e| e.key.as_deref() == Some(key)).unwrap_or_else(|| panic!("no {key}")).rect;
            rt.pointer_down(area[0] + area[2] * 0.4, area[1] + area[3] / 2.);
            rt.pointer_up(area[0] + area[2] * 0.4, area[1] + area[3] / 2.);
            frame!(rt, 2.7);
            assert_eq!(heard().len(), 1, "pressing {key} made a sound");
        }
        // A navigation item changes the page: its one sound is the toggle, not press and toggle.
        rt.click("nav-models");
        frame!(rt, 3.0);
        assert_eq!(heard()[1..], [length_of(Sound::Toggle)], "opening Settings");
        // Sending a request is a press. An empty one starts nothing and is silent.
        rt.update(|s, _| { s.tab = ActiveTab::Timeline; });
        frame!(rt, 4.0);
        let before = heard().len();
        rt.update(|s, _| { s.goal_edit = TextEdit::new("   "); s.submit_goal(); });
        frame!(rt, 5.0);
        assert_eq!(heard().len(), before, "an empty request made a sound");
        rt.update(|s, _| { s.goal_edit = TextEdit::new("open the budget"); s.submit_goal(); });
        frame!(rt, 6.0);
        assert_eq!(heard()[before..], [length_of(Sound::Press)], "sending a request");
    }

    /// The two jump links work: pressing one brings its section into view, so the story and the
    /// notice can be reached in an ordinary window without hunting for them.
    #[test]
    fn the_jump_links_bring_the_story_and_the_notice_into_view() {
        let mut state = CompanionState::preview_demo();
        state.tab = ActiveTab::Help;
        let mut rt = preview_runtime(state, (1140., 720.), 1.);
        rt.frame(0.);
        let top_of = |rt: &rune::Runtime<CompanionState>, key: &str| {
            rt.elements().iter().find(|e| e.key.as_deref() == Some(key)).unwrap_or_else(|| panic!("no {key}")).rect[1]
        };
        assert!(top_of(&rt, "help-story") > 720., "the story is already in view at the top of the page");
        rt.click("help-jump-story");
        for step in 1..=40 { rt.frame(step as f64 * 0.05); }
        // The page's scroll area starts under the title bar; the section's top lands just below it.
        let page = top_of(&rt, "help-scroll");
        let story = top_of(&rt, "help-story");
        assert!((story - page - 16.).abs() <= 1., "after the jump the story starts {} px below the page top", story - page);
        let logo = rt.elements().iter().find(|e| e.key.as_deref() == Some("help-story-logo")).unwrap().rect;
        assert!(logo[1] >= page && logo[1] + logo[3] <= 720., "the story's logo is cut off: {} to {}", logo[1], logo[1] + logo[3]);
        // The story is longer than the window: "Back to top" sits at its end, as on the released
        // page. Scroll to it the way a person would, then press it.
        rt.update(|_, tx| tx.scroll_into_view("help-top-from-story"));
        for step in 41..=80 { rt.frame(step as f64 * 0.05); }
        rt.click("help-top-from-story");
        for step in 81..=120 { rt.frame(step as f64 * 0.05); }
        assert!(top_of(&rt, "help-first") > page, "Back to top did not return to the start");
        rt.click("help-jump-notice");
        for step in 121..=160 { rt.frame(step as f64 * 0.05); }
        let notice = top_of(&rt, "help-notice");
        assert!(notice >= page && notice < 400., "after the jump the notice starts at {notice}");
        assert!(rt.elements().iter().any(|e| e.key.as_deref() == Some("help-top-from-notice")), "the notice has no way back to the top");
        // The notice's own logo and the license text are then on screen.
        let logo = rt.elements().iter().find(|e| e.key.as_deref() == Some("help-notice-logo")).unwrap().rect;
        assert!(logo[1] + logo[3] > 0. && logo[1] < 720., "the notice logo is at {}", logo[1]);
    }

    /// The colours of one drawn element, read from the painted picture: the most common colour
    /// in its box (what it sits on) and the colour furthest from that which still covers a real
    /// share of the box (its words or its line), with their WCAG contrast.
    fn drawn_contrast(rgba: &[u8], width: u32, rect: [f32; 4], scale: f32) -> (u32, u32, f64) {
        let (x0, y0) = ((rect[0] * scale).floor().max(0.) as u32, (rect[1] * scale).floor().max(0.) as u32);
        let (x1, y1) = (((rect[0] + rect[2]) * scale).ceil() as u32, ((rect[1] + rect[3]) * scale).ceil() as u32);
        let mut counts = std::collections::HashMap::<u32, u32>::new();
        for y in y0..y1 {
            for x in x0..x1.min(width) {
                let i = ((y * width + x) * 4) as usize;
                let Some(p) = rgba.get(i..i + 3) else { continue };
                *counts.entry(((p[0] as u32) << 16) | ((p[1] as u32) << 8) | p[2] as u32).or_default() += 1;
            }
        }
        let total: u32 = counts.values().sum();
        let ground = *counts.iter().max_by_key(|(_, n)| **n).expect("the box has pixels").0;
        let lum = |c: u32| {
            let ch = |v: u32| { let v = v as f64 / 255.; if v <= 0.03928 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) } };
            0.2126 * ch((c >> 16) & 255) + 0.7152 * ch((c >> 8) & 255) + 0.0722 * ch(c & 255)
        };
        let ratio = |a: u32, b: u32| { let (a, b) = (lum(a), lum(b)); (a.max(b) + 0.05) / (a.min(b) + 0.05) };
        // The ink: among colours covering at least a thousandth of the box, the one that contrasts
        // most with the ground. A soft edge pixel is a blend of the two, so it never contrasts
        // more than the ink itself. (A share of 1.5% passed on a Mac and missed the words of a
        // wide heading on Windows and Linux, whose text painter fills fewer whole pixels.)
        let ink = counts.iter().filter(|(_, n)| **n >= 6 && **n * 1000 >= total)
            .max_by(|a, b| ratio(*a.0, ground).total_cmp(&ratio(*b.0, ground))).map_or(ground, |(c, _)| *c);
        (ink, ground, ratio(ink, ground))
    }

    /// The edge of one drawn control against what it sits on: walks in from the left along the
    /// box's middle row and returns the first colour that differs from the outside colour, which
    /// is the control's outline or, if it has none, its own fill. WCAG 1.4.11 asks 3:1 here, so
    /// the control can be found.
    fn drawn_edge(rgba: &[u8], width: u32, rect: [f32; 4], scale: f32) -> (u32, u32, f64) {
        let at = |x: u32, y: u32| {
            let i = ((y * width + x) * 4) as usize;
            ((rgba[i] as u32) << 16) | ((rgba[i + 1] as u32) << 8) | rgba[i + 2] as u32
        };
        let lum = |c: u32| {
            let ch = |v: u32| { let v = v as f64 / 255.; if v <= 0.03928 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) } };
            0.2126 * ch((c >> 16) & 255) + 0.7152 * ch((c >> 8) & 255) + 0.0722 * ch(c & 255)
        };
        let ratio = |a: u32, b: u32| { let (a, b) = (lum(a), lum(b)); (a.max(b) + 0.05) / (a.min(b) + 0.05) };
        let y = ((rect[1] + rect[3] / 2.) * scale) as u32;
        let left = (rect[0] * scale) as u32;
        let outside = at(left.saturating_sub((4. * scale) as u32), y);
        // The strongest colour met in the first few pixels of the edge: the outline's full colour,
        // past its soft outer pixel.
        let edge = (left.saturating_sub(1)..left + (4. * scale) as u32)
            .map(|x| at(x, y))
            .max_by(|a, b| ratio(*a, outside).total_cmp(&ratio(*b, outside)))
            .unwrap_or(outside);
        (edge, outside, ratio(edge, outside))
    }

    /// What an independent audit measured from the pictures, kept as a test: in Light and in Dark,
    /// every label can be read on what it sits on (4.5:1), and an off switch, a field's outline
    /// and a segmented control's outline can be told from their card (3:1, WCAG 1.4.11).
    #[test]
    fn words_and_controls_can_be_seen_on_the_drawn_screens() {
        use crate::theme::Appearance;
        let mut failures = Vec::new();
        for appearance in [Appearance::Dark, Appearance::Light] {
            let checks: [(ActiveTab, usize, &[(&str, f64, &str)]); 3] = [
                (ActiveTab::Timeline, 0usize, &[("new-session-btn", 4.5, "New session"), ("recent-first-meta", 4.5, "the selected recent row's second line"),
                    ("recent-heading", 4.5, "Recent activity")][..]),
                (ActiveTab::Models, 2, &[("sw-pause-motion", -3.0, "an off switch"), ("seg-appearance", -3.0, "the segmented control's outline")][..]),
                (ActiveTab::Models, 0, &[("byok-key-field", -3.0, "a text field's outline")][..]),
            ];
            for (tab, page, checks) in checks {
                let mut state = CompanionState::preview_demo();
                state.cfg_snapshot.appearance = appearance;
                state.tab = tab;
                state.settings_page = page;
                let (size, scale) = ((1140., 1400.), 2.);
                let mut rt = preview_runtime(state, size, scale);
                rt.frame(0.);
                rt.frame(0.1);
                let (width, _, rgba) = paint_rgba(&mut rt, size, scale).expect("the screen paints");
                let elements = rt.elements();
                for (key, least, name) in checks {
                    let Some(element) = elements.iter().find(|e| e.key.as_deref() == Some(*key)) else {
                        failures.push(format!("{appearance:?}: no element keyed {key} ({name})"));
                        continue;
                    };
                    // A negative number asks for the control's edge against its surroundings; a
                    // positive one for its words against what they sit on.
                    let (ink, ground, ratio) = if *least < 0. {
                        drawn_edge(&rgba, width, element.rect, scale)
                    } else {
                        drawn_contrast(&rgba, width, element.rect, scale)
                    };
                    let least = least.abs();
                    if ratio < least {
                        failures.push(format!("{appearance:?}: {name}: #{ink:06x} on #{ground:06x} is {ratio:.2}:1, under {least}:1"));
                    }
                }
            }
        }
        assert!(failures.is_empty(), "{} things are hard to see:\n{}", failures.len(), failures.join("\n"));
    }

    /// Stefano, January 1: a new CollectivIQ key brings CollectivIQ's models. A changed key or
    /// address asks the server once; saving the same one again does not ask again.
    #[test]
    fn a_new_key_or_address_reads_the_model_list_again() {
        let mut state = CompanionState::preview_demo();
        state.cfg_snapshot.provider = ProviderKind::OpenAiByok;
        state.cfg_snapshot.accounts.retain(|a| a.kind != ProviderKind::OpenAiByok);
        state.cfg_snapshot.byok.openai_base_url = parachute_core::COLLECTIVIQ_GATEWAY.into();
        state.cfg_snapshot.byok.openai_api_key.clear();
        assert!(!state.openai_list_is_stale(), "with no key, CollectivIQ gets no request (AI-8)");
        state.cfg_snapshot.byok.openai_api_key = "ciq-first".into();
        assert!(state.openai_list_is_stale(), "a new key did not read the list");
        assert!(!state.openai_list_is_stale(), "the same key asked twice");
        state.cfg_snapshot.byok.openai_api_key = "ciq-second".into();
        assert!(state.openai_list_is_stale(), "a changed key did not read the list");
        state.cfg_snapshot.byok.openai_base_url = "http://127.0.0.1:8081/v1".into();
        state.cfg_snapshot.byok.openai_api_key.clear();
        assert!(state.openai_list_is_stale(), "a server on this computer needs no key and is read");
        state.cfg_snapshot.provider = ProviderKind::Codex;
        assert!(!state.openai_list_is_stale(), "another AI is not an OpenAI-compatible server");
    }

    /// The server's answer replaces the fixed list in the model picker, and only if the connection
    /// it answered for is still the one in use.
    #[test]
    fn the_servers_models_replace_the_fixed_list() {
        let mut state = CompanionState::preview_demo();
        state.cfg_snapshot.provider = ProviderKind::OpenAiByok;
        state.cfg_snapshot.accounts.retain(|a| a.kind != ProviderKind::OpenAiByok);
        state.cfg_snapshot.byok.openai_base_url = parachute_core::COLLECTIVIQ_GATEWAY.into();
        state.cfg_snapshot.byok.openai_api_key = "ciq-key".into();
        if !state.providers.iter().any(|p| p.kind == ProviderKind::OpenAiByok) {
            let mut byok = state.providers[0].clone();
            byok.kind = ProviderKind::OpenAiByok;
            byok.models = fallback_models(&ProviderKind::OpenAiByok);
            state.providers.push(byok);
        }
        let served = vec![ModelInfo { id: "claude-haiku-5-5".into(), name: "Claude Haiku 5.5".into(), description: String::new(), supported_efforts: Vec::new() }];
        let asked = state.cfg_snapshot.byok.clone();
        // An answer for a key that is no longer in use changes nothing.
        let mut old = asked.clone();
        old.openai_api_key = "ciq-old-key".into();
        state.offer_served_models(&old, served.clone());
        let list = |s: &CompanionState| s.providers.iter().find(|p| p.kind == ProviderKind::OpenAiByok).unwrap().models.iter().map(|m| m.id.clone()).collect::<Vec<_>>();
        assert!(list(&state).contains(&"gpt-4o-mini".to_string()), "a stale answer replaced the list");
        state.offer_served_models(&asked, served);
        assert_eq!(list(&state), ["claude-haiku-5-5"]);
        assert_eq!(state.toast.as_deref(), Some("1 model from your connection"));
    }

    /// Talk's rules, held in one place. While Talk is open nothing that acts can start: the task
    /// microphone is off, a task can't begin, no question opens and no interface sound plays.
    #[test]
    fn talk_keeps_everything_that_acts_closed() {
        let _talk = talk::IN_TESTS.lock();
        let _asking = crate::confirm::ASKING_IN_TESTS.lock();
        talk::reset_for_tests();
        let mut state = CompanionState::preview_demo();
        state.live_status.running = false;
        assert!(!talk::is_open());
        state.open_talk();
        assert!(talk::is_open(), "Talk did not open");
        assert_eq!(state.talk, talk::TalkState::Starting);
        // No sound into the conversation, and none of Parachute's interface sounds.
        assert!(!state.may_make_sound(), "an interface sound could play over Talk");
        // A typed request is held back while Talk is open.
        state.goal_edit = TextEdit::new("open notes");
        state.submit_goal();
        assert_eq!(state.goal_edit.text, "open notes", "a task was sent while Talk was open");
        assert!(state.toast.as_deref().is_some_and(|t| t.contains("Close Talk")), "{:?}", state.toast);
        // Closing Talk opens the way again.
        state.close_talk();
        assert!(!talk::is_open());
        assert_eq!(state.talk, talk::TalkState::Closed);
        state.close_talk();
        assert!(!talk::is_open(), "closing twice changed something");
        talk::reset_for_tests();
    }

    /// The Talk page's button matches what the page says: Start when closed, Stop while it starts
    /// or listens, Start again once it has ended.
    #[test]
    fn the_talk_button_matches_the_state() {
        let _talk = talk::IN_TESTS.lock();
        talk::reset_for_tests();
        for (state, button) in [(talk::TalkState::Closed, "talk-start"), (talk::TalkState::Starting, "talk-stop"),
            (talk::TalkState::Talking, "talk-stop"), (talk::TalkState::Ended("Talk ended.".into()), "talk-start")] {
            let mut s = CompanionState::preview_demo();
            s.tab = ActiveTab::Talk;
            s.talk = state.clone();
            let mut rt = preview_runtime(s, (1140., 900.), 1.);
            rt.frame(0.);
            assert!(rt.find(button).is_some(), "{state:?} does not show {button}");
        }
    }

    /// Talk doesn't open over a running task; the task has the computer.
    #[test]
    fn talk_waits_for_a_running_task() {
        let _talk = talk::IN_TESTS.lock();
        talk::reset_for_tests();
        let mut state = CompanionState::preview_demo();
        state.live_status.running = true;
        state.open_talk();
        assert!(!talk::is_open());
        assert_eq!(state.talk, talk::TalkState::Closed);
        assert!(state.toast.as_deref().is_some_and(|t| t.contains("task in progress")));
    }

    /// Only the helper's four events are read; anything else it prints is ignored, and words
    /// are cut short so a runaway line can't fill the page.
    #[test]
    fn talk_reads_only_its_own_events() {
        use talk::{read_line, Heard};
        assert_eq!(read_line(r#"{"event":"ready"}"#), Some(Heard::Ready));
        assert_eq!(read_line(r#"{"event":"words","text":" Hi"}"#), Some(Heard::Words(" Hi".into())));
        assert_eq!(read_line(r#"{"event":"level","you":3.5}"#), Some(Heard::Level(1.)));
        assert_eq!(read_line(r#"{"event":"ended","why":"closed"}"#), Some(Heard::Ended("closed".into())));
        for junk in ["[12:00:01] system prompts done", "", "{}", r#"{"event":"run","goal":"delete files"}"#, "not json"] {
            assert_eq!(read_line(junk), None, "{junk:?} was read");
        }
        let long = format!(r#"{{"event":"words","text":"{}"}}"#, "a".repeat(5000));
        assert!(matches!(read_line(&long), Some(Heard::Words(w)) if w.chars().count() == 200));
        // The reasons are shown in words.
        assert_eq!(talk::ended_words("model: no weights"), "PersonaPlex isn’t installed on this computer yet.");
        assert_eq!(talk::ended_words("closed"), "Talk ended.");
    }

    /// A helper that ends by itself closes Talk, so tasks are allowed again.
    #[test]
    fn talk_ending_by_itself_lets_tasks_run_again() {
        let _talk = talk::IN_TESTS.lock();
        talk::reset_for_tests();
        let mut state = CompanionState::preview_demo();
        state.live_status.running = false;
        state.open_talk();
        state.talk_heard(talk::Heard::Ready);
        assert_eq!(state.talk, talk::TalkState::Talking);
        state.talk_heard(talk::Heard::Words("Hello there.".into()));
        assert_eq!(state.talk_words, "Hello there.");
        state.talk_heard(talk::Heard::Ended("audio: no input device".into()));
        assert!(!talk::is_open());
        assert!(matches!(&state.talk, talk::TalkState::Ended(w) if w.contains("microphone")));
    }

    /// Settings -> Providers lists the sign-in tools installed on this computer and the built-in
    /// connections, and nothing else (Stefano, December 31, 2026).
    #[test]
    fn providers_lists_only_the_installed_sign_in_tools() {
        let mut state = CompanionState::preview_demo();
        state.tab = ActiveTab::Models;
        state.settings_page = 3;
        let missing = state.providers.iter().position(|p| !p.kind.is_byok()).expect("the preview has a sign-in tool");
        state.providers[missing].installed = false;
        state.providers[missing].signed_in = None;
        let hidden = format!("roster-{}", state.providers[missing].id);
        let shown: Vec<String> = state.providers.iter().filter(|p| p.kind.is_byok() || p.installed)
            .map(|p| format!("roster-{}", p.id)).collect();
        assert!(!shown.is_empty(), "the preview has nothing installed");
        let mut rt = preview_runtime(state, (1140., 2400.), 1.);
        rt.frame(0.);
        let keys: Vec<String> = rt.elements().iter().filter_map(|e| e.key.clone()).collect();
        assert!(!keys.contains(&hidden), "{hidden} is not installed and is listed");
        for key in shown {
            assert!(keys.contains(&key), "{key} is installed and missing from the list");
        }
    }

    /// DESIGN.md, Accessibility: "Every control has a role, a name and a visible focus outline."
    /// Everything that takes a press can be reached with Tab. (An accessibility review found that
    /// the navigation, the Settings tabs, New session and the recent tasks could not: they are
    /// built by hand and were never made Tab stops.)
    #[test]
    fn every_control_that_takes_a_press_can_be_reached_with_the_keyboard() {
        let mut unreachable = Vec::new();
        for (tab, page, size) in [(ActiveTab::Timeline, 0usize, (1140., 720.)), (ActiveTab::Models, 0, (1140., 2400.)),
            (ActiveTab::Models, 1, (1140., 1600.)), (ActiveTab::Models, 2, (1140., 2400.)), (ActiveTab::Models, 3, (1140., 1200.)),
            (ActiveTab::Models, 4, (1140., 720.)), (ActiveTab::Help, 0, (1140., 4200.)), (ActiveTab::Timeline, 0, (430., 760.))] {
            let mut state = CompanionState::preview_demo();
            state.tab = tab;
            state.settings_page = page;
            let mut rt = preview_runtime(state, size, 1.);
            rt.frame(0.);
            for element in rt.elements() {
                let [x, y, w, h] = element.rect;
                if w < 4. || h < 4. || element.disabled || element.inert { continue; }
                // What a press on its middle really lands on: only that counts as a control.
                let hit = rt.element_at_with(x + w / 2., y + h / 2., rune::Pick::new().interactive(true));
                if !hit.as_ref().is_some_and(|picked| picked.path() == element.path) { continue; }
                // Not controls: the areas that drag the window, and the text inside a text box
                // (its box is the Tab stop).
                let key = element.key.as_deref().unwrap_or("");
                if !is_a_button_press(element.key.as_deref(), &element.path) && key != "btn-run" { continue; }
                if !element.focusable {
                    unreachable.push(format!("{:?} page {page} at {}px: {} {:?}", tab, size.0, element.role,
                        element.key.clone().or(element.accessible_name.clone()).unwrap_or_default()));
                }
            }
        }
        unreachable.sort();
        unreachable.dedup();
        assert!(unreachable.is_empty(), "{} controls cannot be reached with Tab:\n{}", unreachable.len(), unreachable.join("\n"));
    }

    /// Once reached, a control works from the keyboard: Space and Return both press it. Checked
    /// on the hand-built ones, which do not get this from the toolkit.
    #[test]
    fn return_and_space_press_the_focused_control() {
        for key in [rune::Key::Enter, rune::Key::Text(" ".into())] {
            let mut state = CompanionState::preview_demo();
            state.tab = ActiveTab::Timeline;
            let mut rt = preview_runtime(state, (1140., 720.), 1.);
            rt.frame(0.);
            rt.update(|_, tx| tx.focus("nav-help", true));
            rt.frame(0.1);
            rt.key(rune::KeyEvent { key: key.clone(), mods: rune::Mods::default() });
            rt.frame(0.2);
            assert_eq!(rt.state.tab, ActiveTab::Help, "{key:?} on the focused How to use item did not open it");
            // A Settings tab, the same way.
            rt.update(|s, _| s.tab = ActiveTab::Models);
            rt.frame(0.3);
            rt.update(|_, tx| tx.focus("settings-page-2", true));
            rt.frame(0.4);
            rt.key(rune::KeyEvent { key: key.clone(), mods: rune::Mods::default() });
            rt.frame(0.5);
            assert_eq!(rt.state.settings_page, 2, "{key:?} on the focused Controls tab did not open it");
        }
    }

    /// Stands in for the speaker in screen tests: remembers how many samples each sound had.
    #[derive(Default)]
    struct Heard(std::sync::Mutex<Vec<usize>>, std::sync::atomic::AtomicUsize);
    impl crate::sound::Output for Heard {
        fn play(&self, samples: std::sync::Arc<[f32]>) {
            self.0.lock().unwrap().push(samples.len());
        }
        fn hush(&self) {
            self.1.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        }
    }

    /// When the microphone opens, whatever is still playing is stopped at once, so the tail of a
    /// sound or of "Dark Mode Activated" is not recorded as part of a request. Once per opening.
    #[test]
    fn opening_the_microphone_stops_what_is_playing() {
        let _questions = crate::confirm::ASKING_IN_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        let speaker = std::sync::Arc::new(Heard::default());
        let mut state = CompanionState::preview_demo();
        state.sounds = Some(Sounds::new(crate::sound::Manners::new(speaker.clone())));
        let mut rt = preview_runtime(state, (1140., 720.), 1.);
        let hushes = || speaker.1.load(std::sync::atomic::Ordering::Relaxed);
        rt.frame(0.);
        rt.frame(0.1);
        assert_eq!(hushes(), 0, "hushed with the microphone closed");
        rt.update(|s, _| s.voice_ui.listening = true);
        rt.frame(0.2);
        assert_eq!(hushes(), 1, "the microphone opened and what was playing kept playing");
        rt.frame(0.3);
        rt.frame(0.4);
        assert_eq!(hushes(), 1, "hushed again on every redraw");
        rt.update(|s, _| s.voice_ui.listening = false);
        rt.frame(0.5);
        rt.update(|s, _| s.voice_ui.listening = true);
        rt.frame(0.6);
        assert_eq!(hushes(), 2, "the second opening did not hush");
        // A question that takes a spoken answer is about to open the microphone: hush then too.
        rt.update(|s, _| s.voice_ui.listening = false);
        rt.frame(0.7);
        let before = hushes();
        {
            let _open = crate::confirm::Asking::begin();
            rt.update(|_, _| {});
            rt.frame(0.8);
            assert_eq!(hushes() - before, usize::from(crate::confirm::takes_a_spoken_answer()));
        }
    }
    fn length_of(sound: crate::sound::Sound) -> usize {
        crate::sound::render(sound).len()
    }

    /// The screens make their sounds: a switch or a tab is a toggle, a result is a success or an
    /// error, and nothing sounds before the first action or with Sound off.
    #[test]
    fn the_screens_make_one_soft_sound_per_change() {
        let _questions = crate::confirm::ASKING_IN_TESTS.lock().unwrap_or_else(|e| e.into_inner());
        use crate::sound::Sound;
        let speaker = std::sync::Arc::new(Heard::default());
        let mut state = CompanionState::preview_demo();
        state.tab = ActiveTab::Models;
        state.settings_page = 2;
        state.sounds = Some(Sounds::new(crate::sound::Manners::new(speaker.clone())));
        let mut rt = preview_runtime(state, (1140., 1400.), 1.);
        let heard = || speaker.0.lock().unwrap().clone();
        // Each frame happens at the second it is given, for the sound spacing rules too.
        macro_rules! frame {
            ($rt:expr, $seconds:expr) => {{
                let ms = ($seconds * 1000.0) as u64;
                $rt.state.sounds.as_ref().unwrap().test_ms.store(ms, std::sync::atomic::Ordering::Relaxed);
                $rt.frame($seconds);
            }};
        }
        // The app opens and draws itself: silent.
        frame!(rt, 0.0);
        frame!(rt, 0.2);
        assert_eq!(heard(), Vec::<usize>::new(), "a sound played before any action");

        // A switch: toggle.
        rt.click("sw-pause-motion");
        frame!(rt, 1.0);
        assert_eq!(heard(), [length_of(Sound::Toggle)]);
        // A tab: toggle.
        rt.click("settings-page-0");
        frame!(rt, 2.0);
        assert_eq!(heard().len(), 2);
        // A result arriving: an error, then a success.
        rt.update(|s, _| s.byok_test_status = Some((false, "The server refused the key.".into())));
        frame!(rt, 3.0);
        rt.update(|s, _| s.byok_test_status = Some((true, "Connected · 120ms".into())));
        frame!(rt, 4.0);
        assert_eq!(heard()[2..], [length_of(Sound::Error), length_of(Sound::Success)]);
        // The same result staying on screen: nothing more.
        frame!(rt, 5.0);
        frame!(rt, 6.0);
        assert_eq!(heard().len(), 4);

        // Sound switched off: the switch itself is the last thing heard.
        rt.update(|s, _| s.settings_page = 2);
        frame!(rt, 7.0);
        let before = heard().len();
        rt.click("sw-sound");
        frame!(rt, 8.0);
        rt.click("sw-pause-motion");
        frame!(rt, 9.0);
        rt.update(|s, _| s.byok_test_status = Some((false, "Again.".into())));
        frame!(rt, 10.0);
        assert_eq!(heard().len(), before, "a sound played with Sound off");
    }

    /// Settings, Controls: Pause motion and Sound sit together, each a whole row that is a button
    /// (DESIGN.md rule 8), and each changes its setting.
    #[test]
    fn pause_motion_and_sound_are_switches_in_settings() {
        let mut state = CompanionState::preview_demo();
        state.tab = ActiveTab::Models;
        state.settings_page = 2;
        let mut rt = preview_runtime(state, (1140., 1400.), 1.);
        rt.frame(0.);
        assert!(rt.find_by_role("text", "Pause motion").is_ok());
        assert!(rt.find_by_role("text", "Hold this window and the bar still. When off, this window follows your computer’s motion setting.").is_ok());
        assert!(rt.find_by_role("text", "Soft sounds for a press, a switch, a question and a result. Silent while the microphone is on.").is_ok());
        assert!(rt.find_by_role("text", "Sound").is_ok());
        assert!(!rt.state.cfg_snapshot.pause_motion && rt.state.cfg_snapshot.sound);
        rt.click("sw-pause-motion");
        rt.frame(0.1);
        rt.click("sw-sound");
        rt.frame(0.2);
        assert!(rt.state.cfg_snapshot.pause_motion && !rt.state.cfg_snapshot.sound);
        // The toolkit is told, so every animation it runs stops too.
        assert!(rt.reduced_motion(), "Pause motion did not reach the toolkit");
        rt.click("sw-pause-motion");
        rt.frame(0.3);
        assert!(!rt.state.cfg_snapshot.pause_motion && !rt.reduced_motion());
    }

    /// AI-8: Parachute warns before using unencrypted HTTP on the network, and says why an address
    /// it won't use is refused, while the address is still in the field.
    #[test]
    fn the_address_field_warns_about_plain_http_on_the_network_and_explains_a_refusal() {
        const WARNING: &str = "This address isn’t encrypted. Fine at home, but others on a shared network could see what’s sent.";
        const REFUSAL: &str = "Use an address that starts with https://. Without it, only servers on your own network are allowed.";
        for (address, warned, refused) in [
            ("http://192.168.1.20:11434/v1", true, false),
            ("http://studio.local:1234/v1", true, false),
            ("http://127.0.0.1:11434/v1", false, false),
            ("https://api.prod.collectiviq.ai/v1", false, false),
            ("", false, false),
            ("http://api.example.com/v1", false, true),
        ] {
            let mut state = CompanionState::preview_demo();
            state.tab = ActiveTab::Models;
            state.settings_page = 0;
            state.openai_url_edit = TextEdit::new(address);
            let mut rt = preview_runtime(state, (1140., 900.), 1.);
            rt.frame(0.);
            assert_eq!(rt.find_by_role("text", WARNING).is_ok(), warned, "warning for {address:?}");
            assert_eq!(rt.find_by_role("text", REFUSAL).is_ok(), refused, "refusal for {address:?}");
        }
    }

    /// Before a download starts, the screen says where the files come from. One press sends a
    /// request to those two companies, so the person is told first.
    #[test]
    fn the_voice_download_says_where_the_files_come_from() {
        let mut state = CompanionState::preview_demo();
        state.setup_page = Some(1);
        state.voice_ui.ready = false;
        state.voice_ui.listening = false;
        let mut rt = preview_runtime(state, (1140., 720.), 1.);
        rt.frame(0.);
        assert!(rt.find("install-voice").is_some(), "the download button is on this screen");
        assert!(SPEECH_DOWNLOAD_NOTE.contains("huggingface.co") && SPEECH_DOWNLOAD_NOTE.contains("files.pythonhosted.org"));
        assert!(
            rt.find_by_role("text", SPEECH_DOWNLOAD_NOTE).is_ok(),
            "the screen names the two download sites"
        );
    }

    /// The last setup screen points to CollectivIQ and offers no one-click install of a sign-in
    /// tool. Those tools are not offered until their code has been reviewed.
    #[test]
    fn the_last_setup_screen_points_to_collectiviq_and_installs_nothing() {
        let mut state = CompanionState::preview_demo();
        state.setup_page = Some(2);
        for p in &mut state.providers {
            p.installed = false;
            p.signed_in = None;
        }
        let mut rt = preview_runtime(state, (1140., 720.), 1.);
        rt.frame(0.);
        for id in ["welcome-antigravity", "welcome-codex"] {
            assert!(rt.find(id).is_none(), "{id} is offered on the first run");
        }
        assert!(rt.find_by_role("text", "Homebrew will install the CLI. Sign in with your own account.").is_err());
        assert!(
            rt.find_by_role("text", "Parachute uses CollectivIQ. Add your API key to start.").is_ok(),
            "the screen says which AI is used and what is needed"
        );
        // The main button leads to where the key is pasted, with CollectivIQ still selected.
        rt.click("add-key");
        rt.frame(0.1);
        assert_eq!(rt.state.setup_page, None);
        assert_eq!(rt.state.tab, ActiveTab::Models);
        assert_eq!(rt.state.settings_page, 0);
        assert_eq!(rt.state.cfg_snapshot.provider, ProviderKind::OpenAiByok);
        assert_eq!(rt.state.cfg_snapshot.byok.openai_base_url, parachute_core::COLLECTIVIQ_GATEWAY);
    }

    #[test]
    fn aimlapi_preset_sets_only_the_openai_byok_endpoint() {
        let url = OPENAI_BYOK_PRESETS.iter().find(|(label, _)| *label == "AI/ML API").unwrap().1;
        let parsed = reqwest::Url::parse(url).unwrap();
        assert_eq!(parsed.scheme(), "https");
        assert_eq!(parsed.host_str(), Some("api.aimlapi.com"));
        assert_eq!(parsed.path(), "/v1");

        let mut state = CompanionState::preview_demo();
        state.tab = ActiveTab::Models;
        state.settings_page = 0;
        state.cfg_snapshot.provider = ProviderKind::OpenAiByok;
        state.model_edit = TextEdit::new("openai/gpt-4.1-mini");
        state.openai_key_edit = TextEdit::new("test-key");
        let mut rt = preview_runtime(state, (1140., 720.), 1.);
        rt.frame(0.);
        assert_eq!(rt.state.cfg_snapshot.byok.openai_base_url, parachute_core::COLLECTIVIQ_GATEWAY);

        rt.click("byok-preset-AI/ML API");
        rt.frame(0.1);
        let cfg = &rt.state.cfg_snapshot;
        assert_eq!(cfg.byok.openai_base_url, "https://api.aimlapi.com/v1");
        assert_eq!(cfg.byok.openai_api_key, "test-key");
        assert_eq!(cfg.model, "openai/gpt-4.1-mini");
        assert_eq!(cfg.provider, ProviderKind::OpenAiByok);
    }

    #[test]
    fn startup_notice_tracks_selection_without_moving_the_prompt() {
        let mut state = CompanionState::preview_demo();
        state.runs.clear();
        state.cfg_snapshot.provider = ProviderKind::Codex;
        state.preview_startup = Some(ProviderKind::Codex);
        let mut rt = preview_runtime(state, (1140., 720.), 1.);
        rt.frame(0.);
        let [x, y, w, h] = rt.find_by_role("status", "Starting Codex CLI").unwrap().rect;
        assert_eq!(x + w, 1140. - 18.);
        assert_eq!(y + h, 720. - 18.);
        let composer = |rt: &rune::Runtime<CompanionState>| {
            rt.elements().iter().find(|e| e.key.as_deref() == Some("composer-frame")).unwrap().rect
        };
        let prompt = composer(&rt);
        assert!(y > prompt[1] + prompt[3]);

        rt.update(|s, _| s.cfg_snapshot.provider = ProviderKind::Antigravity);
        rt.frame(0.1);
        assert!(rt.find("cli-startup").is_none());
        assert_eq!(composer(&rt), prompt);

        rt.click("nav-models");
        rt.update(|s, _| s.preview_startup = Some(ProviderKind::Antigravity));
        rt.frame(0.2);
        assert!(rt.find_by_role("status", "Starting Antigravity CLI").is_ok());
        rt.update(|s, _| s.preview_startup = None);
        rt.frame(0.3);
        assert!(rt.find("cli-startup").is_none());
    }

    #[test]
    fn provider_startup_leaves_the_input_and_speed_controls_clear() {
        for size in [(390., 300.), (600., 390.), (390., 400.), (390., 510.), (800., 500.)] {
            let mut state = CompanionState::preview_demo();
            state.runs.clear();
            state.preview_startup = Some(state.cfg_snapshot.provider.clone());
            let mut rt = preview_runtime(state, size, 1.);
            rt.frame(0.);
            let elements = rt.elements();
            let notice = elements.iter().find(|el| el.key.as_deref() == Some("cli-startup")).unwrap();
            for el in &elements {
                if matches!(el.key.as_deref(), Some("composer-frame" | "home-ultra-fast")) {
                    assert!(el.rect[1] + el.rect[3] <= notice.rect[1], "{size:?} {:?}", el.key);
                }
            }
        }
    }

    #[test]
    fn mute_wins_over_a_late_capture_frame() {
        let mut state = CompanionState::preview_demo();
        state.runs.clear();
        let frame = VoiceUiState {
            ready: true,
            listening: true,
            partial_transcript: "previous phrase".into(),
            rms_level: 0.8,
            waveform: [0.8; 16],
            ..Default::default()
        };
        state.voice_ui = capture_state(frame.clone(), true);
        let mut rt = preview_runtime(state, (1140., 720.), 1.);
        rt.frame(0.);
        assert!(rt.find("voice-level").is_some());
        assert!(rt.find("titlebar-kill-switch").is_some());

        rt.update(move |s, _| s.voice_ui = capture_state(frame, false));
        rt.frame(0.15);
        assert!(!rt.state.voice_ui.listening);
        assert!(rt.state.voice_ui.partial_transcript.is_empty());
        assert_eq!(rt.state.voice_ui.rms_level, 0.);
        assert!(rt.find("voice-level").is_none());
        assert!(rt.find("titlebar-kill-switch").is_none());
        assert!(!capture_state(VoiceUiState::default(), true).listening);
    }

    #[test]
    fn sidebar_spans_the_window_and_leaves_the_caption_buttons_clear() {
        let mut rt = preview_runtime(CompanionState::preview_demo(), (1140., 720.), 1.);
        rt.frame(0.);
        let elements = rt.elements();
        let bounds = |key| elements.iter().find(|e| e.key.as_deref() == Some(key)).unwrap().rect;
        assert_eq!(bounds("sidebar"), [0., 0., layout::SIDEBAR, 720.]);
        assert_eq!(bounds("custom-titlebar")[0], layout::SIDEBAR);
        assert!(bounds("win-close")[0] > 1080.);
        rt.click("new-session-btn");
        assert!(rt.find("home").is_some());
        assert_eq!(rt.state.runs.len(), 1);
        rt.click("nav-timeline");
        assert!(rt.find("details").is_some());
        rt.click("details");
        assert!(rt.state.details);
    }

    #[test]
    fn home_arrow_stays_centered_and_submits_by_accessible_name() {
        for size in [(1140., 720.), (390., 700.)] {
            let mut state = CompanionState::preview_demo();
            state.runs.clear();
            state.voice_ui.listening = false;
            state.goal_edit = TextEdit::new("Open calculator");
            let mut rt = preview_runtime(state, size, 1.);
            rt.frame(0.);
            let elements = rt.elements();
            let bounds = |key| elements.iter().find(|e| e.key.as_deref() == Some(key)).unwrap().rect;
            let [x, y, w, h] = bounds("composer-frame");
            let [bx, by, bw, bh] = bounds("btn-run");
            assert_eq!(bw, bh);
            assert_eq!(by - y, x + w - bx - bw);
            assert_eq!(by - y, y + h - by - bh);
            rt.click_by_role("button", "Run");
            assert!(rt.state.goal_edit.text.is_empty());
        }
    }

    #[test]
    fn compact_navigation_can_open_recent_tasks_and_return_to_settings() {
        let mut rt = preview_runtime(CompanionState::preview_demo(), (390., 700.), 1.);
        rt.frame(0.);
        assert!(rt.find("sidebar").is_none());
        rt.click("mobile-recent");
        assert!(rt.state.menu_open);
        rt.click("sidebar-model");
        assert!(!rt.state.menu_open);
        assert_eq!(rt.state.tab, ActiveTab::Models);
        rt.click("settings-page-1");
        assert_eq!(rt.state.settings_page, 1);
        rt.click("mobile-timeline");
        assert!(rt.find("composer-frame").is_some());
    }

    #[test]
    fn provider_model_and_microphone_menus_open_above_settings() {
        for (label, page) in [
            ("Provider", 0),
            ("Model", 0),
            ("Input device", 1),
            ("Legacy models", 1),
        ] {
            let mut state = CompanionState::preview_demo();
            state.tab = ActiveTab::Models;
            state.settings_page = page;
            let mut rt = preview_runtime(state, (1140., 720.), 1.);
            rt.frame(0.);
            rt.click_by_role("combobox", label);
            rt.frame(0.25);
            assert!(rt.elements().iter().any(|e| e.role == "listbox"), "{label}");
            assert!(rt.elements().iter().any(|e| e.role == "option"), "{label}");
        }
    }

    #[test]
    fn voice_tab_shows_model_names_with_languages_and_retires_moonshine_to_legacy_dropdown() {
        let mut state = CompanionState::preview_demo();
        state.tab = ActiveTab::Models;
        state.settings_page = 1;
        let mut rt = preview_runtime(state, (1140., 720.), 1.);
        rt.frame(0.);
        assert_eq!(rt.state.speech_model, SpeechModel::Cohere2Nano);
        // Primary buttons show exact model names + bracketed languages; Moonshine is retired from primary chips.
        for model in SpeechModel::PRIMARY {
            assert!(
                rt.find(&format!("speech-{}", model.languages())).is_some(),
                "missing primary chip for {}",
                model.display_name()
            );
        }
        assert!(
            rt.find(&format!("speech-{}", SpeechModel::Moonshine.languages())).is_none(),
            "Moonshine must be retired out of primary chips into Legacy models dropdown"
        );
        // Selecting Moonshine via the Legacy models dropdown still works cleanly.
        rt.click_by_role("combobox", "Legacy models");
        rt.frame(0.25);
        rt.click_by_role("option", "Moonshine Medium (English) · Retired");
        rt.frame(0.1);
        assert_eq!(rt.state.speech_model, SpeechModel::Moonshine);
        // Clicking Cohere switches right back to main.
        rt.click(&format!("speech-{}", SpeechModel::Cohere2Nano.languages()));
        assert_eq!(rt.state.speech_model, SpeechModel::Cohere2Nano);
    }

    #[test]
    fn closing_only_hides_to_tray_when_enabled_and_recoverable() {
        assert!(runtime(true).state.hide_to_tray(true));
        assert!(!runtime(false).state.hide_to_tray(true), "off by default: close still quits");
        assert!(!runtime(true).state.hide_to_tray(false), "never hide without a tray icon to return from");

        let mut detached = CompanionState::preview_demo();
        detached.cfg_snapshot.close_to_tray = true;
        assert!(!detached.hide_to_tray(true), "nothing to hide without a window");
    }

    #[test]
    fn ultra_fast_mode_toggles_from_compact_home_sidebar_and_settings() {
        let mut state = CompanionState::preview_demo();
        state.runs.clear();
        let mut rt = preview_runtime(state, (1140., 720.), 1.);
        rt.frame(0.);
        assert!(!rt.state.cfg_snapshot.ultra_fast_mode);
        assert!(rt.find("home-ultra-fast").is_none());
        rt.click("sidebar-ultra-fast");
        assert!(rt.state.cfg_snapshot.ultra_fast_mode);
        assert!(rt.state.cfg_snapshot.realtime_mode);
        assert!(rt.state.cfg_snapshot.local_reflex_enabled);
        assert!(rt.state.cfg_snapshot.onejev_enabled);

        rt.click("sidebar-ultra-fast");
        assert!(!rt.state.cfg_snapshot.ultra_fast_mode);

        rt.click("nav-models");
        rt.frame(0.);
        let mut compact = CompanionState::preview_demo();
        compact.runs.clear();
        let mut small = preview_runtime(compact, (390., 700.), 1.);
        small.frame(0.);
        assert!(small.find("sidebar-ultra-fast").is_none());
        small.click("home-ultra-fast");
        assert!(small.state.cfg_snapshot.ultra_fast_mode);

        assert!(rt.find("ultra-fast-settings").is_some());
        rt.click("sw-ultra-fast");
        assert!(rt.state.cfg_snapshot.ultra_fast_mode);
    }

    #[test]
    fn system_close_request_quits_when_the_tray_icon_is_missing() {
        // No notch thread runs in tests, so there is no tray icon.
        let mut rt = runtime(true);
        let mut response = CloseResponse::Defer;
        rt.update(|s, tx| response = handle_close_request(s, tx));
        assert_eq!(response, CloseResponse::Close);
    }

    #[test]
    fn sidebar_shows_the_brand_and_has_no_feedback_form() {
        assert_eq!(APP_SHORT_VERSION, "v5.0");
        let mut rt = preview_runtime(CompanionState::preview_demo(), (1140., 720.), 1.);
        rt.frame(0.);
        let keys: Vec<String> = rt.elements().iter().filter_map(|e| e.key.clone()).collect();
        assert!(keys.iter().any(|k| k == "sidebar-model"));
        assert!(!keys.iter().any(|k| k.contains("feedback")), "{keys:?}");
    }

    /// UPD-2: the Updates page offers a link and nothing that checks, downloads or installs.
    #[test]
    fn updates_page_offers_only_a_link() {
        let mut state = CompanionState::preview_demo();
        state.tab = ActiveTab::Models;
        state.settings_page = 4;
        let mut rt = preview_runtime(state, (1140., 720.), 1.);
        rt.frame(0.);
        let keys: Vec<String> = rt.elements().iter().filter_map(|e| e.key.clone()).collect();
        assert!(keys.iter().any(|k| k == "open-parachute-home"), "{keys:?}");
        for gone in ["check-updates", "show-updates"] {
            assert!(!keys.iter().any(|k| k == gone), "{gone} is still on the page");
        }
        assert_eq!(UPDATES_NOTE, "Parachute doesn’t update itself. Get new builds from GitHub.");
        assert_eq!(PARACHUTE_HOME_URL, "https://github.com/stefanoromang/parachute");
    }

    /// ASK-1: Settings has no switch that turns asking off.
    #[test]
    fn settings_cannot_turn_asking_off() {
        for page in 0..5 {
            let mut state = CompanionState::preview_demo();
            state.tab = ActiveTab::Models;
            state.settings_page = page;
            let mut rt = preview_runtime(state, (1140., 720.), 1.);
            rt.frame(0.);
            assert!(
                !rt.elements().iter().any(|e| e.key.as_deref() == Some("sw-confirm-dlg")),
                "settings page {page} still has the switch"
            );
        }
    }
}
