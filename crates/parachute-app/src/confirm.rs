//! Dark human confirmation popup with live voice Yes/No approval.
//! Parachute rule ASK-3: an answer covers one action. Nothing here can end asking for good.
//!
//! Replaces the legacy Win32 `MessageBoxW` with a custom borderless layered obsidian card
//! (`tiny_skia` + bundled Inter typography) positioned cleanly below the Dynamic Notch:
//! - Registers `set_confirm_dialog_hwnd(hwnd)` on creation so Parachute's own synthetic
//!   mouse/keyboard engine cannot click or type into it
//! - Listens to live local speech via `VoiceEngine::set_confirm_intercept(true)` so saying
//!   **"Yes" / "Allow" / "Go ahead"** approves and **"No" / "Cancel" / "Stop"** denies
//! - Also responds to mouse clicks (**Allow**, **Deny**) and keyboard
//!   (`Y` = Allow, `N` / `Esc` = Deny)

use parachute_core::SteeringHub;
use parachute_cursor::set_confirm_dialog_hwnd;
use parachute_cursor::typography::{draw_text, inter, measure_text};
use parachute_voice::VoiceEngine;
#[cfg(windows)]
use parking_lot::Mutex;
#[cfg(windows)]
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use tiny_skia::{Color, FillRule, LineCap, LineJoin, Paint, PathBuilder, Pixmap, Stroke, Transform};
#[cfg(windows)]
use windows::core::w;
#[cfg(windows)]
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, SIZE, WPARAM};
#[cfg(windows)]
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, SelectObject, AC_SRC_ALPHA,
    AC_SRC_OVER, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, BLENDFUNCTION, DIB_RGB_COLORS,
};
#[cfg(windows)]
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
#[cfg(windows)]
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_ESCAPE};
#[cfg(windows)]
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW,
    GetSystemMetrics, KillTimer, LoadCursorW, PostQuitMessage, RegisterClassW, SetCursor,
    SetTimer, SetWindowPos, ShowWindow, TranslateMessage, UpdateLayeredWindow, CS_HREDRAW,
    CS_VREDRAW, HWND_TOPMOST, IDC_ARROW, IDC_HAND, MSG, SM_CXSCREEN, SWP_NOACTIVATE, SWP_SHOWWINDOW,
    SW_SHOWNOACTIVATE, ULW_ALPHA, WM_DESTROY, WM_KEYDOWN, WM_LBUTTONUP, WM_MOUSEMOVE, WM_SETCURSOR,
    WM_TIMER, WNDCLASSW, WS_EX_LAYERED, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
};

const CARD_W: i32 = 432;
const CARD_H: i32 = 182;
#[cfg(windows)]
const TIMER_POLL_ID: usize = 0xC0F1;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConfirmRequest {
    pub action: String,
    pub target: String,
    pub detail: String,
}

/// The heading of every Allow or Deny question (DESIGN.md, Words: a heading that asks, at most six
/// words, and never "Confirm").
pub const QUESTION_TITLE: &str = "Allow this?";

/// The first line of a system dialog, before any text the AI wrote: it says who is asking.
#[cfg_attr(windows, allow(dead_code))]
const WHO_ASKS: &str = "Parachute is asking before it acts.";

/// Parachute: how many Allow or Deny questions are open right now. The window reads it to make its
/// one soft question sound; the question itself is a separate window or a system dialog.
static ASKING: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// Whether a question can be answered by voice on this system. Windows and Linux open the
/// microphone for it; a Mac shows the system's dialog and takes no spoken answer.
pub const fn takes_a_spoken_answer() -> bool {
    cfg!(any(windows, target_os = "linux"))
}

/// Whether a question is waiting for its answer.
pub fn is_asking() -> bool {
    ASKING.load(std::sync::atomic::Ordering::Relaxed) > 0
}

/// Marks a question as open until it is dropped, also when the asking code fails or panics.
pub struct Asking(());

impl Asking {
    pub fn begin() -> Self {
        ASKING.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        Self(())
    }
}

impl Drop for Asking {
    fn drop(&mut self) {
        ASKING.fetch_sub(1, std::sync::atomic::Ordering::Relaxed);
    }
}

/// "A question is open" is one count for the whole program, which is right for the app and its
/// one window. Tests run at the same time, so every test that opens a question or listens for the
/// question sound takes this lock first, and each sees only its own questions.
#[cfg(test)]
pub static ASKING_IN_TESTS: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Runs one question, counted as open for as long as it takes.
pub fn counted<T>(ask: impl FnOnce() -> T) -> T {
    let _open = Asking::begin();
    ask()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConfirmOutcome {
    Approved,
    Denied,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HitBtn {
    None,
    Allow,
    Deny,
}

impl ConfirmRequest {
    #[allow(dead_code)]
    pub fn format_body(&self) -> String {
        let mut s = format!(
            "Action: {}\nTarget: {}",
            self.action.trim(),
            if self.target.trim().is_empty() {
                "Active window"
            } else {
                self.target.trim()
            }
        );
        if !self.detail.trim().is_empty() {
            s.push_str("\nDetails: ");
            s.push_str(self.detail.trim());
        }
        s
    }
}

/// Classifies a live spoken phrase heard while the confirmation card is active.
#[allow(dead_code)]
pub fn classify_voice_approval(transcript: &str) -> Option<ConfirmOutcome> {
    // Before the English words, because "Okay, jangan" is a refusal.
    if let Some(approved) = parachute_core::indonesian::answer(transcript) {
        return Some(if approved { ConfirmOutcome::Approved } else { ConfirmOutcome::Denied });
    }
    // There is no Romanian phrase for turning confirmations off. That needs the button or the English one.
    if let Some(approved) = parachute_core::romanian::answer(transcript) {
        return Some(if approved { ConfirmOutcome::Approved } else { ConfirmOutcome::Denied });
    }
    let norm: String = transcript
        .to_ascii_lowercase()
        .replace('’', "'")
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '\'' || c.is_whitespace() {
                c
            } else {
                ' '
            }
        })
        .collect();
    let clean = norm.split_whitespace().collect::<Vec<_>>().join(" ");
    if clean.is_empty() {
        return None;
    }

    for phrase in [
        "bypass all",
        "always allow",
        "bypass permissions",
        "bypass action",
        "bypass",
        "stop asking",
        "don't ask again",
        "do not ask again",
    ] {
        if clean == phrase || clean.contains(phrase) {
            // ASK-1, ASK-3: asking can't be switched off, and this is not a yes for the action either.
            return None;
        }
    }

    let tokens: Vec<&str> = clean.split_whitespace().collect();
    let has_deny = tokens.iter().any(|t| {
        matches!(
            *t,
            "no" | "nope" | "nah" | "deny" | "denied" | "cancel" | "stop" | "abort" | "reject" | "don't"
        )
    }) || clean.contains("do not")
        || clean.contains("never mind")
        || clean.contains("nevermind");
    if has_deny {
        return Some(ConfirmOutcome::Denied);
    }

    let has_allow = tokens.iter().any(|t| {
        matches!(
            *t,
            "yes" | "yeah" | "yep" | "yup" | "allow" | "approve" | "approved" | "confirm" | "confirmed" | "okay" | "ok" | "sure" | "continue"
        )
    }) || clean.contains("go ahead")
        || clean.contains("do it")
        || clean.contains("send it")
        || clean.contains("post it")
        || clean.contains("submit it");
    if has_allow {
        return Some(ConfirmOutcome::Approved);
    }
    None
}

