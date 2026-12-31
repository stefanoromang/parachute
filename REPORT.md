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
- Windows and Linux were tested on GitHub's machines only.
- Intel Macs and Windows on ARM are not built.
- Whether a Windows file named `Parachute-Setup.exe` should still install itself when opened.
- It has the same app identity and Windows install folder as the released Parachute. Installing both on one computer has not been tried.
- The Rust formatter is not installed for this toolchain here, so formatting is unchecked.
- The full license texts of the 370 libraries are not collected yet.
