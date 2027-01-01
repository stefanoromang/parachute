# Parachute in Rust: what was checked

This branch is not a release. It records what was verified on which commit, and what is still unsafe.

## Checked on December 30, 2026

| What | Result |
| --- | --- |
| The original code (v5.0.0, unmodified) | Its own tests passed on GitHub's Windows and Linux machines. |
| The rename to Parachute | A script, with 15 tests. A fresh rename of the original reproduces this tree, and a second run changes nothing. No old name is left outside the license and credits. |
| Tests on an Apple silicon Mac | 473 passed, 0 failed, 13 skipped. Run with the internet blocked. |
| Tests on GitHub | Windows, Linux and macOS all passed on `cdc1bcf` and on `382813d`. On the commits between them Windows and Linux passed, except where a later push cancelled the run before it finished. |
| macOS on GitHub | Ran twice and passed both times: on `cdc1bcf` (the rename, 421 tests) and on `382813d`. On every commit between them GitHub had no Apple silicon machine free and the job was cancelled, so those Mac results are from one local Mac. |
| The app starts | Built and opened once on a Mac with the internet blocked and an empty profile. The window, the notch and the pointer overlay appeared. No task was run. |
| CollectivIQ | One live check: Claude Haiku 5.5, Gemini 4 Neon and GPT-6 Luna each answered in the app's plan format, read a sample picture and proposed the correct click. The screen was never sent. |

The 13 skipped tests need a desktop session, a paid subscription, a large download, a real keychain or a real settings folder. One Windows timing test (Stop acknowledged within 50 ms) failed once at 53 ms on GitHub and passed when run again.

## Checked on December 31, 2026: the look, the effects and the words

Parachute's approved design (`DESIGN.md` and `design/tokens.json` on `main`) was ported to this app. Each line below has a test that was seen failing first.

| What | Result |
| --- | --- |
| Tests on an Apple silicon Mac | 532 passed, 0 failed, 14 skipped. Run with the internet blocked, and again on a copy of the tree with Windows line endings: the same. |
| Tests on GitHub | Names, Windows and Linux passed on `e260e90`. macOS was still waiting for a machine. One Windows timing test failed once (636 ms against a 250 ms limit) and passed on the same commit when run again; the limit was not loosened. |
| The release program | Built here (60 MB, Apple silicon). Its replay gates all passed. A scan of the program found no update address, no "Bypass all", no old question title and no key. |
| The real app | Opened twice in a sandbox with no internet and an empty profile. Left alone for 80 seconds it saved no settings, finished no setup and started no download. |
| Every screen | 54 pictures drawn by the release program, in Dark and in Light, at the normal size, a tall size and a 430 px wide window. Each was looked at. |

**Colours.** Dark, Light and System, from the released palette. Indigo marks what is on or selected. The main button is white in Dark and indigo in Light. Every pair of words and surface is checked for contrast, in both appearances. The question card on Windows follows the appearance. Two things that were drawn for a dark page only, the setup picture and "Welcome to", are drawn for the page they sit on.

**Type.** Inter for reading and pressing, Zen Dots for setup headings, IBM Plex Mono for addresses. Nothing is smaller than 13 px, the toolkit's own buttons and menus included.

**Motion.** Hover and press take 200 ms and a switch 400 ms, on one ease-out curve with no bounce. Pause motion holds the main window and the bar still, completes the welcome screen at once, and sends the pointer straight to each control.

**Sound.** Seven soft sounds, generated in code from the Signature Kit's recipes, the loudest at −18.9 dBFS. A pressed control, a switch, a menu, a question, a result. A task that ends by itself sounds; one the person stopped or denied does not. Nothing plays before the first action, with Sound off, or while the microphone is on. Choosing Light or Dark speaks its recorded line and shows the same words.

**Words.** The question is "Allow this?" on all three systems. A denial reads "Not done. You chose Deny for …". A shortcut is written with the keys this system names (⌥ ⇧ Space on a Mac). A Mac is not told about Windows, and is not offered the startup switch, which does nothing there. Headings have at most six words. Quotes are curly.

**How to use.** A page that is last in the navigation: the steps, when Parachute asks first, what the build cannot do yet, the story, and the license and trademark notice with the AI Solution logo. A test reads the page and fails if it names a feature the build lacks.

### Found by two independent reviews of this pass, and fixed

A security review and an accessibility review read the code and measured the 54 pictures. Each line below was confirmed in the code, then fixed with a test that failed first.