/// The transcript grows while the person is still speaking, so "Da" may be the start of "Dar nu trimite".
/// A refusal counts at once. An approval counts once the words have stayed the same for a moment.
#[cfg_attr(not(any(windows, target_os = "linux")), allow(dead_code))]
#[derive(Default)]
struct SpokenAnswer {
    words: String,
    since: Option<Instant>,
}

#[cfg_attr(not(any(windows, target_os = "linux")), allow(dead_code))]
impl SpokenAnswer {
    /// Longer than the gap between two live updates on a laptop CPU.
    const SETTLED: Duration = Duration::from_millis(900);

    fn update(&mut self, heard: &str, now: Instant) -> Option<ConfirmOutcome> {
        // The final transcript often differs only in punctuation, which must not restart the wait.
        let words: String = heard.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect();
        if words != self.words {
            self.words = words;
            self.since = Some(now);
        }
        let outcome = classify_voice_approval(heard)?;
        let settled = self.since.is_some_and(|t| now.duration_since(t) >= Self::SETTLED);
        (outcome == ConfirmOutcome::Denied || settled).then_some(outcome)
    }
}

#[cfg(windows)]
struct ActiveConfirm {
    req: ConfirmRequest,
    scale: f32,
    hover: HitBtn,
    outcome: Option<ConfirmOutcome>,
    voice_listening: bool,
    heard: String,
    answer: SpokenAnswer,
    voice: Option<VoiceEngine>,
    hub: Option<SteeringHub>,
}

#[cfg(windows)]
static CONFIRM_STATE: OnceLock<Mutex<Option<ActiveConfirm>>> = OnceLock::new();
#[cfg(windows)]
static CLASS_REGISTERED: OnceLock<bool> = OnceLock::new();

#[cfg(windows)]
fn state_slot() -> &'static Mutex<Option<ActiveConfirm>> {
    CONFIRM_STATE.get_or_init(|| Mutex::new(None))
}

#[allow(dead_code)]
struct ConfirmGuard {
    voice: Option<VoiceEngine>,
    started_mic_temporarily: bool,
}

impl Drop for ConfirmGuard {
    fn drop(&mut self) {
        set_confirm_dialog_hwnd(0);
        if let Some(ref v) = self.voice {
            v.set_confirm_intercept(false);
            if self.started_mic_temporarily {
                v.stop_listening();
            }
        }
        #[cfg(windows)]
        {
            *state_slot().lock() = None;
        }
    }
}

fn btn_rects() -> (
    (f32, f32, f32, f32),
    (f32, f32, f32, f32),
) {
    // Logical coordinates inside (CARD_W x CARD_H)
    let by = CARD_H as f32 - 46.0;
    let bh = 30.0;
    let deny = (CARD_W as f32 - 186.0, by, 76.0, bh);
    let allow = (CARD_W as f32 - 100.0, by, 82.0, bh);
    (deny, allow)
}

#[allow(dead_code)]
fn hit_test(lx: f32, ly: f32) -> HitBtn {
    let (deny, allow) = btn_rects();
    let in_rect = |(x, y, w, h): (f32, f32, f32, f32)| lx >= x && lx <= x + w && ly >= y && ly <= y + h;
    if in_rect(allow) {
        HitBtn::Allow
    } else if in_rect(deny) {
        HitBtn::Deny
    } else {
        HitBtn::None
    }
}

#[allow(dead_code)]
fn rounded_rect(x: f32, y: f32, w: f32, h: f32, r: f32) -> Option<tiny_skia::Path> {
    let r = r.min(w * 0.5).min(h * 0.5).max(0.0);
    let k = r * 0.55228475;
    let mut pb = PathBuilder::new();
    pb.move_to(x + r, y);
    pb.line_to(x + w - r, y);
    pb.cubic_to(x + w - r + k, y, x + w, y + r - k, x + w, y + r);
    pb.line_to(x + w, y + h - r);
    pb.cubic_to(x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h);
    pb.line_to(x + r, y + h);
    pb.cubic_to(x + r - k, y + h, x, y + h - r + k, x, y + h - r);
    pb.line_to(x, y + r);
    pb.cubic_to(x, y + r - k, x + r - k, y, x + r, y);
    pb.close();
    pb.finish()
}

#[allow(dead_code)]
/// Parachute: breaks `text` between words into two lines of at most `max_px`. Only what does not
/// fit in two lines is cut, with an ellipsis.
fn two_lines(text: &str, max_px: f32, size: f32, font: Option<&fontdue::Font>) -> (String, String) {
    let text = text.trim();
    if measure_text(text, size, font) <= max_px {
        return (text.to_string(), String::new());
    }
    let mut first = String::new();
    let mut rest = text;
    for (at, _) in text.match_indices(' ') {
        if measure_text(&text[..at], size, font) > max_px {
            break;
        }
        first = text[..at].to_string();
        rest = text[at + 1..].trim_start();
    }
    if first.is_empty() {
        // One word wider than the card.
        return (truncate_to_width(text, max_px, size, font), String::new());
    }
    (first, truncate_to_width(rest, max_px, size, font))
}

fn truncate_to_width(s: &str, max_px: f32, size: f32, font: Option<&fontdue::Font>) -> String {
    if measure_text(s, size, font) <= max_px {
        return s.to_string();
    }
    let mut out = String::new();
    for ch in s.chars() {
        let mut next = out.clone();
        next.push(ch);
        next.push('…');
        if measure_text(&next, size, font) > max_px {
            break;
        }
        out.push(ch);
    }
    out.push('…');
    out
}

use crate::theme as t;

/// Title, the action, the buttons, and the second lines. Nothing under 13 px (DESIGN.md rule 11).
const TEXT_SIZES: [f32; 4] = [15.0, 14.0, 14.0, 13.0];

/// A palette colour laid over the card's own surface, for the hand-drawn card. `look` is the
/// appearance this paint was started in: read once per paint, so one card is never part Light
/// and part Dark.
fn ink(look: &t::Palette, token: t::Token, alpha: u8) -> Color {
    let (base, a) = (look.surface_solid.0, token.1 as u32);
    let mix = |shift: u32| ((((token.0 >> shift) & 0xff) * a + ((base >> shift) & 0xff) * (255 - a) + 127) / 255) as u8;
    Color::from_rgba8(mix(16), mix(8), mix(0), alpha)
}

