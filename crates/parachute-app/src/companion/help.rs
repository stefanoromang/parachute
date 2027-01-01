//! Parachute: How to use. A read-only page: the steps for a first-time person, the story behind
//! the app, and the license and trademark notice. It says only what this build does.
use super::*;

/// One part of the story (build-templates.md, "The story").
pub(super) struct Step {
    pub label: &'static str,
    pub headline: &'static str,
    pub paragraph: &'static str,
    pub tag: &'static str,
}

pub(super) struct Story {
    pub subtitle: &'static str,
    pub spoiler: &'static str,
    pub steps: [Step; 3],
    pub closing: &'static str,
}

/// The story is the released Parachute's own, word for word, except the third step: the
/// released one describes Guide, Dry run and Drive, which this build does not have yet.
pub(super) fn story() -> Story {
    Story {
        subtitle: "Why we built Parachute, in 3 steps",
        spoiler: "Spoiler: the budget was easier to read than the menu. 😅",
        steps: [
            Step {
                label: "😩 Step 1: The Problem",
                headline: "“Which button gets me back to the numbers?”",
                paragraph: "With a monthly budget open, we can spot a total that looks wrong before we can find the row behind it. We scroll past groceries, hunt for the search box, then lose the total while checking the numbers. Each time the question changes, we have to find our place again.",
                tag: "Small detours. Same spreadsheet.",
            },
            Step {
                label: "💡 Step 2: The Idea",
                headline: "“What if we could just ask where?”",
                paragraph: "On the AI Solutions team, we wanted to ask about the sheet without writing out which row, column and menu to open. Sometimes pointing to the search box is enough. If you want the AI to make an edit, you should be able to read its next steps before your hands leave the keyboard.",
                tag: "Point first. Decide who clicks.",
            },
            Step {
                label: "🚀 Step 3: The Solution Delivered",
                headline: "“We put Allow, Deny and Stop first.”",
                paragraph: "We built Parachute so you can type or say a request to CollectivIQ, or to a model on your own computer, and watch each step it takes on the screen. Before a button it knows to be risky, such as Send or Delete, it asks you to choose Allow or Deny. Stop stays in the bar for the whole task.",
                tag: "Your screen. Your call.",
            },
        ],
        closing: "Use the time you save finding a button to decide what the numbers mean.",
    }
}

/// The projects Parachute credits, in the approved order.
const PROJECTS: [&str; 4] = ["Skydive", "Opensky", "Freefall", "BUADive"];

/// One section of steps: a heading and its lines.
struct Section {
    key: &'static str,
    heading: &'static str,
    lines: &'static [&'static str],
}

/// How a question is answered on this system. Windows draws Parachute's own card, which does not
/// take the keyboard: a click answers, and Esc denies from anywhere. A Mac's dialog always presses
/// Deny on Return. Linux's does as it opens; Tab can move the focus to Allow after that.
const ANSWER_KEYS: &str = if cfg!(windows) {
    "Choose Allow or Deny with a click. Esc means Deny."
} else if cfg!(target_os = "macos") {
    "Choose Allow or Deny. Return and Esc both mean Deny, so a key you press by accident approves nothing."
} else {
    "Choose Allow or Deny. When the question opens, Enter and Esc both mean Deny."
};

/// When a soft tone plays. On Windows and Linux a question listens for a spoken answer, so it
/// makes no sound there.
const SOUND_WHEN: &str = if cfg!(target_os = "macos") {
    "Sound plays a soft tone when a switch changes, a result arrives or Parachute asks a question."
} else {
    "Sound plays a soft tone when a switch changes or a result arrives. A question is silent, because it listens for your answer."
};

/// How a request is sent, with the name this system prints on the key.
const SEND_KEY: &str = if cfg!(target_os = "macos") {
    "3. Type your request in Timeline and press Return."
} else {
    "3. Type your request in Timeline and press Enter."
};

/// Where the key is kept on this system (AI-4).
const KEY_HOME: &str = if cfg!(target_os = "macos") {
    "Your key is kept in this Mac’s Keychain. The settings file never holds it."
} else if cfg!(windows) {
    "Your key isn’t saved on this PC yet. Paste it again each time you open Parachute."
} else {
    "Your key isn’t saved on this computer yet. Paste it again each time you open Parachute."
};

