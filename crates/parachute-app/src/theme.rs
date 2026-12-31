//! Parachute's look: the dark palette, corners and timing of the released Parachute
//! (design/tokens.json on the main branch), in CollectivIQ's colours. Nothing else in the app
//! should write a raw colour, corner or duration.

/// One colour as 0xRRGGBB and its opacity, 0 to 255.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Token(pub u32, pub u8);

impl Token {
    pub fn color(self) -> rune::Color {
        rune::Color::srgba((self.0 << 8) | self.1 as u32)
    }
}

// ── Words ──
/// Headings, labels and anything the person must read first.
pub const TEXT: Token = Token(0xf0f0f3, 255);
/// Supporting sentences, values on the right of a row.
pub const TEXT_2: Token = Token(0xc9c9d1, 0xf2);
/// Placeholders and keyboard hints only.
pub const TEXT_3: Token = Token(0xb0b0ba, 0xe6);

// ── Surfaces ──
/// The window behind everything. This app's own: the released Parachute has no full window in Dark.
pub const PAGE: Token = Token(0x0b0b0f, 255);
/// Top and bottom of a Parachute surface: a card, a sheet, a menu.
pub const SURFACE_TOP: Token = Token(0x1b1b21, 0xf7);
pub const SURFACE_BOTTOM: Token = Token(0x121217, 0xfa);
/// A surface without see-through, where the toolkit takes one flat colour.
pub const SURFACE_SOLID: Token = Token(0x16161c, 255);
/// Text fields and segmented controls, set into a surface.
pub const WELL: Token = Token(0x0a0a0d, 0x99);
/// Dividers and the 1 px edge around a surface.
pub const LINE: Token = Token(0xffffff, 0x1f);
/// The edge of a control that has to be found: a field, an off switch, a choice not picked. The
/// only line that reaches 3:1 on a surface; `LINE` groups things and need not.
pub const OUTLINE: Token = Token(0xffffff, 0x80);
/// Secondary buttons and chips, and their hover and pressed state.
pub const FILL: Token = Token(0xffffff, 0x1c);
pub const FILL_HOVER: Token = Token(0xffffff, 0x30);

// ── Actions ──
/// The main button and the words on it.
pub const ACTION: Token = Token(0xffffff, 255);
pub const ACTION_HOVER: Token = Token(0xe6e6ee, 255);
pub const ON_ACTION: Token = Token(0x15151f, 255);
/// Switches that are on, a selected item, marks on the screen. CollectivIQ indigo.
pub const ACCENT: Token = Token(0x4b55d6, 255);
pub const ON_ACCENT: Token = Token(0xffffff, 255);
/// Listening, the field being typed in, keyboard focus. A light pink that reads on dark.
pub const ICE: Token = Token(0xff8fc4, 255);
pub const FOCUS: Token = Token(0xffffff, 255);

// ── Status. Never the only carrier of a meaning ──
pub const OK: Token = Token(0x4cc38a, 255);
pub const WARN: Token = Token(0xe0b04a, 255);
pub const STOP: Token = Token(0xff7b84, 255);

// ── Brand. The gradient runs pink, magenta, purple, indigo, blue, in that order ──
pub const BRAND: [u32; 5] = [0xff4fa0, 0xe8398c, 0x8d3fbf, 0x4b55d6, 0x2f7fe0];
/// Where each of the five sits along the gradient.
pub const BRAND_STOPS: [f32; 5] = [0.0, 0.25, 0.5, 0.72, 1.0];
/// The one soft shadow under a surface.
pub const SHADOW: Token = Token(0x050508, 0xa6);

pub use parachute_core::Appearance;

/// One complete set of colours: every job a colour has, in one appearance.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Palette {
    pub dark: bool,
    pub text: Token,
    pub text_2: Token,
    pub text_3: Token,
    pub page: Token,
    pub surface_top: Token,
    pub surface_bottom: Token,
    pub surface_solid: Token,
    pub well: Token,
    pub line: Token,
    pub outline: Token,
    pub fill: Token,
    pub fill_hover: Token,
    pub action: Token,
    pub action_hover: Token,
    pub on_action: Token,
    pub accent: Token,
    pub on_accent: Token,
    pub ice: Token,
    pub focus: Token,
    pub ok: Token,
    pub warn: Token,
    pub stop: Token,
}

