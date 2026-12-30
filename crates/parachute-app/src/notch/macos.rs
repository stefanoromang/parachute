//! AppKit host for the notch. A worker thread runs the animation, the main thread owns the panel.
use super::*;
use crate::companion::CompanionState;
use parachute_cursor::panel::{image_from_pixmap, new_panel, on_main, show_image};
use objc2::rc::Retained;
use objc2::{define_class, msg_send, AnyThread, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{NSEvent, NSPanel, NSScreen, NSTrackingArea, NSTrackingAreaOptions, NSView};
use objc2_foundation::{NSPoint, NSRect, NSSize};
use parking_lot::Mutex;
use rune::{AppHandle, Shortcut, ShortcutId, Tray, TrayEvent, TrayIcon, TrayItem, TraySpec};
use std::cell::RefCell;
use std::sync::atomic::AtomicU32;
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};

pub(super) use parachute_cursor::panel::escape_down;

const FRAME: Duration = Duration::from_millis(16);
// Only poll between frames on multi-display setups. Keep the slower refresh for
// display reconfiguration, menu bar changes and single-display desktops.
const POINTER_CHECK: Duration = Duration::from_millis(100);
static FOLLOW_BOUNDS: Mutex<Option<NSRect>> = Mutex::new(None);
const IDLE_CHECK: Duration = Duration::from_millis(1500);

/// The panel lives on the main thread, so there is nothing to carry around here.
#[derive(Clone, Copy)]
pub(super) struct Window;

enum Input {
    Wake,
    Toggle,
    Lens,
    ToggleMode,
    Hover(f64, f64),
    Leave,
    Click(f64, f64),
}

static INPUT: OnceLock<Sender<Input>> = OnceLock::new();
static BACKING_SCALE: AtomicU32 = AtomicU32::new(0);
// Keep the panel placement in sync with the rounded or flat pixels it displays.
struct NotchFrame {
    pixels: Pixmap,
    floating: bool,
}

/// Only the newest frame matters when the main thread falls behind.
static NEXT_FRAME: Mutex<Option<(NotchFrame, f32)>> = Mutex::new(None);
static HOTKEY: Mutex<Option<(AppHandle<CompanionState>, Option<ShortcutId>)>> = Mutex::new(None);

thread_local! {
    static UI: RefCell<Option<(Retained<NSPanel>, Option<Tray>)>> = const { RefCell::new(None) };
}

fn send(input: Input) {
    if let Some(tx) = INPUT.get() {
        let _ = tx.send(input);
    }
}

pub fn wake() {
    send(Input::Wake);
}

define_class!(
    #[unsafe(super(NSView))]
    #[thread_kind = MainThreadOnly]
    struct NotchView;

    impl NotchView {
        // The app is usually in the background, so the first click has to count.
        #[unsafe(method(acceptsFirstMouse:))]
        fn accepts_first_mouse(&self, _event: Option<&NSEvent>) -> bool {
            true
        }

        #[unsafe(method(mouseMoved:))]
        fn mouse_moved(&self, event: &NSEvent) {
            let (x, y) = self.top_left(event);
            send(Input::Hover(x, y));
        }

        #[unsafe(method(mouseExited:))]
        fn mouse_exited(&self, _event: &NSEvent) {
            send(Input::Leave);
        }

        #[unsafe(method(mouseDown:))]
        fn mouse_down(&self, event: &NSEvent) {
            let (x, y) = self.top_left(event);
            send(Input::Click(x, y));
        }

        #[unsafe(method(rightMouseUp:))]
        fn right_mouse_up(&self, _event: &NSEvent) {
            send(Input::ToggleMode);
        }
    }
);

impl NotchView {
    fn top_left(&self, event: &NSEvent) -> (f64, f64) {
        let at = self.convertPoint_fromView(event.locationInWindow(), None);
        (at.x, self.bounds().size.height - at.y)
    }
}

// AppKit uses global points with the Y axis pointing up. Include the top and
// left edges so a pointer on a shared edge belongs to exactly one display.
fn contains_pointer(bounds: NSRect, point: NSPoint) -> bool {
    point.x >= bounds.origin.x && point.x < bounds.origin.x + bounds.size.width
        && point.y > bounds.origin.y && point.y <= bounds.origin.y + bounds.size.height
}