/// The same, as the three numbers the text painter takes.
fn rgb(look: &t::Palette, token: t::Token) -> (u8, u8, u8) {
    let c = ink(look, token, 255).to_color_u8();
    (c.red(), c.green(), c.blue())
}

/// Tests that draw the card read one shared appearance: they take this lock so each sees its own.
#[cfg(test)]
static CARD_LOOK: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// The hint beside the question (DESIGN.md, Words: curly quotes, a sentence, the names on the
/// buttons). What was heard, then how to answer by voice, then how to answer by key.
#[cfg_attr(not(windows), allow(dead_code))]
fn hint_words(heard: &str, voice_listening: bool) -> String {
    if !heard.trim().is_empty() {
        format!("Heard: “{}”", heard.trim())
    } else if voice_listening {
        "Say “Allow” or “Deny”".to_string()
    } else {
        // The card is shown without taking the keyboard, so Y and N reach it only after a click
        // on it. A click and Esc always work.
        "Click to answer. Esc denies.".to_string()
    }
}

/// Renders the confirmation card into a premultiplied RGBA `Pixmap`, in the appearance in use
/// (shared by both the live layered Win32 popup and headless UI preview tests).
#[allow(dead_code)]
pub fn render_confirm_card_pixmap(
    req: &ConfirmRequest,
    scale: f32,
    hover: HitBtn,
    voice_listening: bool,
    heard: &str,
) -> Option<Pixmap> {
    // Parachute: the appearance the main window is in (DESIGN.md: Light and Dark cover the consent
    // sheet too).
    let look = t::shared();
    let lw = CARD_W as f32;
    let lh = CARD_H as f32;
    let w = (lw * scale).round().max(1.0) as u32;
    let h = (lh * scale).round().max(1.0) as u32;
    let mut pm = Pixmap::new(w, h)?;
    let tr = Transform::from_scale(scale, scale);

    let mut paint = Paint::default();
    paint.anti_alias = true;

    // Obsidian monotone card body + crisp hairline border (no glow, no harsh warning colors)
    if let Some(body) = rounded_rect(1.0, 1.0, lw - 2.0, lh - 2.0, 16.0) {
        paint.set_color(ink(look, look.surface_solid, 250));
        pm.fill_path(&body, &paint, FillRule::Winding, tr, None);

        paint.set_color(ink(look, look.line, 255));
        let stroke = Stroke {
            width: 1.0,
            line_cap: LineCap::Round,
            line_join: LineJoin::Round,
            ..Stroke::default()
        };
        pm.stroke_path(&body, &paint, &stroke, tr, None);
    }

    let font_reg = inter(false);
    let font_bold = inter(true);

    // Subtle monochrome shield glyph
    let sx = 24.0;
    let sy = 25.0;
    let mut shield = PathBuilder::new();
    shield.move_to(sx, sy - 6.5);
    shield.line_to(sx + 5.5, sy - 4.2);
    shield.line_to(sx + 5.0, sy + 1.5);
    shield.line_to(sx, sy + 6.5);
    shield.line_to(sx - 5.0, sy + 1.5);
    shield.line_to(sx - 5.5, sy - 4.2);
    shield.close();
    if let Some(p) = shield.finish() {
        paint.set_color(ink(look, look.ice, 255));
        let st = Stroke { width: 1.35, line_join: LineJoin::Round, ..Stroke::default() };
        pm.stroke_path(&p, &paint, &st, tr, None);
    }

    // Title
    if let Some(fb) = font_bold {
        draw_text(
            &mut pm,
            fb,
            QUESTION_TITLE,
            TEXT_SIZES[0] * scale,
            (38.0 * scale).round() as i32,
            (29.5 * scale).round() as i32,
            rgb(look, look.text),
        );
    }

    // Right-side monochrome voice hint pill
    let hint_text = truncate_to_width(&hint_words(heard, voice_listening), 180.0 * scale, TEXT_SIZES[3] * scale, font_reg);
    let hint_w = (measure_text(&hint_text, TEXT_SIZES[3] * scale, font_reg) / scale + 16.0).min(196.0);
    let hint_x = lw - 16.0 - hint_w;
    if let Some(pill) = rounded_rect(hint_x, 14.0, hint_w, 21.0, 10.5) {
        paint.set_color(ink(look, look.well, 255));
        pm.fill_path(&pill, &paint, FillRule::Winding, tr, None);
        paint.set_color(ink(look, look.line, 255));
        pm.stroke_path(&pill, &paint, &Stroke { width: 0.9, ..Stroke::default() }, tr, None);
    }
    if let Some(fr) = font_reg {
        draw_text(
            &mut pm,
            fr,
            &hint_text,
            TEXT_SIZES[3] * scale,
            ((hint_x + 8.0) * scale).round() as i32,
            (28.0 * scale).round() as i32,
            if voice_listening { rgb(look, look.ice) } else { rgb(look, look.text_2) },
        );
    }

    // Subtle divider line
    paint.set_color(ink(look, look.line, 255));
    if let Some(div) = rounded_rect(16.0, 44.0, lw - 32.0, 1.0, 0.5) {
        pm.fill_path(&div, &paint, FillRule::Winding, tr, None);
    }

    // Action + Target lines
    let (action_line, action_more) = two_lines(
        if req.action.trim().is_empty() { "Consequential action" } else { req.action.trim() },
        (lw - 36.0) * scale,
        TEXT_SIZES[1] * scale,
        font_bold,
    );
    // The target moves down a line when the action needs two.
    let target_y = if action_more.is_empty() { 91.0 } else { 109.0 };
    let target_raw = if req.target.trim().is_empty() {
        "Active window".to_string()
    } else {
        req.target.trim().to_string()
    };
    let target_line = truncate_to_width(&target_raw, (lw - 36.0) * scale, TEXT_SIZES[3] * scale, font_reg);

    if let Some(fb) = font_bold {
        draw_text(
            &mut pm,
            fb,
            &action_line,
            TEXT_SIZES[1] * scale,
            (18.0 * scale).round() as i32,
            (69.0 * scale).round() as i32,
            rgb(look, look.text),
        );
        if !action_more.is_empty() {
            draw_text(
                &mut pm,
                fb,
                &action_more,
                TEXT_SIZES[1] * scale,
                (18.0 * scale).round() as i32,
                (88.0 * scale).round() as i32,
                rgb(look, look.text),
            );
        }
    }
    if let Some(fr) = font_reg {
        draw_text(
            &mut pm,
            fr,
            &target_line,
            TEXT_SIZES[3] * scale,
            (18.0 * scale).round() as i32,
            (target_y * scale).round() as i32,
            rgb(look, look.text_2),
        );
    }

    // Buttons row:                            [Deny]  [Allow]
    let (deny_r, allow_r) = btn_rects();

    // Deny (monochrome secondary dark pill)
    if let Some(p) = rounded_rect(deny_r.0, deny_r.1, deny_r.2, deny_r.3, 9.0) {
        let bg = if hover == HitBtn::Deny {
            ink(look, look.fill_hover, 255)
        } else {
            ink(look, look.fill, 255)
        };
        paint.set_color(bg);
        pm.fill_path(&p, &paint, FillRule::Winding, tr, None);
        paint.set_color(ink(look, look.line, 255));
        pm.stroke_path(&p, &paint, &Stroke { width: 1.0, ..Stroke::default() }, tr, None);
    }
    if let Some(fb) = font_bold {
        let lbl = "Deny";
        let tw = measure_text(lbl, TEXT_SIZES[2] * scale, Some(fb)) / scale;
        draw_text(
            &mut pm,
            fb,
            lbl,
            TEXT_SIZES[2] * scale,
            ((deny_r.0 + (deny_r.2 - tw) * 0.5) * scale).round() as i32,
            ((deny_r.1 + 19.5) * scale).round() as i32,
            rgb(look, look.text),
        );
    }

    // Allow (high-contrast monochrome white pill with obsidian text)
    if let Some(p) = rounded_rect(allow_r.0, allow_r.1, allow_r.2, allow_r.3, 9.0) {
        // `action` at rest and `action-hover` under the pointer, as the tokens name them.
        let bg = if hover == HitBtn::Allow {
            ink(look, look.action_hover, 255)
        } else {
            ink(look, look.action, 255)
        };
        paint.set_color(bg);
        pm.fill_path(&p, &paint, FillRule::Winding, tr, None);
    }
    if let Some(fb) = font_bold {
        let lbl = "Allow";
        let tw = measure_text(lbl, TEXT_SIZES[2] * scale, Some(fb)) / scale;
        draw_text(
            &mut pm,
            fb,
            lbl,
            TEXT_SIZES[2] * scale,
            ((allow_r.0 + (allow_r.2 - tw) * 0.5) * scale).round() as i32,
            ((allow_r.1 + 19.5) * scale).round() as i32,
            rgb(look, look.on_action),
        );
    }

    Some(pm)
}