const SECTIONS: [Section; 6] = [
    Section {
        key: "help-first",
        heading: "Your first request",
        lines: &[
            "1. Open Settings → Model. Paste your CollectivIQ API key, or choose a model under “On this computer”.",
            "2. Close private windows before you ask about the screen. A picture of it goes to the AI you chose.",
            SEND_KEY,
            "4. To speak instead, set up speech in Settings → Voice, then use the microphone button.",
            "5. Watch the bar at the top of the screen. It shows what Parachute is doing.",
            "6. Read the result in Timeline. Every step of the task is listed there.",
        ],
    },
    Section {
        key: "help-ask",
        heading: "When Parachute asks first",
        lines: &[
            "Before a button named “Send”, “Post”, “Publish”, “Pay”, “Buy now”, “Delete” or “Remove”, Parachute names the action and waits.",
            "It can miss a button that says it another way, such as “Purchase” or “Move to Trash”. Watch what it does.",
            ANSWER_KEYS,
            "Stop ends the task. It can’t undo a step that already happened.",
        ],
    },
    Section {
        key: "help-talk",
        heading: "Talk out loud",
        lines: &[
            "Open Talk in the sidebar and choose Start talking. Parachute answers out loud, and you can interrupt it.",
            "Talk is only a conversation. It can’t see your screen, click, type or run a task.",
            "It runs on this computer with NVIDIA PersonaPlex, in English. Nothing you say leaves the computer.",
            "While Talk is open, tasks and the voice shortcut wait. Choose Stop talking to use them again.",
        ],
    },
    Section {
        key: "help-look",
        heading: "Appearance, motion and sound",
        lines: &[
            "In Settings → Controls, choose Light, Dark or System. System follows your computer.",
            "Pause motion holds this window and the bar still. The pointer then goes straight to each control.",
            "When Pause motion is off, this window follows your computer’s motion setting.",
            SOUND_WHEN,
            "Choosing Light or Dark says so aloud. Turn Sound off to silence both.",
            "Nothing plays while the microphone is on. Parachute could hear its own sound as a request or an answer.",
        ],
    },
    Section {
        key: "help-ai",
        heading: "Your AI and your key",
        lines: &[
            "Parachute has no AI of its own. It uses CollectivIQ, or a model on your own computer from your OpenCode settings.",
            KEY_HOME,
            "“Use this model” tests a local model first, with a sample picture. Your screen isn’t sent for that test.",
            "Parachute never switches to another AI by itself.",
            "“Track network health” in Settings → Controls starts off. Turned on, it contacts Cloudflare, Google and GitHub every 30 seconds.",
        ],
    },
    Section {
        key: "help-limits",
        heading: "What this build can’t do yet",
        lines: &[
            "This build isn’t ready for real work. It can click and type, and it lacks several of Parachute’s safety rules.",
            "Parachute only knows a short list of button names to ask about. A button with other words gets no question.",
            "The AI’s steps run as they arrive. Parachute doesn’t check them as a group first.",
            "A question waits until you answer. It doesn’t time out to Deny.",
            "On Windows and Linux a spoken yes can approve a step. Answer by hand for anything that costs money.",
            "On a Mac, text Parachute is already typing finishes after Stop.",
        ],
    },
];

const LICENSE: &str = "Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the \"Software\"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.";

const NOTICE: [&str; 5] = [
    "You may use, change and share the code under the MIT license. Keep the copyright and permission notices with copies.",
    "The software comes without warranty.",
    "Copyright (c) 2026 Ali Sharjeel",
    "Copyright (c) 2026 Stefano Roman and Parachute contributors",
    "The MIT license does not cover the AI Solution logo or the CollectivIQ name. They belong to their owner.",
];

fn credit() -> [String; 2] {
    [
        format!("Inspired by {}, {}, {} and {}.", PROJECTS[0], PROJECTS[1], PROJECTS[2], PROJECTS[3]),
        format!("This version of Parachute began from {}’s code, by Ali Sharjeel.", PROJECTS[3]),
    ]
}

/// Every word on the page, for the tests that check it promises nothing this build lacks.
#[cfg(test)]
pub(super) fn everything_said() -> String {
    let story = story();
    let mut all = String::new();
    for section in &SECTIONS {
        all += &format!("{}\n{}\n", section.heading, section.lines.join("\n"));
    }
    all += &format!("{}\n{}\n", story.subtitle, story.spoiler);
    for step in &story.steps {
        all += &format!("{}\n{}\n{}\n{}\n", step.label, step.headline, step.paragraph, step.tag);
    }
    all += &format!("{}\n{}\n{}\n{}\n", story.closing, NOTICE.join("\n"), credit().join("\n"), LICENSE);
    all
}