- **A sound could reach the microphone.** On Windows and Linux the question turns the microphone on, and the question's own sound could start in the same moment. While a question that takes a spoken answer is open there is now no sound at all, the voice engine is asked directly instead of a copy up to 120 ms old, and whatever is still playing is stopped the moment the microphone opens.
- **The Mac question did not say who was asking.** Its title had become "Allow this?", and the rest of the dialog is text the AI and window titles write. It now reads "Parachute: allow this?" and opens with "Parachute is asking before it acts."
- **How to use promised more than the code does.** It said Parachute asks before a button that "sends, posts, pays or deletes". The rule is a list of button names. The page now names them and says a button with other words gets no question. On Windows it no longer promises the Y key, which the card may not receive.
- **A key written in an old settings file stayed there** until the next save. It now moves to the key store on the first load, and the file is rewritten without it.
- **A faulty speaker could crash the app.** A driver reporting no channels or an absurd rate is refused. Waiting sounds no longer pile up when a speaker is unplugged, and a missing speaker is retried every five seconds instead of on every sound.
- **Things that were hard to see.** In Light, "New session" was 4.11:1 and the selected recent row's second line 3.96:1; both are above 4.5:1 now. A field's edge, an off switch and a group of choices were under 3:1 in both appearances and now take the released `outline` colour. The Settings tabs in a narrow window were 12.5 px and are 13.

Contrast is now tested on the painted pixels of the real screens, not only on the palette.

### Keyboard, providers and the first install (December 31, evening)