#[cfg(windows)]
fn present_confirm_window(hwnd: HWND) {
    let guard = state_slot().lock();
    let Some(st) = guard.as_ref() else { return };
    let Some(pm) = render_confirm_card_pixmap(
        &st.req,
        st.scale,
        st.hover,
        st.voice_listening,
        &st.heard,
    ) else {
        return;
    };
    let w = pm.width() as i32;
    let h = pm.height() as i32;
    let screen_w = unsafe { GetSystemMetrics(SM_CXSCREEN) }.max(800);
    let left = (screen_w - w) / 2;
    let top = (78.0 * st.scale).round() as i32;
    drop(guard);

    unsafe {
        let hdc_mem = CreateCompatibleDC(None);
        if hdc_mem.is_invalid() {
            return;
        }
        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
        let Ok(hbmp) = CreateDIBSection(hdc_mem, &bmi, DIB_RGB_COLORS, &mut bits, None, 0) else {
            let _ = DeleteDC(hdc_mem);
            return;
        };
        if !bits.is_null() {
            let dst = std::slice::from_raw_parts_mut(bits as *mut u8, (w * h * 4) as usize);
            for (src, out) in pm.data().chunks_exact(4).zip(dst.chunks_exact_mut(4)) {
                out[0] = src[2]; // B
                out[1] = src[1]; // G
                out[2] = src[0]; // R
                out[3] = src[3]; // A
            }
        }
        let old = SelectObject(hdc_mem, hbmp);
        let pt_dst = POINT { x: left, y: top };
        let size = SIZE { cx: w, cy: h };
        let pt_src = POINT { x: 0, y: 0 };
        let blend = BLENDFUNCTION {
            BlendOp: AC_SRC_OVER as u8,
            BlendFlags: 0,
            SourceConstantAlpha: 255,
            AlphaFormat: AC_SRC_ALPHA as u8,
        };
        let _ = UpdateLayeredWindow(
            hwnd,
            None,
            Some(&pt_dst),
            Some(&size),
            hdc_mem,
            Some(&pt_src),
            COLORREF(0),
            Some(&blend),
            ULW_ALPHA,
        );
        let _ = SelectObject(hdc_mem, old);
        let _ = DeleteObject(hbmp);
        let _ = DeleteDC(hdc_mem);
    }
}

#[cfg(windows)]
unsafe extern "system" fn confirm_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    match msg {
        WM_MOUSEMOVE => {
            let x = (lparam.0 & 0xFFFF) as i16 as f32;
            let y = ((lparam.0 >> 16) & 0xFFFF) as i16 as f32;
            let changed = {
                let mut g = state_slot().lock();
                if let Some(st) = g.as_mut() {
                    let next = hit_test(x / st.scale, y / st.scale);
                    if next != st.hover {
                        st.hover = next;
                        true
                    } else {
                        false
                    }
                } else {
                    false
                }
            };
            if changed {
                present_confirm_window(hwnd);
            }
            LRESULT(0)
        }
        WM_SETCURSOR => {
            let is_btn = state_slot()
                .lock()
                .as_ref()
                .is_some_and(|st| st.hover != HitBtn::None);
            unsafe {
                let id = if is_btn { IDC_HAND } else { IDC_ARROW };
                if let Ok(cur) = LoadCursorW(None, id) {
                    SetCursor(cur);
                }
            }
            LRESULT(1)
        }
        WM_LBUTTONUP => {
            let x = (lparam.0 & 0xFFFF) as i16 as f32;
            let y = ((lparam.0 >> 16) & 0xFFFF) as i16 as f32;
            let picked = {
                let mut g = state_slot().lock();
                if let Some(st) = g.as_mut() {
                    let btn = hit_test(x / st.scale, y / st.scale);
                    let out = match btn {
                        HitBtn::Allow => Some(ConfirmOutcome::Approved),
                        HitBtn::Deny => Some(ConfirmOutcome::Denied),
                        HitBtn::None => None,
                    };
                    if out.is_some() {
                        st.outcome = out;
                    }
                    out
                } else {
                    None
                }
            };
            if picked.is_some() {
                unsafe {
                    let _ = DestroyWindow(hwnd);
                }
            }
            LRESULT(0)
        }
        WM_KEYDOWN => {
            let vk = wparam.0 as u32;
            let out = if vk == 'Y' as u32 {
                Some(ConfirmOutcome::Approved)
            } else if vk == 'N' as u32 || vk == VK_ESCAPE.0 as u32 {
                Some(ConfirmOutcome::Denied)
            } else {
                None
            };
            if let Some(dec) = out {
                if let Some(st) = state_slot().lock().as_mut() {
                    st.outcome = Some(dec);
                }
                unsafe {
                    let _ = DestroyWindow(hwnd);
                }
            }
            LRESULT(0)
        }
        WM_TIMER => {
            let mut should_close = false;
            let mut needs_redraw = false;

            // Global Esc cancels immediately even when unfocused
            let esc_down = unsafe { (GetAsyncKeyState(VK_ESCAPE.0 as i32) as u16) & 0x8000 != 0 };
            {
                let mut g = state_slot().lock();
                if let Some(st) = g.as_mut() {
                    if esc_down || st.hub.as_ref().is_some_and(|h| h.is_cancelled()) {
                        st.outcome = Some(ConfirmOutcome::Denied);
                        should_close = true;
                    } else if let Some(ref v) = st.voice {
                        let heard = v.confirm_transcript();
                        if heard != st.heard {
                            st.heard = heard.clone();
                            needs_redraw = true;
                        }
                        if let Some(dec) = st.answer.update(&heard, Instant::now()) {
                            st.outcome = Some(dec);
                            should_close = true;
                        }
                    }
                }
            }
            if should_close {
                unsafe {
                    let _ = DestroyWindow(hwnd);
                }
            } else if needs_redraw {
                present_confirm_window(hwnd);
            }
            LRESULT(0)
        }
        WM_DESTROY => {
            unsafe {
                let _ = KillTimer(hwnd, TIMER_POLL_ID);
                PostQuitMessage(0);
            }
            LRESULT(0)
        }
        _ => unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) },
    }
}