/// The AI Solution logo, whole and unstretched, for the surface it sits on.
fn ai_solution_logo(key: &'static str, height: f32) -> El {
    static DARK: std::sync::OnceLock<(rune::Pixels, f32)> = std::sync::OnceLock::new();
    static LIGHT: std::sync::OnceLock<(rune::Pixels, f32)> = std::sync::OnceLock::new();
    let decode = |png: &[u8]| {
        let image = tiny_skia::Pixmap::decode_png(png).expect("the bundled AI Solution logo");
        let aspect = image.width() as f32 / image.height() as f32;
        let rgba = image.pixels().iter().flat_map(|p| {
            let c = p.demultiply();
            [c.red(), c.green(), c.blue(), c.alpha()]
        }).collect();
        (rune::Pixels::from_rgba(image.width(), image.height(), rgba), aspect)
    };
    // The file with white lettering on dark surfaces, the one with ink lettering on light ones.
    let (pixels, aspect) = if pal().dark {
        DARK.get_or_init(|| decode(include_bytes!("../../../../assets/brand/ai-solution-logo-dark.png")))
    } else {
        LIGHT.get_or_init(|| decode(include_bytes!("../../../../assets/brand/ai-solution-logo-light.png")))
    };
    el().key(key).role("img").label("AI Solution, Powered by CollectivIQ").size(height * aspect, height).pixels(pixels)
}

fn heading(title: &str) -> El {
    text(title.to_owned()).w_full().wrap().font(inter_style(17., 630.).lh(24.)).color(text_primary())
}

fn body(line: &str) -> El {
    text(line.to_owned()).w_full().wrap().font(inter_style(15., 400.).lh(23.)).color(text_muted())
}

fn jump(label: &'static str, key: &'static str, to: &'static str, k: &Kit) -> El {
    Button::new(label)
        .variant(ButtonVariant::Neutral)
        .control_size(ControlSize::Small)
        // The section's top lands 16 px below the top of the page (the released Parachute's
        // scroll margin), so its heading and its logo are in view, not cut off above.
        .on_press(move |_: &mut CompanionState, tx: &mut Tx| tx.scroll_key_to(to, 16.))
        .build(k)
        .key(key)
}

pub(super) fn pane(_s: &CompanionState, k: &Kit, stack: bool) -> El {
    let story = story();
    let mut page = col().w_full().max_w(760.).gap(22.);
    page = page
        .child(text("How to use").key("help-top").font(inter_style(25., 590.).lh(32.)).color(text_primary()))
        .child(row().gap(8.).flex_wrap()
            .child(jump("The story behind it", "help-jump-story", "help-story", k))
            .child(jump("License and trademarks", "help-jump-notice", "help-notice", k)));
    for section in &SECTIONS {
        let mut card = col().w_full().gap(8.).child(heading(section.heading));
        for line in section.lines {
            card = card.child(body(line));
        }
        page = page.child(section_card_plain(section.key, card));
    }

    // The story, after the last step, with the logo beside its heading.
    let mut tale = col().w_full().gap(12.)
        .child((if stack { col().gap(12.) } else { row().gap(18.).items_center() }).w_full()
            .child(ai_solution_logo("help-story-logo", 96.))
            .child(col().grow(1.).shrink().min_w(0.).gap(4.)
                .child(heading("The story behind it"))
                .child(body(story.subtitle))))
        .child(body(story.spoiler));
    for step in &story.steps {
        tale = tale
            .child(text(step.label).w_full().wrap().font(inter_style(15., 620.).lh(22.)).color(text_primary()))
            .child(text(step.headline).w_full().wrap().font(inter_style(17., 560.).lh(25.)).color(text_primary()))
            .child(body(step.paragraph))
            .child(text(step.tag).w_full().wrap().font(inter_style(15., 560.).lh(22.)).color(brand_text()));
    }
    tale = tale.child(body(story.closing))
        .child(row().child(jump("Back to top", "help-top-from-story", "help-top", k)));
    page = page.child(section_card_plain("help-story", tale));

    // The notice, with the logo above it.
    let mut notice = col().w_full().gap(10.)
        .child(ai_solution_logo("help-notice-logo", 96.))
        .child(heading("License and trademarks"));
    for line in NOTICE.iter().copied().map(str::to_owned).chain(credit()) {
        notice = notice.child(body(&line));
    }
    notice = notice.child(text(LICENSE).w_full().wrap().font(inter_style(13., 400.).lh(20.)).color(text_dim()))
        .child(row().child(jump("Back to top", "help-top-from-notice", "help-top", k)));
    page = page.child(section_card_plain("help-notice", notice));

    col().key("help-scroll").w_full().grow(1.).shrink().min_h(0.)
        .scroll(ScrollSpec::default())
        .child(col().w_full().px(if stack { 18. } else { 48. }).py(28.).child(page))
}