pub const DARK: Palette = Palette {
    dark: true,
    text: TEXT,
    text_2: TEXT_2,
    text_3: TEXT_3,
    page: PAGE,
    surface_top: SURFACE_TOP,
    surface_bottom: SURFACE_BOTTOM,
    surface_solid: SURFACE_SOLID,
    well: WELL,
    line: LINE,
    outline: OUTLINE,
    fill: FILL,
    fill_hover: FILL_HOVER,
    action: ACTION,
    action_hover: ACTION_HOVER,
    on_action: ON_ACTION,
    accent: ACCENT,
    on_accent: ON_ACCENT,
    ice: ICE,
    focus: FOCUS,
    ok: OK,
    warn: WARN,
    stop: STOP,
};

/// The released Parachute's light palette (design/tokens.json, the `light` column). The page is
/// this app's own, a step darker than a surface so cards read as raised.
pub const LIGHT: Palette = Palette {
    dark: false,
    text: Token(0x15151f, 255),
    text_2: Token(0x51515c, 255),
    text_3: Token(0x60606b, 255),
    page: Token(0xf5f5f9, 255),
    surface_top: Token(0xffffff, 0xfa),
    surface_bottom: Token(0xf5f5f9, 0xfc),
    surface_solid: Token(0xfcfcfe, 255),
    well: Token(0xeff0f4, 255),
    line: Token(0xe2e2e8, 255),
    outline: Token(0x777780, 255),
    fill: Token(0xececf2, 255),
    fill_hover: Token(0xdedfea, 255),
    action: Token(0x4b55d6, 255),
    action_hover: Token(0x3840a0, 255),
    on_action: Token(0xffffff, 255),
    accent: ACCENT,
    on_accent: ON_ACCENT,
    ice: Token(0x4b55d6, 255),
    focus: Token(0x4b55d6, 255),
    ok: Token(0x146c46, 255),
    warn: Token(0x835700, 255),
    stop: Token(0xb42e39, 255),
};

/// The palette for the person's choice. `system_dark` is what the computer is set to.
pub const fn palette(choice: Appearance, system_dark: bool) -> &'static Palette {
    match choice {
        Appearance::Light => &LIGHT,
        Appearance::Dark => &DARK,
        Appearance::System => {
            if system_dark {
                &DARK
            } else {
                &LIGHT
            }
        }
    }
}

// The palette being drawn with. The screens ask for colours from hundreds of places that are not
// handed the settings, so the view sets this once before it draws and they read it. It is kept per
// thread: the app draws on one thread, and each test runs on its own, so tests can't disturb
// each other.
thread_local! {
    static IN_USE: std::cell::Cell<bool> = const { std::cell::Cell::new(true) };
}

/// Draw with this palette from now on (on this thread).
pub fn use_palette(palette: &Palette) {
    IN_USE.with(|dark| dark.set(palette.dark));
}

// The appearance the main window was last drawn in, for Parachute's windows that are painted on
// other threads (the question card). Dark until the window has drawn once.
static SHARED_DARK: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(true);

/// Tell Parachute's other windows which appearance is in use.
pub fn share_palette(palette: &Palette) {
    SHARED_DARK.store(palette.dark, std::sync::atomic::Ordering::Relaxed);
}

/// The appearance Parachute's other windows draw in. (Only Windows draws the question card
/// itself; a Mac and Linux show the system's dialog.)
#[cfg_attr(not(windows), allow(dead_code))]
pub fn shared() -> &'static Palette {
    if SHARED_DARK.load(std::sync::atomic::Ordering::Relaxed) { &DARK } else { &LIGHT }
}

/// The palette the screens are drawn with.
pub fn current() -> &'static Palette {
    if IN_USE.with(std::cell::Cell::get) { &DARK } else { &LIGHT }
}

// ── Corners: smaller as things nest ──
pub const RADIUS_CARD: f32 = 20.;
pub const RADIUS_TILE: f32 = 14.;
pub const RADIUS_CONTROL: f32 = 10.;

/// Nothing smaller than this.
pub const SMALLEST_TEXT: f32 = 13.;