fn pointer_screen(mtm: MainThreadMarker) -> Option<Retained<NSScreen>> {
    let screens = NSScreen::screens(mtm);
    let primary = screens.firstObject()?;
    let mut bounds = FOLLOW_BOUNDS.lock();
    if screens.count() < 2 {
        *bounds = None;
        return Some(primary);
    }
    // Don't chase the temporary cursor moves used by desktop automation.
    let synthetic = parachute_cursor::input::is_synthetic_pointer_active();
    let point = NSEvent::mouseLocation();
    let screen = screens.into_iter().find(|screen| {
        if synthetic && bounds.is_some() {
            Some(screen.frame()) == *bounds
        } else {
            contains_pointer(screen.frame(), point)
        }
    }).unwrap_or(primary);
    *bounds = Some(screen.frame());
    Some(screen)
}

fn create(mtm: MainThreadMarker, open_companion: Arc<AtomicBool>, quit: Arc<AtomicBool>) {
    if let Some(screen) = pointer_screen(mtm) {
        BACKING_SCALE.store((screen.backingScaleFactor() as f32).to_bits(), Ordering::Relaxed);
    }
    let panel = new_panel(mtm, "Parachute Dynamic Notch");
    let view: Retained<NotchView> = unsafe { msg_send![NotchView::alloc(mtm), init] };
    let area = unsafe {
        NSTrackingArea::initWithRect_options_owner_userInfo(
            NSTrackingArea::alloc(),
            NSRect::ZERO,
            NSTrackingAreaOptions::MouseMoved
                | NSTrackingAreaOptions::MouseEnteredAndExited
                | NSTrackingAreaOptions::ActiveAlways
                | NSTrackingAreaOptions::InVisibleRect,
            Some(&view),
            None,
        )
    };
    view.addTrackingArea(&area);
    view.setWantsLayer(true);
    panel.setContentView(Some(&view));
    panel.setIgnoresMouseEvents(false);

    let logo = include_bytes!(concat!(env!("OUT_DIR"), "/logo.rgba")).to_vec();
    let spec = TraySpec::new("parachute", "Parachute", TrayIcon::rgba(256, 256, logo))
        .tooltip("Parachute · Click to toggle the mic · Right-click to open or quit")
        .menu(vec![
            TrayItem::action(TrayCommand::Open.id().to_string(), "Open Parachute"),
            TrayItem::action(TrayCommand::Quit.id().to_string(), "Quit Parachute"),
        ]);
    let tray = Tray::new(spec, move |event| match event {
        TrayEvent::Activate { .. } => send(Input::Toggle),
        TrayEvent::Menu(id) => {
            if let Some(command) = id.parse().ok().and_then(TrayCommand::from_id) {
                command.signal(&open_companion, &quit);
            }
        }
        _ => {}
    });
    if let Err(e) = &tray {
        tracing::warn!("Menu bar icon unavailable: {e}");
    }
    TRAY_READY.store(tray.is_ok(), Ordering::Release);
    UI.set(Some((panel, tray.ok())));
}

pub(super) fn run_notch_window(shared: Arc<NotchShared>) -> Result<()> {
    let (tx, rx) = channel();
    INPUT.set(tx).map_err(|_| anyhow!("The notch is already running"))?;
    let (open_companion, quit) = (Arc::clone(&shared.open_companion), Arc::clone(&shared.quit));
    on_main(move |mtm| create(mtm, open_companion, quit));
    wake();

    let mut next_frame = Instant::now();
    let mut next_check = Instant::now();
    loop {
        let animating = state_slot().lock().as_ref().is_some_and(|st| st.timer_running);
        let deadline = if animating {
            next_frame
        } else if FOLLOW_BOUNDS.lock().is_some() {
            next_check.min(Instant::now() + POINTER_CHECK)
        } else {
            next_check
        };
        match rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok(input) => handle(input),
            Err(RecvTimeoutError::Timeout) => {
                if !animating && Instant::now() < next_check {
                    if parachute_cursor::input::is_synthetic_pointer_active()
                        || FOLLOW_BOUNDS.lock().is_none_or(|rect| contains_pointer(rect, NSEvent::mouseLocation()))
                    {
                        continue;
                    }
                }
                if let Some(st) = state_slot().lock().as_mut() {
                    st.scale = f32::from_bits(BACKING_SCALE.load(Ordering::Relaxed)).max(1.0);
                }
                next_check = Instant::now() + IDLE_CHECK;
                if animating {
                    next_frame = Instant::now() + FRAME;
                    tick_notch_animation(Window);
                } else {
                    render_and_present(Window);
                }
            }
            Err(RecvTimeoutError::Disconnected) => return Ok(()),
        }
    }
}