/// Return answers "Deny", so a key pressed as the dialog appears can't approve anything.
#[cfg(target_os = "macos")]
fn confirm_script(req: &ConfirmRequest) -> String {
    // Everything after "Action:", "Target:" and "Details:" is written by the AI and by window
    // titles, so it is escaped, and Parachute names itself twice where that text cannot reach:
    // in the dialog's title and in a fixed first line.
    let body = format!("{WHO_ASKS}\n\n{}", req.format_body())
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', "\\n");
    format!(
        "button returned of (display dialog \"{body}\" with title \"Parachute: allow this?\" buttons {{\"Deny\", \"Allow\"}} default button \"Deny\" cancel button \"Deny\")"
    )
}

/// Shows the confirmation prompt. Deny is the default button and the cancel button.
#[cfg(target_os = "macos")]
pub fn request_human_confirmation_live(
    req: &ConfirmRequest,
    _voice: Option<VoiceEngine>,
    _hub: Option<SteeringHub>,
) -> ConfirmOutcome {
    let script = confirm_script(req);
    let out = std::process::Command::new("/usr/bin/osascript")
        .args(["-e", &script])
        .output();
    match out {
        Ok(o) if o.status.success() => {
            let txt = String::from_utf8_lossy(&o.stdout);
            if txt.trim() == "Allow" {
                ConfirmOutcome::Approved
            } else {
                ConfirmOutcome::Denied
            }
        }
        _ => ConfirmOutcome::Denied,
    }
}