// ── Motion: everything eases out, nothing bounces ──
/// Hover, press, a menu opening.
pub const QUICK_MS: u64 = 200;
/// A switch, a width changing.
pub const MOVE_MS: u64 = 400;
pub const EASE_OUT: [f32; 4] = [0.2, 0.8, 0.2, 1.0];

/// WCAG 2 contrast of `text` on `surface`. A see-through colour is first laid over `under`.
#[cfg(test)]
pub fn contrast(text: Token, surface: Token, under: Token) -> f64 {
        fn over(top: Token, bottom: [f64; 3]) -> [f64; 3] {
            let a = top.1 as f64 / 255.;
            let c = [(top.0 >> 16) & 0xff, (top.0 >> 8) & 0xff, top.0 & 0xff].map(|v| v as f64);
            [0, 1, 2].map(|i| c[i] * a + bottom[i] * (1. - a))
        }
        fn luminance(c: [f64; 3]) -> f64 {
            let l = c.map(|v| {
                let v = v / 255.;
                if v <= 0.03928 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) }
            });
            0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]
        }
        let base = over(under, [0., 0., 0.]);
        let back = over(surface, base);
        let (a, b) = (luminance(over(text, back)), luminance(back));
        (a.max(b) + 0.05) / (a.min(b) + 0.05)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_palette_is_the_released_parachutes_dark_one() {
        // design/tokens.json on main, dark column. CollectivIQ: pink, magenta, purple, indigo, blue.
        assert_eq!(TEXT, Token(0xf0f0f3, 255));
        assert_eq!(ACCENT, Token(0x4b55d6, 255), "CollectivIQ indigo");
        assert_eq!(ICE, Token(0xff8fc4, 255));
        assert_eq!(ACTION, Token(0xffffff, 255));
        assert_eq!(ON_ACTION, Token(0x15151f, 255));
        assert_eq!(SURFACE_SOLID, Token(0x16161c, 255));
        assert_eq!(BRAND, [0xff4fa0, 0xe8398c, 0x8d3fbf, 0x4b55d6, 0x2f7fe0], "the gradient, in its order");
        assert_eq!((OK.0, WARN.0, STOP.0), (0x4cc38a, 0xe0b04a, 0xff7b84));
    }

    #[test]
    fn words_can_be_read_on_every_surface_they_sit_on() {
        let page = PAGE;
        // [text, surface, at least]: the pairs the released Parachute checks, plus this app's own surfaces.
        for (name, text, surface, least) in [
            ("text on a surface", TEXT, SURFACE_TOP, 7.0),
            ("supporting text on a surface", TEXT_2, SURFACE_TOP, 4.5),
            ("hints on a surface", TEXT_3, SURFACE_TOP, 4.5),
            ("supporting text, bottom of a surface", TEXT_2, SURFACE_BOTTOM, 4.5),
            ("text on the page", TEXT, PAGE, 7.0),
            ("supporting text on the page", TEXT_2, PAGE, 4.5),
            ("hints on the page", TEXT_3, PAGE, 4.5),
            ("hints in a field", TEXT_3, WELL, 4.5),
            ("supporting text on a hovered row", TEXT_2, FILL_HOVER, 4.5),
            ("white on indigo", ON_ACCENT, ACCENT, 4.5),
            ("ink on the main button", ON_ACTION, ACTION, 7.0),
            ("warning words", WARN, SURFACE_TOP, 4.5),
            ("stop words", STOP, SURFACE_TOP, 4.5),
            ("warning words on the page", WARN, PAGE, 4.5),
            ("done mark", OK, SURFACE_TOP, 3.0),
            ("listening mark", ICE, SURFACE_TOP, 3.0),
        ] {
            let got = contrast(text, surface, page);
            assert!(got >= least, "{name}: {got:.2}:1 is under {least}:1");
        }
    }

    #[test]
    fn timing_and_corners_follow_the_guide() {
        assert_eq!((QUICK_MS, MOVE_MS), (200, 400));
        assert_eq!(EASE_OUT, [0.2, 0.8, 0.2, 1.0]);
        // Corners get smaller as things nest.
        assert!(RADIUS_CARD > RADIUS_TILE && RADIUS_TILE > RADIUS_CONTROL);
        assert_eq!((RADIUS_CARD, RADIUS_TILE, RADIUS_CONTROL), (20., 14., 10.));
        assert!(SMALLEST_TEXT >= 13., "nothing smaller than 13 px");
    }

    #[test]
    fn the_light_palette_is_the_released_parachutes_and_is_readable_too() {
        let l = LIGHT;
        // design/tokens.json on main, light column.
        assert_eq!(l.text, Token(0x15151f, 255));
        assert_eq!(l.text_2, Token(0x51515c, 255));
        assert_eq!(l.text_3, Token(0x60606b, 255));
        assert_eq!(l.surface_solid, Token(0xfcfcfe, 255));
        assert_eq!(l.well, Token(0xeff0f4, 255));
        assert_eq!(l.line, Token(0xe2e2e8, 255));
        // The edge of a control that has to be found. tokens.json: #ffffff80 in Dark, #777780 in Light.
        assert_eq!((DARK.outline, l.outline), (Token(0xffffff, 0x80), Token(0x777780, 255)));
        for palette in [&DARK, &LIGHT] {
            let got = contrast(palette.outline, palette.surface_solid, palette.page);
            assert!(got >= 3.0, "a control's outline is {got:.2}:1 on its card in {}", if palette.dark { "Dark" } else { "Light" });
        }
        assert_eq!((l.fill, l.fill_hover), (Token(0xececf2, 255), Token(0xdedfea, 255)));
        // In Light the main button is CollectivIQ indigo with white on it.
        assert_eq!((l.action, l.action_hover, l.on_action), (Token(0x4b55d6, 255), Token(0x3840a0, 255), Token(0xffffff, 255)));
        assert_eq!(l.focus, Token(0x4b55d6, 255));
        assert_eq!((l.ok, l.warn, l.stop), (Token(0x146c46, 255), Token(0x835700, 255), Token(0xb42e39, 255)));
        // The accent is the same indigo in both, and Dark is unchanged.
        assert_eq!(l.accent, DARK.accent);
        assert_eq!((DARK.text, DARK.action, DARK.page), (TEXT, ACTION, PAGE));

        for (name, text, surface, least) in [
            ("text on a surface", l.text, l.surface_solid, 7.0),
            ("supporting text on a surface", l.text_2, l.surface_solid, 4.5),
            ("hints on a surface", l.text_3, l.surface_solid, 4.5),
            ("text on the page", l.text, l.page, 7.0),
            ("supporting text on the page", l.text_2, l.page, 4.5),
            ("hints on the page", l.text_3, l.page, 4.5),
            ("hints in a field", l.text_3, l.well, 4.5),
            ("supporting text on a hovered row", l.text_2, l.fill_hover, 4.5),
            ("white on the indigo button", l.on_action, l.action, 4.5),
            ("white on indigo", l.on_accent, l.accent, 4.5),
            ("warning words", l.warn, l.surface_solid, 4.5),
            ("stop words", l.stop, l.surface_solid, 4.5),
            ("warning words on the page", l.warn, l.page, 4.5),
            ("done mark", l.ok, l.surface_solid, 3.0),
        ] {
            let got = contrast(text, surface, l.page);
            assert!(got >= least, "light, {name}: {got:.2}:1 is under {least}:1");
        }
    }

    #[test]
    fn the_appearance_setting_picks_the_palette() {
        assert_eq!(palette(Appearance::Dark, false), &DARK);
        assert_eq!(palette(Appearance::Dark, true), &DARK);
        assert_eq!(palette(Appearance::Light, false), &LIGHT);
        assert_eq!(palette(Appearance::Light, true), &LIGHT);
        // System follows the computer.
        assert_eq!(palette(Appearance::System, true), &DARK);
        assert_eq!(palette(Appearance::System, false), &LIGHT);
        // An old settings file with no appearance starts Dark, as the app always was.
        assert_eq!(Appearance::default(), Appearance::Dark);
        for (text, want) in [("light", Appearance::Light), ("dark", Appearance::Dark), ("system", Appearance::System)] {
            assert_eq!(serde_json::from_str::<Appearance>(&format!("\"{text}\"")).unwrap(), want);
            assert_eq!(serde_json::to_string(&want).unwrap(), format!("\"{text}\""));
        }
    }
}