fn handle(input: Input) {
    match input {
        Input::Toggle => toggle_mic(Window),
        Input::Lens => trigger_dive_lens_point(Window),
        Input::ToggleMode => toggle_notch_mode(Window),
        Input::Wake => {
            if let Some(st) = state_slot().lock().as_mut() {
                st.last_tick = Instant::now();
                ensure_timer(Window, st, true);
            }
        }
        Input::Click(x, y) => {
            let (x, y) = pixels(x, y);
            handle_notch_click(Window, x, y);
        }
        Input::Hover(x, y) => {
            let (x, y) = pixels(x, y);
            hover(|st| {
                st.tracking_mouse = true;
                update_hover(st, x, y);
            });
        }
        Input::Leave => hover(|st| {
            st.tracking_mouse = false;
            st.hovered_row = None;
            st.hovered_stop = false;
            st.hovered_hide = false;
        }),
    }
}

/// Mouse events arrive in points. The shared hit test expects painted pixels.
fn pixels(x: f64, y: f64) -> (i32, i32) {
    let scale = state_slot().lock().as_ref().map_or(1.0, |st| st.scale) as f64;
    ((x * scale) as i32, (y * scale) as i32)
}

fn hover(change: impl FnOnce(&mut NotchWindowState)) {
    let changed = state_slot().lock().as_mut().is_some_and(|st| {
        let before = (st.hovered_row, st.hovered_stop, st.hovered_hide);
        change(st);
        before != (st.hovered_row, st.hovered_stop, st.hovered_hide)
    });
    if changed {
        render_and_present(Window);
    }
}

pub(super) fn ensure_timer(_: Window, st: &mut NotchWindowState, run: bool) {
    st.timer_running = run;
}

/// The next frame shows the panel again.
pub(super) fn hide(_: Window) {
    *FOLLOW_BOUNDS.lock() = None;
    on_main(|_| {
        UI.with_borrow(|ui| {
            if let Some((panel, _)) = ui {
                panel.orderOut(None);
            }
        });
    });
}

pub(super) fn present(_: Window, frame: &Pixmap, scale: f32, floating: bool) {
    let scale = scale.max(1.0);
    let frame = NotchFrame { pixels: frame.clone(), floating };
    if NEXT_FRAME.lock().replace((frame, scale)).is_some() {
        return; // The main thread has yet to draw the frame this one replaces.
    }
    on_main(|mtm| {
        let Some((frame, scale)) = NEXT_FRAME.lock().take() else { return };
        let Some(screen) = pointer_screen(mtm) else { return };
        let backing = (screen.backingScaleFactor() as f32).max(1.0);
        if BACKING_SCALE.swap(backing.to_bits(), Ordering::Relaxed) != backing.to_bits() {
            wake();
        }
        let NotchFrame { pixels: frame, floating } = frame;
        let Some(image) = image_from_pixmap(&frame) else { return };
        let size = NSSize::new(frame.width() as f64 / scale as f64, frame.height() as f64 / scale as f64);
        let bounds = screen.frame();
        let camera = screen.safeAreaInsets().top;
        let inset = if floating {
            floating_inset(bounds, screen.visibleFrame(), camera)
        } else {
            camera
        };
        let rect = below_camera(bounds, inset, size);
        UI.with_borrow(|ui| {
            if let Some((panel, _)) = ui {
                show_image(panel, rect, &image, 1.0);
                if !panel.isVisible() {
                    panel.orderFrontRegardless();
                }
            }
        });
    });
}

fn floating_inset(screen: NSRect, visible: NSRect, camera: f64) -> f64 {
    let top = |rect: NSRect| rect.origin.y + rect.size.height;
    camera.max(top(screen) - top(visible)) + f64::from(FLOATING_GAP)
}

/// Keep the top edge fixed as the panel expands.
fn below_camera(screen: NSRect, inset: f64, size: NSSize) -> NSRect {
    let x = screen.origin.x + (screen.size.width - size.width) / 2.0;
    let y = screen.origin.y + screen.size.height - inset - size.height;
    NSRect::new(NSPoint::new(x, y), size)
}

fn parse_hotkey(spec: &str) -> Result<Shortcut> {
    anyhow::ensure!(spec.contains('+'), "Include Cmd, Ctrl, Option or Shift");
    spec.parse().map_err(|_| anyhow!("Use Cmd, Ctrl, Shift or Option with Space, a letter, number or function key"))
}

