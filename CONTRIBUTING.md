# Contributing to Parachute

If a click lands in the wrong place or Parachute misses part of a sentence, a [bug report](https://github.com/stefanoromang/parachute/issues/new?template=bug.yml) with one reproducible example helps. Start with the [README](README.md) for downloads, first launch and supported desktop sessions.

## What helps most right now

First-use reports are especially helpful. For [Windows](https://github.com/stefanoromang/parachute/issues/new?template=bug-windows.yml) or [Linux](https://github.com/stefanoromang/parachute/issues/new?template=bug-linux.yml), name the installer run or source commit, package format, OS and desktop session. A screenshot from a sample renderer is useful for layout; it doesn’t establish that an installed app can capture a screen or send input on that OS.

- **Found a bug?** [Open an issue](https://github.com/stefanoromang/parachute/issues/new?template=bug.yml) with your system, your version and what you did just before it happened. If you know the cause or the fix, explain that too.
- **Want a new feature?** [Open an issue](https://github.com/stefanoromang/parachute/issues/new?template=proposal.yml) and tell me what you’re trying to do and why it’s hard today. I’ll build new features myself for now, so that everything fits together.
- **Want to send a bug fix as a PR?** Open or find the issue first and link it. I may write the fix myself based on your idea, and I’ll credit you when I do.

## Find work and coordinate

Check the [roadmap](ROADMAP.md), [issues](https://github.com/stefanoromang/parachute/issues) and [open PRs](https://github.com/stefanoromang/parachute/pulls) first. A reproduction, test or review on a second desktop is a contribution. If work is underway, offer a specific test on that thread. Small documentation and translation corrections can go straight to a PR.

Use [private reporting](SECURITY.md) for vulnerabilities. If a coding assistant helps, have it read [AGENTS.md](AGENTS.md). Review every line yourself and be ready to explain the change. The same safety and testing requirements apply to all contributions.

## Run a local copy

From a reviewed checkout, run these commands with Node.js 24 and npm. For someone else’s PR, first review the diff, including scripts and workflow changes. Test untrusted code only in a disposable environment with no credentials or access to a personal desktop.

```sh
node scripts/check-lockfile.js
npm ci --ignore-scripts
npm run check
npm run smoke
npm start
```

The smoke test opens real windows in an isolated profile. It uses a simulated screen and makes no model calls. Run it in a graphical session or use `xvfb-run -a npm run smoke` on a Linux CI host. To check page layout with Reduce Motion enabled, run `npm run smoke -- --force-prefers-reduced-motion`.

The [Linux CI job](.github/workflows/ci.yml) also runs [a keyboard delivery test](test/keyboard-approval.test.js) on a fresh Xvfb display. It uses `xdotool` and `python3-tk` to type sample text into two disposable windows. The test reads back each field and counts Tab presses after normal typing, a focus switch and Stop. Use the isolated CI command for this check so it can’t type into your own windows.

A separate Xvfb display runs the GTK scrolling test with `gir1.2-gtk-3.0`. The test checks the GNOME helper’s requests, translates them to X11 events and measures how far two disposable text views scroll. It uses synthetic cursor metadata. Delivery through GNOME’s portal, Mutter and XWayland still needs a GNOME session.

The same job runs the GNOME layout test using PyGObject, the GNOME desktop schemas and XKB layouts. It uses a private in-memory settings store and never asks to share a screen.

The macOS CI job uses a small sample project to check that the ordinary source launcher starts it in Electron. It also checks that the packaged development app has a separate bundle ID. This test makes no permission requests and cannot reproduce an operating system restart after a permission change.

The Windows smoke test measures the label and pointer tips in Chromium at 150% scaling. A separate [arrow key test](scripts/windows-arrows.js) runs only on the official repository’s GitHub-hosted Windows runner for trusted pull requests and pushes to main. It sends fixed arrow keys to its own temporary Chromium window and checks both keydown and keyup. It positions the pointer over its own local document. One native click must reach the center of the same button with a matching press and release, then a single downward wheel event must move the page. It never retries either action. Losing focus stops the test.

The same job [checks typing](scripts/windows-readback.js) in a fresh profile. It reads back two fixed samples in local Chromium fields, then checks that changing windows or cancelling after four characters stops the remaining input. A read-only Windows helper checks the focused field. The test also compares images of its own page in memory without clicking. These tests send real input on the hosted machine. Do not run them on a personal desktop.

On GNOME with Wayland, also run `npm run test:gnome` after changing screen sharing. It opens the real app, asks for GNOME’s permission once and checks that sharing ends on Stop, after the permission check and when you stop while GNOME is still opening. It only draws a label and makes no model calls.

Optional tests can contact providers. `npm run test:chatgpt` sends a fixed question and the bundled icon through your signed-in Codex account and uses some of your allowance. The Gemini Live test sends a changing test image, simulates desktop actions and may incur API charges.

To check the custom gateway with a task, use `node scripts/provider-task.js --live collectiviq` or `--live local` on a machine with Playwright and its headless Chromium already available. Set `PARACHUTE_TEST_MODEL` to the exact ID and `PARACHUTE_CUSTOM_BASE_URL` to the matching CollectivIQ gateway or loopback address. Supply a key through `PARACHUTE_CUSTOM_API_KEY` if needed. If Playwright is installed outside this repository, `PARACHUTE_TEST_PLAYWRIGHT` may point to that installation. The check sends only generated fixture images, permits one click inside the offline test page, and compares the updated selection and a random receipt with the model’s answer. It caps each run at three model requests with a 256-token output limit per request; the regular test suite makes no such calls. Do not put real credentials in a command, test fixture or commit.

## Build and check the Rust workspace

Run these commands from the repository root. [`Cargo.toml`](Cargo.toml) has two members: `native/parachute-core` builds the data-only core used by Electron, and `native/parachute-app` builds the `parachute` terminal binary. Both use Rust **1.99.1**, edition 2024. The desktop loads `app/rust/parachute-core.wasm`; users install no Rust runtime. The native practice program is separate from the Node desktop-control CLI.

**Set up your compiler once.** With `rustup` installed, [CI](.github/workflows/ci.yml) uses the following from the workspace root. [`rust-toolchain.toml`](rust-toolchain.toml) supplies the version and `wasm32-unknown-unknown` target. This setup may download missing components; the builds below are offline once the toolchain is present.

```sh
rustup toolchain install --no-self-update
rustup component add rustfmt
```

**Build and verify.** The [Wasm builder](scripts/rust-core.js) compiles only `parachute-core`. Use `npm run rust:build` after changing it to refresh the bundled module; the `--check` form below rebuilds and compares bytes **without** replacing it. Both reject host imports. The Rust CI job is configured for Linux, Intel macOS and Windows; it checks the clean Wasm rebuild on Linux. Those settings do not establish a hosted pass.

```sh
cargo fmt --all -- --check
cargo test --workspace --locked --offline
node scripts/rust-core.js --check
cargo build --release --locked --offline -p parachute-app
```

**Packaging the desktop also needs Rust on the build machine.** The [before-pack hook](scripts/native-companion.js) builds the companion for the current OS and CPU in a fresh Cargo target directory; it refuses a different target rather than substituting the host binary. The companion goes under `rust/` in the app’s resources, outside `app.asar`; the Wasm module and its MIT notice go inside the archive. The [package verifier](scripts/verify-package.js) checks both. None of these steps installs a toolchain on the user’s computer.

**Try the native program.** `cargo run --locked --offline -p parachute-app -- practice` uses sample controls and sends no input. To summarize a real five-column CSV from **Settings → Activity**, supply the export on standard input. For example, in a POSIX shell, with the file saved as `Activity.csv`:

```sh
cargo run --locked --offline -p parachute-app -- activity-summary --csv < Activity.csv
```

The reader accepts UTF-8, at most 64 KiB and 200 data rows. It prints outcome counts, not rows or filenames. It does not open the desktop app’s history.

**Optional reference source.** Neither the normal build nor the Rust CI job initializes `third_party/BUADive`. To run the pinned comparison, initialize only that [submodule](.gitmodules) during setup (`git submodule update --init -- third_party/BUADive`; the initial download may need network). With the checkout and compiler already available, [`node scripts/compare-buadive.js`](scripts/compare-buadive.js) runs offline. It compares the first observation that satisfies one disappearance rule, not two whole apps. See [the cases, results and limits](docs/rust-migration.md#offline-comparison-first-permitted-wake-not-speed).

## Find your way around

New here? Start with the [product guide](PRODUCT.md). It explains every feature, the rules it follows, what it looks like and which files are behind it. If you change how something behaves, update the guide in the same pull request.

| Area | Start here |
| --- | --- |
| Command recognition, tool contract and batch validation | [commands.js](app/commands.js) |
| Window lifecycle, interruption and action execution | [main.js](app/main.js) |
| Rust/Wasm callers, native practice and function-level parity | [Rust integration record](docs/rust-migration.md), [host adapter](app/rust-core.js) and [native entry](native/parachute-app/src/main.rs) |
| Desktop drivers | [native.js](app/native.js) and [linux.js](app/linux.js) |
| Bar, settings and trusted bridge | [bar.js](app/bar.js), [settings.js](app/settings.js) and [preload.js](app/preload.js) |
| Tray, taskbar and Dock | [presence.js](app/presence.js) and [menu.js](app/menu.js) |
| Audio, speech boundaries and the packaged servers | [audio.js](app/audio.js), [speech.js](app/speech.js), [whisper.js](app/whisper.js) and [on-device.js](app/on-device.js) |
| Model sessions | [gemini.js](app/gemini.js), [gemini-wire.js](app/gemini-wire.js), [codex.js](app/codex.js), [realtime.js](app/realtime.js), [local-vision.js](app/local-vision.js), [minicpm.js](app/minicpm.js), [openai.js](app/openai.js) and [openrouter.js](app/openrouter.js) |
| Setup and provider selection | [setup-window.js](app/setup-window.js), [setup.js](app/setup.js), [ai.js](app/ai.js), [connections.js](app/connections.js), [providers.js](app/providers.js) and [permissions.js](app/permissions.js) |
| What went wrong, and the way back | [trouble.js](app/trouble.js) |
| How anything looks, reads or behaves | [DESIGN.md](DESIGN.md), then the [pictures](design/SCREENS.md) and [components](design/COMPONENTS.md) |
| App and tray icons | Edit [the icon SVG](assets/icon.svg), then run `npm run assets`. |

## Change how Parachute looks

Read [DESIGN.md](DESIGN.md) first. It applies to every window, menu, message and label, including ones written by a coding agent.

1. Draw the change in [the prototype](design/prototype.html), with the screens for “no” and “it failed”.
2. Add its name to [FLOWS.md](design/FLOWS.md), and update [COMPONENTS.md](design/COMPONENTS.md) if a part changed.
3. Run `npm run design`, then `npm run design:screens -- <name>` in a graphical session to photograph it.
4. Build it in the app with the names in `app/tokens.css`. `npm run check` fails on new raw colors, text sizes and corners.

If you’re changing a rule or a token, send that on its own and say what it fixes.

## Before opening a pull request

- Keep the PR focused. Link the issue if there is one. For fixes, add a regression test that fails on the old behavior and passes with the change. If you need real hardware, give exact manual steps and results.
- Describe what changed, which OS you tried it on and what you couldn’t test. Call out new dependencies, permissions and network destinations.
- Keep built-in commands independent of the model. If you measured a speedup, include the machine, sample count, timing boundaries and whether the app or model connection was already running.
- Validate the whole batch before acting on the desktop. Check for cancellation after asynchronous work. Never pass a model-generated command to a shell.
- Keep credentials in the main process. Use synthetic images, simulated connections and harmless sample text in tests.
- Format changed code with Prettier and run `npm run check`. Run `npm run smoke` for desktop changes. For dependency or packaging changes, also run `npm run audit:deps` and `npm run pack -- --publish never` without signing credentials and inspect the unpacked app.
- Check the [security review cases](SECURITY.md#reviewing-contributions) for your change. If a check is unavailable, explain what still needs testing. For docs-only changes, check links and examples.

## Update the screenshots and artwork

Use [the current gallery script](scripts/screenshots-current.js) for the [README screenshots](README.md#screenshots). From the repository root, run `node scripts/screenshots-current.js` with Playwright and its matching headless Chromium already installed. If Playwright lives outside the checkout, set `PARACHUTE_TEST_PLAYWRIGHT` to the path of that installed module. You don’t need a display server or a provider key.

The default output is `docs/screenshots/current/`. To inspect a candidate set first, pass a different output folder as the script’s sole argument. It renders the app’s own setup and Settings HTML offline with sample models, permissions and Activity entries. The Windows and Linux fixtures select the platform-specific interface; neither runs an installer or records a desktop.

Check all eight images at reading size. Keep captions and alt text in the [README](README.md), [Windows guide](docs/windows.md) and [Linux guide](docs/linux.md) accurate. Do not substitute a screenshot of your own screen, a real model list, a key or a customer record. Keep historical verification images in place. For the app and tray icons, [`npm run assets`](scripts/assets.js) renders PNGs from `assets/icon.svg`.

## Package a build

The macOS and Windows packages include a speech server built from pinned [whisper.cpp](https://github.com/ggml-org/whisper.cpp) source and a pinned multilingual model. Apple silicon Macs use Small Q5_1 (190 MB). Intel Macs and Windows use Base Q5_1 (60 MB). The installer checks the exact file list and model digest for the target. See [the voice benchmark](docs/voice-recognition.md#replay-the-english-commands). They also include the server from pinned [llama.cpp](https://github.com/ggml-org/llama.cpp) source, about 20 MB, for people who keep their AI on the computer. That model isn’t in the package. Parachute downloads it when someone chooses it. `npm run pack` and `npm run dist` prepare all of this. You’ll need Git, CMake and a C++ toolchain (Xcode Command Line Tools, or Visual Studio Build Tools with the C++ workload). The result is cached in `vendor/`. `npm run pack` uses its own app ID, so macOS keeps its permissions apart from the Parachute you installed. Only sign `npm run dist` builds with the release identity. To change the version, edit the commit in [scripts/whisper.js](scripts/whisper.js) or [scripts/llama.js](scripts/llama.js). [packaging/servers](packaging/servers) holds the code that stops a server when Parachute ends and the Whisper patch. The patch reuses the first audio window for language detection, and it takes Whisper’s probability that nobody spoke from the clip itself. The library as published [reads it from the request before](docs/voice-recognition.md#sounds-that-arent-speech). On a Whisper update, review the patch against the new source and run the language probability and silence checks in `npm run test:whisper`.

Build Windows packages on Windows. The program that reads other apps’ buttons there is built from [windows-helper.cs](app/controls/windows-helper.cs) with the C# compiler that’s part of Windows, so there’s nothing to install. `npm start` builds it again after a change. The script links the Visual C++ runtime into the server, because a clean PC doesn’t have it, and adds a second speech server on x64 for processors without AVX. Run `npm run test:whisper -- <path to resources/whisper>` on the unpacked app to transcribe a public recording, restart a stopped server and check that a force quit leaves nothing running. `npm run test:llama -- <path to resources/llama>` starts the other server. Add `--model <folder>` with the two files named in [on-device.js](app/on-device.js) to test an answer too.

The public Windows artifact targets x64. `npm run servers:arm64` is a separate build for the speech and vision helpers, not a Windows ARM installer. It needs an x64 PC with Visual Studio’s ARM64 C++ tools and Clang. Don’t infer ARM support from an x64 installation check.

For a native Windows ARM development build, use ARM64 Node 24 and Visual Studio with the ARM64 C++ tools and ClangCL. Run `npm run pack -- --arm64 --publish never`. The [ARM job](.github/workflows/windows-arm.yml) checks the packaged programs and runs `node scripts/check-device-model.js dist/win-arm64-unpacked/resources/llama`. This downloads the same two pinned Qwen files as setup (1.9 GB) to a temporary directory, asks about a synthetic image and deletes the files. It records separate startup and response times. No microphone, screen capture or desktop input is involved.

Use `npm run dist:win` for Windows x64, `npm run dist:linux` for Linux x64, and `npm run dist` for the local Mac DMG and ZIP. Build on the target OS and architecture. Mac installers require a local Parachute signing identity; this identity does not notarize the app.

Each build compares the packaged app and assets with the files in the build directory, including the unpacked GNOME helper and Linux resources. It also checks for unexpected top-level files, common credential filenames and missing native binaries. Build from a clean checkout. A byte match can catch a packaging mistake, but the source and dependencies still need review.

The [Installers workflow](.github/workflows/installers.yml) builds unsigned Windows and Linux packages on demand. It installs and removes Windows Setup on a hosted runner, starts the `.deb` on Ubuntu and checks the setup window on an offline Debian 13 virtual display as a regular user. Each artifact includes a manifest for its own downloadable files. Use the run and commit when reporting results; [REPORT.md](REPORT.md#verification-at-a-glance) records what passed on which revision. This workflow does not sign packages or publish releases.

When changing the [public download table](README.md#download), verify that the run succeeded, the two artifacts still exist and the extracted filename and checksum lists match. Keep the artifact URLs together in the README; the platform guides point there. Keep a link to successful runs on `main` so visitors have somewhere to go when the artifacts expire.

The repository also retains checks for a maintainer evaluating a separately signed build. These are **not** signing claims about the Actions artifacts:

- On Windows, the [signature verifier](scripts/verify-windows.ps1) checks the expected publisher and timestamps; preserve the Microsoft signature on `d3dcompiler_47.dll`. A complete check includes Setup, the extracted ZIP and the installed directory, plus a standard-user launch from each package on Windows 11 with [Smart App Control enabled](https://learn.microsoft.com/en-us/windows/apps/develop/smart-app-control/test-your-app-with-smart-app-control). A Windows Server runner cannot verify that policy.
- On Mac, the [ZIP verifier](scripts/verify-mac.sh) and [startup check](scripts/check-mac-release.swift) have different jobs. The latter uses window metadata, not the text inside a window or a separate system prompt. Check signing, notarization and permission retention separately.
- On Linux, the [AppImage and archive launch check](scripts/verify-linux-launch.sh) uses fresh virtual X11 displays. A mounted AppImage needs usable FUSE. Setting GNOME session markers doesn’t exercise the actual compositor and portal; that needs a GNOME Wayland session.
- The [release comparison script](scripts/test-release.sh) is for matching packages and a reviewed checkout on a clean, trusted runner. It can compare packaged files and exercise recorded speech with synthetic inputs, not a physical microphone or live account.

Keep signing credentials out of the repository. Before distributing a separately branded build, review the app ID, branding, publisher and update destinations in [package.json](package.json) and [app/updates.js](app/updates.js).

Contributions are accepted under the [MIT license](LICENSE).
