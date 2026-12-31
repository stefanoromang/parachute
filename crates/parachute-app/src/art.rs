//! Original, cached Rune artwork. Only the reveal and layout animate.
use rune::{El, Pixels, el};
use std::sync::OnceLock;
use tiny_skia::{Color, Paint, PathBuilder, Pixmap, Stroke, Transform, GradientStop, Point, LinearGradient, SpreadMode};

fn pixels(canvas: Pixmap) -> Pixels {
    let rgba = canvas.pixels().iter().flat_map(|p| {
        let c = p.demultiply();
        [c.red(), c.green(), c.blue(), c.alpha()]
    }).collect();
    Pixels::from_rgba(canvas.width(), canvas.height(), rgba)
}

/// Transparent mark, with the same aspect ratio as the source artwork.
pub fn sidebar_mark(height: f32) -> El {
    static MARK: OnceLock<(Pixels, f32)> = OnceLock::new();
    let (mark, aspect) = MARK.get_or_init(|| {
        let image = Pixmap::decode_png(include_bytes!("../../../assets/cursor.png"))
            .expect("bundled cursor artwork");
        let aspect = image.width() as f32 / image.height() as f32;
        (pixels(image), aspect)
    });
    el().size(height * aspect, height).pixels(mark)
}

/// The ribbon behind the setup heading, drawn for one appearance.
fn ribbon(palette: &crate::theme::Palette) -> Pixmap {
    let mut frame = Pixmap::new(1400, 400).unwrap();
    let mut pen = Paint::default();
    for i in 0..56 {
        let u = i as f32 / 55.;
        let mut path = PathBuilder::new();
        path.move_to(0., 220.);
        path.cubic_to(280., 130. + 175.*u, 415., 490. - 510.*u, 667., 224. - 45.*u);
        path.cubic_to(970., -105. + 478.*u, 1050., 337. - 144.*u, 1400., 182.);
        let alpha = (35. + 132. * (u * std::f32::consts::PI).sin().powi(3)) as u8;
        let stops = [(0., 201, 127, 253, 0), (0.23, 169, 115, 251, alpha),
            (0.44, 255, 157, 197, alpha), (0.54, 255, 205, 146, alpha),
            (0.68, 241, 140, 193, alpha), (0.83, 120, 231, 206, alpha), (1., 120, 234, 212, 0)];
        pen.shader = LinearGradient::new(Point::from_xy(0., 0.), Point::from_xy(1400., 0.),
            stops.map(|(t,r,g,b,a)| GradientStop::new(t,Color::from_rgba8(r,g,b,a))).to_vec(),
            SpreadMode::Pad, Transform::identity()).unwrap();
        let path = path.finish().unwrap();
        frame.stroke_path(&path, &pen, &Stroke {width: 1.35, ..Stroke::default()}, Transform::identity(), None);
    }
    // Place the supplied cursor on a soft core in the ribbon. Parachute: the core is the page's own
    // colour, so it clears the lines behind the icon without showing as a dark smudge in Light.
    let page = palette.page.0;
    for radius in (35..165).rev().step_by(3) {
        pen.set_color(Color::from_rgba8((page >> 16) as u8, (page >> 8) as u8, page as u8, 20));
        frame.fill_path(&PathBuilder::from_circle(700.,200.,radius as f32).unwrap(), &pen,
            tiny_skia::FillRule::Winding, Transform::identity(),None);
    }
    let mark = Pixmap::decode_png(include_bytes!("../../../assets/cursor.png")).unwrap();
    frame.draw_pixmap(0,0,mark.as_ref(),&tiny_skia::PixmapPaint {
        quality: tiny_skia::FilterQuality::Bicubic,..Default::default()
    },Transform::from_row(1.6,0.,0.,1.6,640.,132.),None);
    frame
}

pub fn light(width: f32, reveal: f32) -> El {
    static DARK: OnceLock<Pixels> = OnceLock::new();
    static LIGHT: OnceLock<Pixels> = OnceLock::new();
    let palette = crate::theme::current();
    let picture = if palette.dark { &DARK } else { &LIGHT }.get_or_init(|| pixels(ribbon(palette)));
    el().size(width * (0.6 + 0.4 * reveal), width / 3.5).pixels(picture).opacity(reveal)
}

/// The words "Welcome to", drawn for one appearance.
fn welcome(palette: &crate::theme::Palette) -> Pixmap {
    let font = parachute_cursor::typography::inter(false);
    let mut canvas = Pixmap::new(960, 192).unwrap();
    if let Some(font) = font {
        let word = "Welcome to";
        let size = 129.;
        let width: f32 = parachute_cursor::typography::measure_text(word, size, Some(font));
        // Parachute: the appearance's own text colour, so the words can be read on a light page too.
        let text = palette.text.0;
        parachute_cursor::typography::draw_text(&mut canvas, font, word, size, ((960. - width) / 2.) as i32, 134,
            ((text >> 16) as u8, (text >> 8) as u8, text as u8));
    }
    canvas
}

pub fn signature(t: f32) -> El {
    static DARK: OnceLock<Pixels> = OnceLock::new();
    static LIGHT: OnceLock<Pixels> = OnceLock::new();
    let palette = crate::theme::current();
    let letters = if palette.dark { &DARK } else { &LIGHT }.get_or_init(|| pixels(welcome(palette)));
    el().size(320.,64.).child(el().size(320.*t,64.).clip_rounded(0.1)
        .child(el().size(320.,64.).min_w(320.).pixels(letters)))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The ribbon behind the setup heading carries a soft core for the icon to sit on. That core is
    /// the page's own colour, so it never shows as a smudge: 150 px from the centre (inside the
    /// core, outside the icon) the picture is no darker than a light page and no lighter than a
    /// dark one.
    #[test]
    fn the_core_behind_the_setup_icon_is_the_colour_of_its_page() {
        for palette in [&crate::theme::DARK, &crate::theme::LIGHT] {
            let frame = ribbon(palette);
            let page = palette.page.0;
            let (pr, pg, pb) = ((page >> 16) as i32 & 255, (page >> 8) as i32 & 255, page as i32 & 255);
            // Above the centre, clear of the ribbon's lines and of the icon.
            let px = frame.pixel(700, 60).unwrap().demultiply();
            assert!(px.alpha() > 40, "no core at all in {}", if palette.dark { "Dark" } else { "Light" });
            for (got, want) in [(px.red() as i32, pr), (px.green() as i32, pg), (px.blue() as i32, pb)] {
                assert!((got - want).abs() <= 6, "the core is ({}, {}, {}) on a page of ({pr}, {pg}, {pb})",
                    px.red(), px.green(), px.blue());
            }
        }
    }

    /// "Welcome to" is a picture of words. It is written in the appearance's own text colour, so it
    /// can be read on a light page as well as on a dark one.
    #[test]
    fn welcome_to_is_written_in_the_text_colour_of_its_page() {
        for palette in [&crate::theme::DARK, &crate::theme::LIGHT] {
            let canvas = welcome(palette);
            let text = palette.text.0;
            let want = ((text >> 16) as u8, (text >> 8) as u8, text as u8);
            // The most solid pixel of the lettering.
            let ink = canvas.pixels().iter().max_by_key(|p| p.alpha()).unwrap().demultiply();
            assert!(ink.alpha() > 200, "no lettering was drawn");
            assert_eq!((ink.red(), ink.green(), ink.blue()), want, "in {}", if palette.dark { "Dark" } else { "Light" });
        }
    }
}
