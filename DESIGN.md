# Parachute design

> **This guide has not been rewritten for Parachute yet.** It describes the app as it was when Parachute began. Where this page and the [README](README.md) disagree, the README is right.

This is how Parachute looks, reads and behaves, and why. Follow it for anything a person can see or hear. It’s written for people and coding agents alike, and `npm run check` enforces the parts a test can check.

| File | What it’s for |
| --- | --- |
| [DESIGN.md](DESIGN.md) | The rules, the foundations and the decisions |
| [design/FLOWS.md](design/FLOWS.md) | Every step a person can take, including when things go wrong |
| [design/SCREENS.md](design/SCREENS.md) | A picture of every screen, with its name |
| [design/COMPONENTS.md](design/COMPONENTS.md) | Measurements, states, behavior and accessibility of each part |
| [design/prototype.html](design/prototype.html) | Every screen, working. Open it in a browser |
| [design/tokens.json](design/tokens.json) | Colors, sizes, corners and timing. `npm run design` turns it into [app/tokens.css](app/tokens.css) |

**Where things stand.** Mac, Windows and Linux use the same Electron windows with platform-specific wording and controls. The [verification report](REPORT.md#verification-at-a-glance) records which builds and hosted desktops were tested. [What’s built](#whats-built) lists the remaining hands-on checks.

## The idea

Parachute is for people who don’t want to learn another app. They say what they want, see it happen and stay in charge.

Setup is a climb that ends above the clouds. After that Parachute becomes one small bar. Its brand-colored edge distinguishes it from the window underneath in either appearance. The peaks stay as the shape of your voice while it listens.

## Rules

Cite these by number in reviews.

1. **One main button per screen.** It sits at the bottom right and says what happens next: “Turn on microphone”, not “OK”. Use the theme’s `action` and `on-action` tokens.
2. **Never a dead end.** Every refusal, wrong click, lost connection and expired key has a screen that says what happened and offers the next step. Setup can always be finished.
3. **Parachute picks, people can change it.** Show one recommendation, with “Suggested” on it. Keep the rest one level down. Nobody should have to know what a model is.
4. **Ask only when a mistake would cost something.** Opening, finding, reading and filling in never ask. The question names the action, and the line under it shows exactly what will be sent, moved or paid. Silence means no.
5. **Anything you can click, you can say,** except approving a payment or a deletion. Anything you can say, you can type. Any visible button can be reached with the keyboard.
6. **Stop is always one step away** while Parachute is listening, working, recording or waiting. It’s a circle with a square stop symbol in the same place every time.
7. **Say where things go.** When a voice, screen, key or message leaves the computer, name who receives it on the same screen.
8. **Whole rows are buttons.** If a row has a switch or a “Turn on”, clicking anywhere on it works, including the circle.
9. **Small until needed.** The bar is 240 by 42. It grows only to show something, and shrinks back.
10. **No raw values.** Colors, text sizes and corners come from the tokens. If none fits, change the tokens in their own commit and say why.
11. **Nothing smaller than 13 px,** nothing below 4.5:1 contrast for words, and no meaning carried by color alone.
12. **Feel native.** Use each system’s words, corner shapes, menus and keys. Never draw a fake system dialog in the real app.

## Words

Write as if you’re helping a friend who is good at their job and has no interest in computers.

| Do | Don’t |
| --- | --- |
| “Let Parachute hear you” | “Grant microphone permission” |
| “Click and type” | “Accessibility” (unless pointing at that exact label in System Settings) |
| “Google didn’t accept your key” | “Error 401: invalid credentials” |
| “Not sent. Your message to Sam is still here.” | “Operation cancelled” |
| “Allow” | “Allow once”, “Confirm”, “OK” |

- Headings have at most six words. They say where you are or what happened, with no full stop. Questions keep their question mark.
- One sentence of support, two at most. If it needs three, the screen is doing too much.
- Name the thing, then the way out: “Your server isn’t answering. Check that it’s on and on the same network.”
- Use the names people see: “this Mac”, “this PC”, “this computer” on Linux. “Menu bar” and “Dock” on a Mac, “tray” and “taskbar” on Windows.
- Buttons are verbs. The quiet choice says what will happen too: “Type instead”, “Don’t send”, “Not now”.
- Sentence case everywhere. Curly quotes. No exclamation marks, no emoji, no “please” and no “oops”.
- Say “Parachute”, not “we” or “I”. Only a reply from the AI says “I”.
- Examples come from ordinary life: a budget, a folder of screenshots, a message to Sam. Someone should understand the example in one second.
- Every string goes through `tr()` and needs a translation in [app/i18n.js](app/i18n.js). Leave room for text 40% longer. Names and typed text use `dir="auto"`.

## Foundations

### Color

**Settings → Appearance** offers Light, Dark and System. System follows the computer, including a change while a window is open. Light and Dark override only Parachute’s own pages, including the consent sheet, custom menu and screen labels. Native menus, other apps and sites opened by browser commands keep their own appearance. The bar’s edge changes to a solid line under increased contrast or reduced transparency. Both palettes come from [tokens.json](design/tokens.json).

| Use | Token |
| --- | --- |
| Words to read first, then supporting words, then hints | `text`, `text-2`, `text-3` |
| Bar, sheets and menus | `surface-top` to `surface-bottom`, top to bottom |
| Fields set into a surface | `well` |
| Quiet buttons and their hover | `fill`, `fill-hover` |
| The main button and its text | `action` and `on-action` |
| Switches that are on, a selected menu item, marks on the screen | `accent` |
| Listening, and the field you’re typing in | `ice` |
| It worked | `ok` with a tick |
| It needs you | `warn` with a dash |
| Recording or destroying | `stop`, always with words |

`sky` and `indigo` belong to the logo, the microphone button and glows. Never put small words on `sky`.

Red is rare on purpose. If something is merely off, it’s amber and there’s a way to turn it on.

### Type

Use bundled Inter for controls and reading, Zen Dots for setup headings and IBM Plex Mono for keys and addresses. The system font covers scripts the bundled faces don’t contain; no fonts are fetched.

| Token | Size | Weight | Used for |
| --- | --- | --- | --- |
| `display` | 36 | 640 | One heading per setup screen |
| `title` | 26 | 640 | Practice, the recommended choice |
| `heading` | 17 | 630 | Headings in sheets and cards |
| `lead` | 16 | 400 | The sentence under a display heading |
| `body` | 15 | 400 | Cards in setup |
| `label` | 14 | 400, 600 on buttons | Bar, sheets, settings, menus |
| `caption` | 13 | 400 | Second lines. The smallest allowed |

Headings tighten slightly (−0.012 to −0.026 em). Numbers that change or line up use tabular figures. Keys and addresses use the bundled monospace face with a system fallback.

### Space, corners and depth

Space in steps of 4: `4, 8, 12, 16, 20, 24, 40`. Text in setup starts 72 px from the left. Text in a sheet starts 16 px in.

Corners get smaller as things nest: window 24, sheet 22, card 20, tile 14, control 10. Windows and Linux use tighter corners (8, 12, 8, 8, 6), set by the `.win` class. Don’t write platform corners by hand.

Parachute’s surfaces have a 1 px light edge and one soft shadow below. Nothing inside a surface has its own shadow except the main button and key caps.

### Motion

| Token | Time | Used for |
| --- | --- | --- |
| `quick` | 200 ms | Hover, press, a menu opening |
| `move` | 400 ms | The bar changing width, a switch |
| `arrive` | 700 ms | A setup screen arriving, 70 ms between parts |
| `climb` | 1400 ms | The altimeter and the sky between steps |

Everything uses `ease-out`: it starts fast and settles. Nothing bounces, spins for decoration or delays a click. Motion always explains something: where the bar went, how far you’ve climbed, what Parachute pressed.

**Settings → Pause motion** holds Parachute’s windows still. The switch sits between Appearance and Sound. It remembers the person’s choice; turning it off returns to the computer’s motion setting, not necessarily to animation. With either pause active, setup shows its three examples together, the sky goes straight to the current step, and the microphone ridge changes height in place. The working ring stays still beside its status; Stop stays available.

### Icons

Draw icons on a 24 px grid with a 1.8 px rounded line and no fill. Always pair an icon with words, except for these five: microphone, stop, back, close and settings. Those still need an accessible name.

## Accessibility

A screen isn’t finished until all of this is true.

- Every control has a role, a name and a visible focus outline. Use `focus` for ordinary surfaces and fixed dark `on-light` over Ready’s bright clouds, in either theme.
- Tab follows reading order. Return presses the main button, except in an approval, where focus starts on the way out. Escape closes the top layer, and during a task it stops Parachute.
- Changes of state are announced politely: “Listening”, “Working”, “Done”, the question, the reply. Progress isn’t announced more than once every few seconds.
- Click targets are at least 30 px high in the bar and 38 px in setup.
- Reduce Transparency and Increase Contrast swap the gradient for `surface-solid` and remove blur.
- At 200% text size, sheets grow downward and scroll. Nothing is cut off.
- Dragging always has another way. In the permission step, people can press Return on the tile.
- The selected appearance stays visible and keyboard-readable. With Sound on, only an explicit change to Light or Dark can play its bundled confirmation. Startup, choosing System and changes made by the OS are silent.
- The bar has a second text line for its confirmed control mode. The native selector in Settings takes one Tab stop. The help window is a local document, not another way to send commands or answer approvals.

## Each system

| | macOS | Windows 11 | Linux |
| --- | --- | --- | --- |
| Lives in | Menu bar, Dock or both | Tray, taskbar or both | Tray, where the desktop has one |
| Setup closes with | Round button, top left | Square ×, top right | Square ×, top right |
| Shortcut | ⌃ Space | Ctrl + Space | Ctrl + Space. On GNOME with Wayland, people add it in Settings |
| Microphone | Asks once, then only in System Settings | No prompt, a switch in Settings | Not built in yet |
| Seeing and clicking | Two permissions, dragged into a list | None | One “Share your screen” dialog |
| Menus | Parachute’s own menu. The Dock menu is drawn by macOS | Parachute’s own menu | Drawn by the desktop |

The system’s own prompts in the prototype only show what people will see. Never redraw them in the app.

## Change something

This works the same for a person or an agent.

1. **Find it.** Look in [SCREENS.md](design/SCREENS.md) for the picture and its name, then in [FLOWS.md](design/FLOWS.md) for what comes before and after.
2. **Reuse first.** Build from [COMPONENTS.md](design/COMPONENTS.md). A new component needs a reason the existing ones don’t cover.
3. **Draw it in the prototype.** Edit `design/prototype.html`. For a new screen, add a line to `SCREENS`: a name, a title, one sentence on why it’s there and a function that opens it. Include the screens for “no”, “not now” and “it failed”.
4. **Explain it.** Add the new name to FLOWS.md. If a component changed, update its entry in COMPONENTS.md.
5. **Build the files.** Run `npm run design`, then `npm run design:screens -- <name>` to photograph it. Look at the picture.
6. **Build it in the app** with the names from `app/tokens.css`. Match the picture.
7. **Run `npm run check`** and put before and after pictures in the pull request.

Changing a rule or token needs its own pull request. Say what it fixes, and update the decision list below.

### What the tests check

[test/design.test.js](test/design.test.js) fails when:

- `app/tokens.css`, the prototype or SCREENS.md don’t match their sources
- a screen has no picture, no reason or no place in FLOWS.md
- a component in COMPONENTS.md no longer exists in the prototype
- a color pair falls below its contrast, or a text size below 13 px
- an app style file gains a raw color, text size or corner. [legacy.json](design/legacy.json) holds the number each older file may still have. It can only go down

Tests can’t judge whether a screen is clear. Reviewers do, with the rules above.

## The audit behind this

Checked in December 2026 against the earlier app and the first version of this prototype.

| Found | Now |
| --- | --- |
| Voice didn’t work until you installed Whisper yourself | Speech is included on Mac and Windows. Setup proves it works before asking for anything else |
| Setup asked people to choose between AI connections they’d never heard of | One recommendation and three alternatives |
| Nearly every click needed approval, so people would stop reading | Asks only when a mistake would cost something |
| While waiting for approval, Parachute stopped listening | Say “Allow” or the other button |
| “No” at a system prompt left people stuck | Every refusal has its own way back |
| A 360 by 62 bar covered what people were working on | 240 by 42, wider when you type. Pointing at the microphone keeps it in place |
| On Windows, only in the tray. On a Mac, always in two places | People choose |
| 18 text sizes and 26 corner sizes | 7 and 7, from the tokens |
| White text on two blues that were too light to read | One darker `accent` for anything with words |
| Text at 11 and 12 px | 13 px or larger |
| Menus offered “Start listening” while already busy, or with the microphone off | Menus show only what works now, and put the fix first |
| “Change” three times in a row in Settings | The whole row opens, and shows its current value |
| A power bill as the example, which needed explaining | A budget spreadsheet in a browser |

## Decisions

| Decision | Why |
| --- | --- |
| ChatGPT is the recommended AI | Most people already have an account, and there’s no key to find |
| Speech turns into text on the computer by default | Private, free and works with every AI. Live models can hear you directly if you choose one |
| Google keys start with Gemini 4 Live | It follows the screen as you talk. Setup says your voice goes to Google |
| OpenAI, OpenRouter and Vercel keys start with GPT-6.1 Terra | Sees the screen well and answers quickly |
| On-device AI starts with Qwen3-VL 2B | Small enough for most computers. Larger ones are in Settings |
| Your own server is a main choice, not an advanced one | People who run one look for it first |
| Parachute asks before moving, sending, buying, deleting, sharing or recording, and not for normal clicks and typing | People stop reading questions they see all day. “Every click and keystroke” is in Settings |
| Paying and deleting need a click or a key | A video playing on the computer could say “Allow” |
| The button says “Allow” | “Allow once” suggests there’s a hidden “always” |
| Parachute waits 24 seconds, then cancels | Nobody should come back to find something was sent |
| Practice happens on the real desktop | Dark mode and tidying screenshots are useful, and easy to undo |
| A version check starts only from **Check now** or **Check for updates** | Merely opening the app or Settings should not contact GitHub, even for an older profile |
| A newer compatible version offers **View release** or **Later** | Opening the project’s GitHub release page is a separate choice. The app never downloads, installs or restarts for an update |

## What’s built

| Part | In the app today | Still needed |
| --- | --- | --- |
| Desktop interface | Yes; hosted Windows, Ubuntu/X11 and Mac checks are recorded in the report | Hands-on checks across physical displays and Linux desktop environments |
| Built-in speech on Mac and Windows | Yes; packaged recognition was tested with recordings. Linux uses a separate local speech server | Physical microphone checks |
| Setup with voice first and practice | Yes | – |
| Dragging Parachute into System Settings | Built | Test with a signed app. **+** in the list works too |
| Approval by voice | Yes | – |
| Asking only when it matters | Yes | – |
| ChatGPT connector installed for you | Yes | Test on a computer that never had it |
| Private AI on this computer | Yes | Measure on a Windows PC without a graphics card |
| GPT-6.1 Terra, Gemini and others with a key | Yes | – |
| Your own server on the home network | Yes | – |
| Tray, taskbar and Dock choice | Yes | Test on Windows |
| Pointer, box, underline and numbers | Yes | – |
| [Cursor](design/COMPONENTS.md#cursor) and [highlight ring](design/COMPONENTS.md#highlight-ring) | No | The app uses the pointer mark for both |
| The helper follows the System Settings window | No | It stays at the bottom of the screen |
| Keys encrypted on the computer | Yes | – |
| Private Activity in Settings | Device-only opt-in, recent outcomes, native Save for CSV, JSON, Markdown or PDF, and confirmed clear | See [export formats and test scope](docs/activity-exports.md) for what each check covers |

Update this table in the same pull request that builds something.