- **Every control can be reached and pressed from the keyboard.** An accessibility review found 111 controls that Tab never reached: the sidebar, New session, recent tasks, the Settings tabs, the narrow-window bar, the window buttons, the provider presets and the shortcut button. They are now Tab stops; Return and Space press them; the ring is the design's `focus` colour. A test presses Tab's way through every screen.
- **Settings → Providers lists only the sign-in tools installed on this computer** (Stefano's decision), with the built-in connections.
- **"CollectivIQ ·"** no longer ends in a stray dot before a model is chosen.
- **Live check with a model on this computer:** "Use this model" against the model at 127.0.0.1:8081 described the sample picture in 4.8 s. It ran in the sandbox, which lets nothing leave the computer.
- **Installed on Stefano's Mac** as /Applications/Parachute.app (5.0.0, 60 MB, ad hoc signed, not notarized). The old Electron Parachute 0.1.0 is in the Trash. Its login item already pointed at the same place. The installed program itself passed the Dive Arena checks and the binary scan.
- **Windows and Linux downloads** are built by GitHub after their tests pass and kept with the run for 30 days: `Parachute-Setup.exe` and `Parachute-Linux-x64.tar.gz`. Not signed and not published.

### CollectivIQ's models (January 1)

- **Adding a CollectivIQ key now brings CollectivIQ's own models.** Before, an OpenAI-compatible connection always showed five fixed OpenAI names, because Parachute never asked the server what it serves. It now asks `GET /models` when a key or address is saved, when another connection is chosen, when Refresh models is pressed, and when Parachute opens with a key saved. Only that server is asked, with the same address and key rules as every request, and nothing else is sent. Checked live: CollectivIQ lists 50 models, each once, under its own name.

### Talk and NVIDIA's free key (January 1)

- **Talk.** A spoken conversation with NVIDIA PersonaPlex, running on this Mac through an MLX port (goyaah, MIT, commit 15ffefb) with NVIDIA's weights under the NVIDIA Open Model License, converted to 8 bits (8.46 GB). Parachute starts the helper when Talk opens and stops it when Talk closes. While Talk is open no task starts (typed, spoken or from the shortcut), the task microphone stays off, no interface sound plays, and the helper gets no keys, no settings and no network. It never sees the screen or sends input. Tested with a recorded question: it answered out loud and said what it can't do. English only; use headphones. Not yet heard by a person.
- **NVIDIA's free key** is a one-click connection after CollectivIQ. Its terms are shown before anything is sent: testing only, and NVIDIA records what is sent, including pictures of the screen. 16 of the 33 models NVIDIA lists can run a task and are offered. Not yet used with a real NVIDIA key.
- **Licence to review:** PersonaPlex's weights are NVIDIA's, under the NVIDIA Open Model License (commercial use allowed; a notice is required when they are redistributed). Parachute doesn't redistribute them: each person downloads them with their own Hugging Face account. Needs review by counsel before Talk ships to others.

### Not done in this pass

- **The bar is drawn dark in both appearances.** Its 60 colours are written by hand in its painter and are not tokens yet. `DESIGN.md` says the bar follows the appearance.
- **A Mac and Linux show the system's own dialog for a question**, so it keeps the system's look.
- **Nobody has listened to the sounds.** Their length and level are measured; their character is for a person to judge.
- **A card's border against the page is under 3:1** in both appearances (1.35:1 in Dark, 1.19:1 in Light). It only groups things, which WCAG 1.4.11 does not require to reach 3:1, and it is the released design's `line` colour.
- **On Linux, Tab then Return approves.** The question opens with Deny as the default; after Tab the focus is on Allow. How to use says "when the question opens".
- **The two download lines** ("Downloading Data in PDF", "Downloading Data File") are not bundled: this app has no PDF or CSV download yet.
- **No pointer-follow light, 3D or charts.** `DESIGN.md` forbids motion that explains nothing, and it wins over the general build standard inside this project.

## Changed from the original, each with a test that failed first

- **No self-updating.** No check at launch or on a timer, no download, no install on quit, no release signing commands.
- **No outside control.** The MCP server and the `connect` command are gone.
- **Asking cannot be ended.** "Bypass all" is removed from the confirmation, from speech and from Settings. A settings file cannot turn asking off.
- **Nobody to ask means no.** A task started from a terminal used to run steps that need a yes without asking anyone. It now asks, and a run with no way to ask refuses the step. The question is also asked when a task is tied to one window.
- **CollectivIQ first.** A new install starts on CollectivIQ at its fixed address, with no key and no assumed model.
- **No redirects.** A redirect from an AI server is an error. The original followed it and sent the request on.
- **CollectivIQ's replies are read correctly.** No temperature is sent to it, and a refusal inside its reply is shown with its reason.
- **Keys leave the settings file.** The settings file never holds a key. On a Mac the keys go to the Keychain, read once per run. If the key store fails, the key is saved nowhere and the person is told. A key store that could not be read is never overwritten with nothing.
- **Address rules, for every key-based client.** An AI server over plain HTTP is accepted only on this computer, on a private network address or under a `.local` device name. Every other name needs HTTPS, and an address with a password in it is refused. A refused address gets no request, so no key and no picture reach it. A model on this computer works without a key, and no made-up key is sent to it.
- **No silent switch of AI.** The original sent a request to up to three other models when the chosen one was at its limit, busy or silent, and sent complex tasks to a model it picked. Both are removed: only the chosen model is asked, and its error is shown. A stronger model is used only if the person named one.
- **Local models from OpenCode.** Settings lists the models your OpenCode settings name on this computer, with their server and whether pictures are listed. "Use this model" asks the model to describe a sample picture, never your screen, and only a pass replaces the connection. The local model gets a connection of its own, so the previous one and its key stay as they were. A key in OpenCode's file is never read.
- **Quiet by default.** The connection check that contacts Cloudflare, Google and GitHub every 30 seconds is off unless switched on.

## Not safe yet

Each row is a Parachute rule this build does not keep. Do not use the build for real work until they are closed.

| Rule | What the build still does |
| --- | --- |
| RUN-2 | Runs the AI's steps as they arrive, not as one checked group. |
| CMD-6 | Lets the AI open almost any program and read files in the home folder. |
| RUN-1, ASK-1 | Starts apps, sites and scrolling from an unfinished sentence. |
| RUN-1 | Asks the AI whether it can be reached before a built-in command such as "open Calculator", so built-in commands do not work offline. |
| ASK-1 | Decides which steps need a question from a short list of button names (Send, Post, Publish, Comment, Pay, Buy now, Place order, Delete, Remove, and the same in Polish and Romanian). A button that says it another way gets no question: Purchase, Checkout, Subscribe, Order now, Transfer, Share, Move to Trash, Empty Trash. Dragging is never asked about, so dragging a file to the Trash is not. How to use now says this. |
| ASK-6 | Accepts a spoken "yes" for paying, sending or deleting on Windows and Linux. |
| ASK-2 | Waits forever for an answer. It does not time out to "no". |
| ASK-4, ASK-9 | Uses a system dialog on Mac and Linux, which cannot show the exact text or ignore an early click. |
| STOP-1 | On a Mac, text already being typed finishes after Stop, its Enter included. |
| AI-4 | On Windows and Linux the API key is not saved yet: it works until you quit. (On a Mac it is in the Keychain, and the settings file never holds a key on any system.) |
| MODE-1 | Has no Guide or Dry run. |
| Activity | Keeps requests, typed text and control names in its timeline. |
| Other providers | Still offers sign-in tools (Codex, Claude Code, Antigravity and others) whose code has not been reviewed. |
| Voice setup | Downloads speech programs from the internet at one click. The screen now names the sites first. On Windows the same click can install Microsoft's Visual C++ runtime through winget. |
| Local helper models | His two optional on-device models talk to a helper program on this computer with a client that would follow a redirect. Both are off unless switched on. |

## Not checked

- The app has not run a task on any system.
- Light was checked in pictures and tests only. Nobody has used the app in Light.
- When the real app was opened on December 31 its window appeared over other work and was pressed by a person. The picture of that window is therefore not evidence of how a fresh install looks; the 54 pictures drawn off screen are.
- Windows and Linux were tested on GitHub's machines only.
- Intel Macs and Windows on ARM are not built.
- Whether a Windows file named `Parachute-Setup.exe` should still install itself when opened.
- It has the same app identity and Windows install folder as the released Parachute. Installing both on one computer has not been tried.
- The Rust formatter is not installed for this toolchain here, so formatting is unchecked.
- The full license texts of the 370 libraries are not collected yet.