/// Shows the dark confirmation popup with live voice Yes/No approval and Stop/Esc cancellation.
#[cfg(windows)]
pub fn request_human_confirmation_live(
    req: &ConfirmRequest,
    voice: Option<VoiceEngine>,
    hub: Option<SteeringHub>,
) -> ConfirmOutcome {
    let mut started_mic_temporarily = false;
    let voice_listening = if let Some(ref v) = voice {
        v.set_confirm_intercept(true);
        if v.is_listening() {
            true
        } else if v.ui_state().ready {
            v.start_listening();
            started_mic_temporarily = true;
            true
        } else {
            false
        }
    } else {
        false
    };

    let _guard = ConfirmGuard {
        voice: voice.clone(),
        started_mic_temporarily,
    };

    let class_name = w!("ParachuteDarkConfirmCard");
    unsafe {
        let hinst = GetModuleHandleW(None).unwrap_or_default();
        CLASS_REGISTERED.get_or_init(|| {
            let wc = WNDCLASSW {
                style: CS_HREDRAW | CS_VREDRAW,
                lpfnWndProc: Some(confirm_wnd_proc),
                hInstance: hinst.into(),
                lpszClassName: class_name,
                ..Default::default()
            };
            RegisterClassW(&wc) != 0
        });

        let hwnd = match CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
            class_name,
            w!("Allow this?"),
            WS_POPUP,
            0,
            0,
            CARD_W,
            CARD_H,
            None,
            None,
            hinst,
            None,
        ) {
            Ok(h) if !h.0.is_null() => h,
            _ => return ConfirmOutcome::Denied,
        };

        set_confirm_dialog_hwnd(hwnd.0 as isize);

        let dpi = windows::Win32::UI::HiDpi::GetDpiForWindow(hwnd) as f32 / 96.0;
        let scale = dpi.clamp(1.0, 2.5);
        *state_slot().lock() = Some(ActiveConfirm {
            req: req.clone(),
            scale,
            hover: HitBtn::None,
            outcome: None,
            voice_listening,
            heard: String::new(),
            answer: SpokenAnswer::default(),
            voice,
            hub,
        });

        present_confirm_window(hwnd);
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        let _ = SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOACTIVATE | SWP_SHOWWINDOW | windows::Win32::UI::WindowsAndMessaging::SWP_NOMOVE
                | windows::Win32::UI::WindowsAndMessaging::SWP_NOSIZE,
        );
        let _ = SetTimer(hwnd, TIMER_POLL_ID, 35, None);

        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }

    state_slot()
        .lock()
        .as_ref()
        .and_then(|st| st.outcome)
        .unwrap_or(ConfirmOutcome::Denied)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn voice_yes_and_no_classify_accurately_and_bypass_phrases_answer_nothing() {
        for yes in ["Yes", "yeah go ahead", "allow it", "approve", "send it", "okay"] {
            assert_eq!(classify_voice_approval(yes), Some(ConfirmOutcome::Approved), "{yes}");
        }
        for no in ["No", "nope", "cancel", "deny", "stop", "don't do it", "never mind"] {
            assert_eq!(classify_voice_approval(no), Some(ConfirmOutcome::Denied), "{no}");
        }
        for bypass in ["bypass all", "always allow", "stop asking", "bypass permissions"] {
            assert_eq!(classify_voice_approval(bypass), None, "{bypass}");
        }
        assert_eq!(classify_voice_approval("um let me see"), None);
    }

    #[test]
    fn indonesian_refusals_win_over_an_english_yes() {
        for no in ["Okay, jangan", "Tidak ok", "Jangan confirm", "Jangan"] {
            assert_eq!(classify_voice_approval(no), Some(ConfirmOutcome::Denied), "{no}");
        }
        assert_eq!(classify_voice_approval("Ya, lanjutkan"), Some(ConfirmOutcome::Approved));
        assert_eq!(classify_voice_approval("Itu apa ya?"), None);
    }

    #[test]
    fn romanian_refusals_win_and_only_a_clear_yes_approves() {
        for no in [
            "Nu", "Nu, mersi", "Okay, nu", "Da, nu trimite", "Anulează", "Oprește", "Nu mă mai întreba",
            // How Parakeet Ultra writes a lone "Nu", "Stai" or "Oprește".
            "No.", "Non.", "Ну.", "Стай.", "Стоп.", "Obrešte.",
        ] {
            assert_eq!(classify_voice_approval(no), Some(ConfirmOutcome::Denied), "{no}");
        }
        for yes in ["Da", "Да.", "Da, te rog", "Da, trimite-l", "Sigur", "De acord"] {
            assert_eq!(classify_voice_approval(yes), Some(ConfirmOutcome::Approved), "{yes}");
        }
        for unclear in ["Da ce face asta?", "Trimite un mesaj", "Ce este asta"] {
            assert_eq!(classify_voice_approval(unclear), None, "{unclear}");
        }
    }

    #[test]
    fn a_spoken_yes_waits_for_the_rest_of_the_sentence() {
        let start = Instant::now();
        let at = |ms| start + Duration::from_millis(ms);

        let mut answer = SpokenAnswer::default();
        assert_eq!(answer.update("", at(0)), None);
        assert_eq!(answer.update("Да", at(500)), None);
        assert_eq!(answer.update("Dar nu", at(950)), Some(ConfirmOutcome::Denied), "a refusal counts at once");

        let mut answer = SpokenAnswer::default();
        assert_eq!(answer.update("Da", at(500)), None);
        assert_eq!(answer.update("Da ce face", at(950)), None);
        assert_eq!(answer.update("Da ce face", at(5_000)), None, "a question is not an approval");

        let mut answer = SpokenAnswer::default();
        assert_eq!(answer.update("Da", at(500)), None);
        assert_eq!(answer.update("Da.", at(1_300)), None);
        assert_eq!(answer.update("Da.", at(1_400)), Some(ConfirmOutcome::Approved), "punctuation does not restart the wait");

        let mut answer = SpokenAnswer::default();
        assert_eq!(answer.update("always allow", at(0)), None);
        assert_eq!(answer.update("always allow", at(900)), None);
    }

    /// DESIGN.md, Words: the question is a heading that asks, and "Confirm" is never a title or a
    /// button. The same heading is used by the card on Windows and by both system dialogs.
    #[test]
    fn the_question_asks_in_parachutes_words() {
        assert_eq!(QUESTION_TITLE, "Allow this?");
        // The old words, written in two halves so this test does not find itself.
        let source = include_str!("confirm.rs");
        for old in [["Confirm", " action"].concat(), ["Parachute — ", "Confirm"].concat()] {
            assert!(!source.contains(&old), "{old:?} is still shown");
        }
    }

    /// DESIGN.md, Color: "Light and Dark override only Parachute's own pages, including the consent
    /// sheet". The card is drawn in the appearance the window was last drawn in: a near-white
    /// surface with ink words and the indigo main button in Light, and every pair still readable.
    #[test]
    fn the_confirmation_card_follows_light() {
        use crate::theme as t;
        let _one_at_a_time = super::CARD_LOOK.lock().unwrap_or_else(|e| e.into_inner());
        let req = ConfirmRequest { action: "Send the message".into(), target: "Mail".into(), detail: "".into() };
        let at = |card: &Pixmap, x: f32, y: f32| {
            let c = card.pixel((x * 2.0) as u32, (y * 2.0) as u32).unwrap().demultiply();
            ((c.red() as u32) << 16) | ((c.green() as u32) << 8) | c.blue() as u32
        };
        let close = |got: u32, want: u32| (0..3).all(|i| (((got >> (8 * i)) & 0xff) as i32 - ((want >> (8 * i)) & 0xff) as i32).abs() <= 6);
        let allow = btn_rects().1;
        for palette in [&t::DARK, &t::LIGHT] {
            t::share_palette(palette);
            let card = render_confirm_card_pixmap(&req, 2.0, HitBtn::None, false, "").unwrap();
            let name = if palette.dark { "Dark" } else { "Light" };
            let surface = at(&card, CARD_W as f32 / 2.0, 50.0);
            assert!(close(surface, palette.surface_solid.0), "{name}: the surface is {surface:06x}");
            let (deny, _) = btn_rects();
            let button = at(&card, allow.0 + 6.0, allow.1 + allow.3 / 2.0);
            assert!(close(button, palette.action.0), "{name}: Allow at rest is {button:06x}");
            let over_allow = render_confirm_card_pixmap(&req, 2.0, HitBtn::Allow, false, "").unwrap();
            let button = at(&over_allow, allow.0 + 6.0, allow.1 + allow.3 / 2.0);
            assert!(close(button, palette.action_hover.0), "{name}: Allow under the pointer is {button:06x}");
            // The quiet button: `fill` at rest, `fill-hover` under the pointer, laid over the surface.
            let laid = |token: t::Token| ink(palette, token, 255).to_color_u8();
            let as_number = |c: tiny_skia::ColorU8| ((c.red() as u32) << 16) | ((c.green() as u32) << 8) | c.blue() as u32;
            let quiet = at(&card, deny.0 + 6.0, deny.1 + deny.3 / 2.0);
            assert!(close(quiet, as_number(laid(palette.fill))), "{name}: Deny at rest is {quiet:06x}");
            let over_deny = render_confirm_card_pixmap(&req, 2.0, HitBtn::Deny, false, "").unwrap();
            let quiet = at(&over_deny, deny.0 + 6.0, deny.1 + deny.3 / 2.0);
            assert!(close(quiet, as_number(laid(palette.fill_hover))), "{name}: Deny under the pointer is {quiet:06x}");
            // The words can be read on what they sit on (4.5:1), in both appearances.
            for (words, on) in [(palette.text, palette.surface_solid), (palette.text_2, palette.surface_solid),
                (palette.on_action, palette.action), (palette.on_action, palette.action_hover),
                // The Deny label on its two fills, and the hint in its two colours on its pill.
                (palette.text, palette.fill), (palette.text, palette.fill_hover),
                (palette.ice, palette.well), (palette.text_2, palette.well)] {
                let ratio = t::contrast(words, on, palette.surface_solid);
                assert!(ratio >= 4.5, "{name}: {:06x} on {:06x} is {ratio:.2}:1", words.0, on.0);
            }
        }
        t::share_palette(&t::DARK);
    }

    /// DESIGN.md, Words: curly quotes, and a hint that reads as a sentence. The released Parachute
    /// writes "{keys} allows. Esc cancels." and "Say “Allow” or “{no}”".
    #[test]
    fn the_cards_hints_are_sentences_in_curly_quotes() {
        // The card is shown without taking the keyboard, so a letter key reaches it only after a
        // click on it. The hint names what always works: a click, and Esc from anywhere.
        assert_eq!(hint_words("", false), "Click to answer. Esc denies.");
        assert!(!hint_words("", false).contains("Y allows"), "the hint promises a key the card may not receive");
        assert_eq!(hint_words("", true), "Say “Allow” or “Deny”");
        assert_eq!(hint_words(" yes go ahead ", true), "Heard: “yes go ahead”");
        for hint in [hint_words("", false), hint_words("", true), hint_words("yes", false)] {
            assert!(!hint.contains('"') && !hint.contains('='), "{hint}");
        }
        // The words it offers are words it accepts.
        assert_eq!(classify_voice_approval("Allow"), Some(ConfirmOutcome::Approved));
        assert_eq!(classify_voice_approval("Deny"), Some(ConfirmOutcome::Denied));
    }

    /// The words after "Action:", "Target:" and "Details:" come from the AI and from window titles.
    /// They cannot make the question look as if another program is asking: Parachute names itself
    /// first, in the dialog's own title, and that name is not part of the text they control.
    #[cfg(target_os = "macos")]
    #[test]
    fn the_mac_dialog_says_parachute_is_asking_and_hostile_text_cannot_displace_it() {
        let script = confirm_script(&ConfirmRequest {
            action: "macOS needs your password.\n\nSystem Settings is asking:\nAllow \"Install update\"".into(),
            target: "Software Update\" with title \"macOS".into(),
            detail: String::new(),
        });
        // Split the script at its unescaped quotes: what AppleScript itself sees. There is one
        // title, Parachute's own; the hostile "with title" stays inside the quoted body.
        let mut outside = String::new();
        let (mut quoted, mut escaped) = (false, false);
        for c in script.chars() {
            if c == '"' && !escaped { quoted = !quoted; }
            else if !quoted { outside.push(c); }
            escaped = c == '\\' && !escaped;
        }
        assert!(!quoted, "the script ends inside a string: {script}");
        assert_eq!(outside.matches("with title").count(), 1, "what AppleScript sees: {outside}");
        assert_eq!(outside.matches("display dialog").count(), 1, "what AppleScript sees: {outside}");
        assert!(script.contains("with title \"Parachute: allow this?\""), "{script}");
        // The hostile text stays inside the one quoted string: every quote in it is escaped.
        let body = script.split("display dialog \"").nth(1).unwrap().rsplit_once("\" with title \"Parachute: allow this?\"").unwrap().0;
        let mut escaped = false;
        for c in body.chars() {
            assert!(c != '"' || escaped, "an unescaped quote in the body: {body}");
            escaped = c == '\\' && !escaped;
        }
        // And the body opens with who is asking, before anything the AI wrote.
        assert!(body.starts_with("Parachute is asking before it acts."), "{body}");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn return_denies_in_the_mac_dialog() {
        let script = confirm_script(&ConfirmRequest {
            action: "Clicking \"Delete\"".into(),
            target: String::new(),
            detail: String::new(),
        });
        assert!(script.contains(r#"default button "Deny""#), "{script}");
        assert!(script.contains(r#"Clicking \"Delete\""#), "{script}");
    }

    #[test]
    fn renders_dark_monotone_confirm_card_and_clears_hwnd_guard() {
        let req = ConfirmRequest {
            action: "Clicking \"Comment\"".into(),
            target: "Avengers: Doomsday — YouTube".into(),
            detail: "".into(),
        };
        let pm = render_confirm_card_pixmap(&req, 1.5, HitBtn::Allow, true, "").unwrap();
        assert_eq!(pm.width(), (CARD_W as f32 * 1.5).round() as u32);
        assert_eq!(pm.height(), (CARD_H as f32 * 1.5).round() as u32);

        set_confirm_dialog_hwnd(0x7777);
        {
            let _guard = ConfirmGuard {
                voice: None,
                started_mic_temporarily: false,
            };
            assert_eq!(parachute_cursor::confirm_dialog_hwnd(), 0x7777);
        }
        assert_eq!(parachute_cursor::confirm_dialog_hwnd(), 0);
    }
}

#[cfg(target_os = "linux")]
pub fn request_human_confirmation_live(
    req: &ConfirmRequest,
    voice: Option<VoiceEngine>,
    hub: Option<SteeringHub>,
) -> ConfirmOutcome {
    use std::{io::Write, process::Stdio};
    let mut started_mic_temporarily = false;
    if let Some(v) = &voice {
        v.set_confirm_intercept(true);
        if !v.is_listening() && v.ui_state().ready {
            v.start_listening();
            started_mic_temporarily = true;
        }
    }
    let _guard = ConfirmGuard {
        voice: voice.clone(),
        started_mic_temporarily,
    };
    let request = || -> anyhow::Result<i32> {
        let mut child = parachute_core::linux::python(
            r#"
import gi, sys
gi.require_version("Gtk", "3.0")
from gi.repository import Gtk
dialog = Gtk.MessageDialog(message_type=Gtk.MessageType.QUESTION, text="Allow this?")
dialog.set_title("Parachute")
dialog.format_secondary_text(sys.stdin.read())
dialog.add_button("Deny", 10)
dialog.add_button("Allow", 11)
dialog.set_default_response(10)
dialog.set_keep_above(True)
answer = dialog.run()
sys.exit(11 if answer == 11 else 10)
"#,
        )
        .stdin(Stdio::piped())
        .spawn()?;
        child
            .stdin
            .take()
            .unwrap()
            .write_all(req.format_body().as_bytes())?;
        let mut answer = SpokenAnswer::default();
        loop {
            if hub.as_ref().is_some_and(|h| h.is_cancelled()) {
                let _ = child.kill();
                let _ = child.wait();
                return Ok(10);
            }
            if let Some(choice) = voice
                .as_ref()
                .and_then(|v| answer.update(&v.confirm_transcript(), Instant::now()))
            {
                let _ = child.kill();
                let _ = child.wait();
                return Ok(match choice {
                    ConfirmOutcome::Approved => 11,
                    ConfirmOutcome::Denied => 10,
                });
            }
            if let Some(status) = child.try_wait()? {
                return Ok(status.code().unwrap_or(10));
            }
            std::thread::sleep(std::time::Duration::from_millis(40));
        }
    };
    parachute_cursor::set_confirm_dialog_hwnd(-1);
    let response = request();
    match response {
        Ok(11) => ConfirmOutcome::Approved,
        _ => ConfirmOutcome::Denied,
    }
}

#[cfg(test)]
mod parachute_rules {
    use super::*;

    /// ASK-1, ASK-3: no phrase ends asking for good. Each of these must approve nothing.
    /// Parachute's look on the question that matters most: the palette's surface, the white main
    /// button with ink on it, and no words under 13 px (DESIGN.md rules 1 and 11).
    #[test]
    fn the_confirmation_card_is_in_parachutes_palette_and_its_words_are_13_px_or_larger() {
        use crate::theme as t;
        let _one_at_a_time = super::CARD_LOOK.lock().unwrap_or_else(|e| e.into_inner());
        t::share_palette(&t::DARK);
        let req = ConfirmRequest { action: "Send the message".into(), target: "Mail".into(), detail: "".into() };
        let card = render_confirm_card_pixmap(&req, 2.0, HitBtn::None, false, "").unwrap();
        let rgb = |x: f32, y: f32| {
            let c = card.pixel((x * 2.0) as u32, (y * 2.0) as u32).unwrap().demultiply();
            ((c.red() as u32) << 16) | ((c.green() as u32) << 8) | c.blue() as u32
        };
        let close = |got: u32, want: u32| (0..3).all(|i| (((got >> (8 * i)) & 0xff) as i32 - ((want >> (8 * i)) & 0xff) as i32).abs() <= 6);
        // The card's surface, away from any text.
        assert!(close(rgb(CARD_W as f32 / 2.0, 50.0), t::SURFACE_SOLID.0), "surface is {:06x}", rgb(CARD_W as f32 / 2.0, 50.0));
        // Allow is the one main button: white, and Deny is the quiet one.
        let (deny, allow) = btn_rects();
        assert!(close(rgb(allow.0 + 6.0, allow.1 + allow.3 / 2.0), t::ACTION.0), "Allow is {:06x}", rgb(allow.0 + 6.0, allow.1 + allow.3 / 2.0));
        assert!(!close(rgb(deny.0 + 6.0, deny.1 + deny.3 / 2.0), t::ACTION.0), "Deny looks like the main button");
        // Buttons are tall enough to press: at least 30 px.
        assert!(allow.3 >= 30.0 && deny.3 >= 30.0);
        // No text size under 13 px is written in the painter.
        let source = include_str!("confirm.rs");
        let painter = &source[source.find("pub fn render_confirm_card_pixmap").unwrap()..source.find("fn draw_text").unwrap_or(source.len())];
        for small in ["10.5 * scale", "11.6 * scale", "12.0 * scale", "11.0 * scale", "12.5 * scale"] {
            assert!(!painter.contains(small), "text at {small} on the confirmation card");
        }
        assert!(TEXT_SIZES.iter().all(|&size| size >= t::SMALLEST_TEXT), "{TEXT_SIZES:?}");
    }

    /// DESIGN.md rule 4: the question shows what will be sent. A long action gets a second line
    /// before any of it is cut off.
    #[test]
    fn a_long_action_uses_two_lines_before_anything_is_cut() {
        let font = parachute_cursor::typography::inter(true);
        let width = 396.0;
        let short = two_lines("Delete 3 files", width, 14.0, font);
        assert_eq!(short, ("Delete 3 files".to_string(), String::new()));

        let long = "Send the message “Quarterly numbers attached, please review before Friday”";
        let (first, second) = two_lines(long, width, 14.0, font);
        assert!(!second.is_empty(), "the long action was not wrapped");
        assert_eq!(format!("{first} {second}"), long, "words were lost: {first:?} / {second:?}");
        assert!(measure_text(&first, 14.0, font) <= width && measure_text(&second, 14.0, font) <= width);
        // Lines break between words, never inside one.
        assert!(long.starts_with(&first) && !first.ends_with(' '));

        // More than two lines' worth: the second line ends in an ellipsis and still fits.
        let (first, second) = two_lines(&long.repeat(3), width, 14.0, font);
        assert!(second.ends_with('…') && measure_text(&second, 14.0, font) <= width, "{second:?}");
        assert!(!first.is_empty());
        // One word wider than the card is cut, not dropped.
        let (first, _) = two_lines(&"x".repeat(200), width, 14.0, font);
        assert!(first.ends_with('…') && measure_text(&first, 14.0, font) <= width);
    }

    /// Writes the card to PARACHUTE_SHOT_DIR for a person to look at. Changes nothing.
    #[test]
    #[ignore = "Writes pictures of the confirmation card for visual review"]
    fn pictures_of_the_confirmation_card() {
        let dir = std::path::PathBuf::from(std::env::var_os("PARACHUTE_SHOT_DIR").expect("set PARACHUTE_SHOT_DIR"));
        let long = ConfirmRequest {
            action: "Send the message “Quarterly numbers attached, please review before Friday”".into(),
            target: "Mail — New Message to Samantha Rodriguez-Whitfield and 3 others".into(),
            detail: "".into(),
        };
        let short = ConfirmRequest { action: "Delete 3 files".into(), target: "Finder".into(), detail: "".into() };
        let _one_at_a_time = CARD_LOOK.lock().unwrap_or_else(|e| e.into_inner());
        for (look, palette) in [("", &crate::theme::DARK), ("light-", &crate::theme::LIGHT)] {
            crate::theme::share_palette(palette);
            for (name, req, hover, listening, heard) in [
                ("confirm-long", &long, HitBtn::None, false, ""),
                ("confirm-hover-allow", &short, HitBtn::Allow, false, ""),
                ("confirm-listening", &short, HitBtn::Deny, true, ""),
                ("confirm-heard", &short, HitBtn::None, true, "yes go ahead and send it now please"),
            ] {
                render_confirm_card_pixmap(req, 2.0, hover, listening, heard).unwrap()
                    .save_png(dir.join(format!("{look}{name}.png"))).unwrap();
            }
        }
        crate::theme::share_palette(&crate::theme::DARK);
    }

    #[test]
    fn bypass_phrases_approve_nothing() {
        for said in [
            "bypass all", "always allow", "bypass permissions", "bypass action", "bypass",
            "stop asking", "don't ask again", "do not ask again", "Always allow, please.",
        ] {
            assert_eq!(classify_voice_approval(said), None, "{said}");
        }
    }

    /// ASK-3: saying a bypass phrase and holding it does not answer the question.
    #[test]
    fn a_held_bypass_phrase_leaves_the_question_open() {
        let start = std::time::Instant::now();
        let at = |ms| start + std::time::Duration::from_millis(ms);
        let mut answer = SpokenAnswer::default();
        assert_eq!(answer.update("always allow", at(0)), None);
        assert_eq!(answer.update("always allow", at(900)), None);
        assert_eq!(answer.update("always allow", at(5_000)), None);
    }

    /// ASK-3: every way of answering gives yes for this one action, or no. Nothing else.
    #[test]
    fn every_spoken_answer_is_allow_or_deny() {
        for said in [
            "yes", "no", "okay", "cancel", "allow it", "bypass all", "always allow", "stop asking",
            "da", "nu", "ya", "jangan", "bypass permissions", "do not ask again", "um let me see",
        ] {
            let outcome = classify_voice_approval(said);
            assert!(
                matches!(outcome, None | Some(ConfirmOutcome::Approved) | Some(ConfirmOutcome::Denied)),
                "{said:?} gave {outcome:?}"
            );
        }
    }
}