/// Global shortcuts need Rune's running event loop, so the companion hands over its handle.
pub fn attach(handle: AppHandle<CompanionState>) {
    let hotkeys = state_slot().lock().as_ref().map(|st| st.shared.config.read().hotkeys.clone());
    let hotkeys = hotkeys.unwrap_or_default();
    let (chord, lens) = (hotkeys.toggle_notch, hotkeys.dive_lens);
    if !parse_hotkey(&lens).is_ok_and(|key| handle.register_shortcut(key, |_, _| send(Input::Lens)).is_ok()) {
        tracing::debug!("Dive Lens shortcut {lens} unavailable.");
    }
    *HOTKEY.lock() = Some((handle, None));
    if let Err(e) = rebind("", &chord) {
        tracing::warn!("Shortcut {chord} unavailable ({e}). Click the notch or change it in Controls.");
    }
}

pub fn registered() -> bool {
    HOTKEY.lock().as_ref().is_some_and(|(_, id)| id.is_some())
}

pub fn rebind(previous: &str, requested: &str) -> Result<()> {
    let chord = parse_hotkey(requested)?;
    let mut slot = HOTKEY.lock();
    let (handle, id) = slot.as_mut().ok_or_else(|| anyhow!("The notch is still starting"))?;
    if id.is_some() && parse_hotkey(previous).ok().as_ref() == Some(&chord) {
        return Ok(());
    }
    let new = handle
        .register_shortcut(chord, |_, _| send(Input::Toggle))
        .map_err(|_| anyhow!("Shortcut unavailable. Try a different combination."))?;
    if let Some(old) = id.replace(new) {
        let _ = handle.unregister_shortcut(old);
    }
    Ok(())
}

/// Rune drops its registrations when its loop ends. This removes the menu bar icon.
pub fn release_shortcut() {
    TRAY_READY.store(false, Ordering::Release);
    HOTKEY.lock().take();
    UI.take();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_shortcuts() {
        for valid in ["Alt+Shift+Space", "Cmd+Shift+K", " Ctrl + alt + k ", "Shift+F9"] {
            assert!(parse_hotkey(valid).is_ok(), "{valid}");
        }
        for invalid in ["", "Alt", "A", "Alt+Shift+X+Y", "Ctrl+Ctrl+K", "Alt+Unknown"] {
            assert!(parse_hotkey(invalid).is_err(), "{invalid}");
        }
    }

    #[test]
    fn floating_clears_menu_and_camera_even_with_a_dock() {
        let screen = NSRect::new(NSPoint::new(0., 100.), NSSize::new(1512., 982.));
        let visible = NSRect::new(NSPoint::new(0., 160.), NSSize::new(1512., 885.));
        assert_eq!(floating_inset(screen, visible, 32.), 47.);
        assert_eq!(floating_inset(screen, visible, 0.), 47.);
        assert_eq!(floating_inset(screen, screen, 32.), 42.);
        assert_eq!(floating_inset(screen, screen, 0.), 10.);
    }

    #[test]
    fn hangs_from_the_camera_housing() {
        let screen = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(1512.0, 982.0));
        let at = |camera| below_camera(screen, camera, NSSize::new(166.0, 26.0)).origin;
        assert_eq!((at(0.0).x, at(0.0).y), (673.0, 956.0));
        assert_eq!(at(32.0).y, 924.0);
    }

    #[test]
    fn follows_side_by_side_and_stacked_displays() {
        let rect = |x, y| NSRect::new(NSPoint::new(x, y), NSSize::new(1440., 900.));
        let displays = [rect(0., 0.), rect(-1440., 0.), rect(0., 900.), rect(0., -900.)];
        for (x, y, expected) in [
            (-1., 500., 1), (0., 500., 0), (900., 900., 0), (900., 901., 2),
            (400., 0., 3), (400., 1., 0), (-1440., 900., 1),
        ] {
            let matches: Vec<_> = displays.iter().enumerate()
                .filter(|(_, rect)| contains_pointer(**rect, NSPoint::new(x, y)))
                .map(|(index, _)| index).collect();
            assert_eq!(matches, [expected]);
        }
        let size = NSSize::new(166., 26.);
        assert_eq!(below_camera(displays[1], 0., size).origin, NSPoint::new(-803., 874.));
        assert_eq!(below_camera(displays[2], 42., size).origin, NSPoint::new(637., 1732.));
    }
}
