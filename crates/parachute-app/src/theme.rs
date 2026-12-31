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
/// A switch that is off.
pub const OFF: Token = Token(0x5b5b66, 255);

// ── Status. Never the only carrier of a meaning ──
pub const OK: Token = Token(0x4cc38a, 255);
pub const WARN: Token = Token(0xe0b04a, 255);
pub const STOP: Token = Token(0xff7b84, 255);

// ── Brand. The gradient runs pink, magenta, purple, indigo, blue, in that order ──
pub const BRAND: [u32; 5] = [0xff4fa0, 0xe8398c, 0x8d3fbf, 0x4b55d6, 0x2f7fe0];
/// Where each of the five sits along the gradient.
pub const BRAND_STOPS: [f32; 5] = [0.0, 0.25, 0.5, 0.72, 1.0];
/// Light around the main button and the voice. CollectivIQ pink.
pub const GLOW: Token = Token(0xff4fa0, 0x80);
/// The one soft shadow under a surface.
pub const SHADOW: Token = Token(0x050508, 0xa6);

// ── Corners: smaller as things nest ──
pub const RADIUS_WINDOW: f32 = 24.;
pub const RADIUS_SHEET: f32 = 22.;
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
/// A setup screen arriving.
pub const ARRIVE_MS: u64 = 700;
/// The long climb between setup steps.
pub const CLIMB_MS: u64 = 1400;
pub const EASE_OUT: [f32; 4] = [0.2, 0.8, 0.2, 1.0];

/// How long a movement takes. Nothing moves while motion is paused.
pub const fn duration_ms(ms: u64, paused: bool) -> u64 {
    if paused { 0 } else { ms }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// WCAG 2 contrast of `text` on `surface`. A see-through colour is first laid over `under`.
    fn contrast(text: Token, surface: Token, under: Token) -> f64 {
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
    fn timing_follows_the_guide_and_stops_when_motion_is_paused() {
        assert_eq!((QUICK_MS, MOVE_MS, ARRIVE_MS, CLIMB_MS), (200, 400, 700, 1400));
        assert_eq!(EASE_OUT, [0.2, 0.8, 0.2, 1.0]);
        for ms in [QUICK_MS, MOVE_MS, ARRIVE_MS, CLIMB_MS] {
            assert_eq!(duration_ms(ms, false), ms);
            assert_eq!(duration_ms(ms, true), 0, "paused motion still moves");
        }
        // Corners get smaller as things nest.
        assert!(RADIUS_WINDOW > RADIUS_SHEET && RADIUS_SHEET > RADIUS_CARD && RADIUS_CARD > RADIUS_TILE && RADIUS_TILE > RADIUS_CONTROL);
        assert_eq!((RADIUS_CARD, RADIUS_TILE, RADIUS_CONTROL), (20., 14., 10.));
        assert!(SMALLEST_TEXT >= 13., "nothing smaller than 13 px");
    }
}
