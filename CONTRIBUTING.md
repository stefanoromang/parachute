# Contributing to Parachute

> **This guide has not been rewritten for Parachute yet.** It describes the app as it was when Parachute began. Where this page and the [README](README.md) disagree, the README is right.

If a click lands a few pixels off on your display or Parachute cuts you off mid-sentence, I’d like to hear about it. A [bug report](https://github.com/stefanoromang/parachute/issues/new?template=bug.yml) with a command I can try is a good place to start.

## What helps most right now

Thank you for wanting to help. Until 31 December 2026 we’re focusing on fixing bugs, so that anyone can install Parachute and start using it. My announcement explains why.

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
| Desktop drivers | [native.js](app/native.js) and linux.js |
| Bar, settings and trusted bridge | [bar.js](app/bar.js), [settings.js](app/settings.js) and [preload.js](app/preload.js) |
| Tray, taskbar and Dock | [presence.js](app/presence.js) and [menu.js](app/menu.js) |
| Audio, speech boundaries and the packaged servers | [audio.js](app/audio.js), [speech.js](app/speech.js), [whisper.js](app/whisper.js) and [on-device.js](app/on-device.js) |
| Model sessions | [gemini.js](app/gemini.js), [gemini-wire.js](app/gemini-wire.js), [codex.js](app/codex.js), [realtime.js](app/realtime.js), [local-vision.js](app/local-vision.js), [minicpm.js](app/minicpm.js), [openai.js](app/openai.js) and [openrouter.js](app/openrouter.js) |
| Setup and provider selection | [setup-window.js](app/setup-window.js), [setup.js](app/setup.js), [ai.js](app/ai.js), [connections.js](app/connections.js), [providers.js](app/providers.js) and [permissions.js](app/permissions.js) |
| What went wrong, and the way back | [trouble.js](app/trouble.js) |
| How anything looks, reads or behaves | [DESIGN.md](DESIGN.md), then the [pictures](design/SCREENS.md) and [components](design/COMPONENTS.md) |
| Icons and banner | Edit the icon’s SVG or the website, then run `npm run assets` |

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

Run `npm run screenshots` in a graphical session to capture the README gallery. It uses sample data and captures only Parachute’s own windows. Run `npm run demo-previews` to rebuild both README play buttons from the clean video posters. Set the durations in the preview script when replacing a demo. Run `node scripts/shopping-gif.js` with FFmpeg and Arial installed to rebuild the README animation from the published shopping video. Run `npm run assets` in a graphical session after changing the icon or the website’s opening view. It redraws the app icons, the README banner and the social card. On your fork, upload the card under **Settings → General → Social preview**.

## Update the engineering post

Edit the article and run `npm run post` to rebuild its GitHub Pages copy and charts. The interactive figure reads the recorded points at build time. Check the medians and targets offline with `npm run results`. For a new benchmark, save the original responses and record any scoring corrections separately.

## Package a build

The macOS and Windows packages include a speech server built from pinned [whisper.cpp](https://github.com/ggml-org/whisper.cpp) source and a pinned multilingual model. Apple silicon Macs use Small Q5_1 (190 MB). Intel Macs and Windows use Base Q5_1 (60 MB). The installer checks the exact file list and model digest for the target. See [the voice benchmark](docs/voice-recognition.md#replay-the-english-commands). They also include the server from pinned [llama.cpp](https://github.com/ggml-org/llama.cpp) source, about 20 MB, for people who keep their AI on the computer. That model isn’t in the package. Parachute downloads it when someone chooses it. `npm run pack` and `npm run dist` prepare all of this. You’ll need Git, CMake and a C++ toolchain (Xcode Command Line Tools, or Visual Studio Build Tools with the C++ workload). The result is cached in `vendor/`. `npm run pack` uses its own app ID, so macOS keeps its permissions apart from the Parachute you installed. Only sign `npm run dist` builds with the release identity. To change the version, edit the commit in [scripts/whisper.js](scripts/whisper.js) or [scripts/llama.js](scripts/llama.js). [packaging/servers](packaging/servers) holds the code that stops a server when Parachute ends and the Whisper patch. The patch reuses the first audio window for language detection, and it takes Whisper’s probability that nobody spoke from the clip itself. The library as published [reads it from the request before](docs/voice-recognition.md#sounds-that-arent-speech). On a Whisper update, review the patch against the new source and run the language probability and silence checks in `npm run test:whisper`.

Build Windows packages on Windows. The program that reads other apps’ buttons there is built from [windows-helper.cs](app/controls/windows-helper.cs) with the C# compiler that’s part of Windows, so there’s nothing to install. `npm start` builds it again after a change. The script links the Visual C++ runtime into the server, because a clean PC doesn’t have it, and adds a second speech server on x64 for processors without AVX. Run `npm run test:whisper -- <path to resources/whisper>` on the unpacked app to transcribe a public recording, restart a stopped server and check that a force quit leaves nothing running. `npm run test:llama -- <path to resources/llama>` starts the other server. Add `--model <folder>` with the two files named in [on-device.js](app/on-device.js) to test an answer too.

The x64 package also carries both servers for Windows on ARM, where the app itself runs in emulation. `npm run servers:arm64` builds them on an x64 PC with Visual Studio’s ARM64 C++ tools and Clang. Without them the package still works and prints a warning, but a release needs them.

For a native Windows ARM development build, use ARM64 Node 24 and Visual Studio with the ARM64 C++ tools and ClangCL. Run `npm run pack -- --arm64 --publish never`. The [ARM job](.github/workflows/windows-arm.yml) checks the packaged programs and runs `node scripts/check-device-model.js dist/win-arm64-unpacked/resources/llama`. This downloads the same two pinned Qwen files as setup (1.9 GB) to a temporary directory, asks about a synthetic image and deletes the files. It records separate startup and response times. No microphone, screen capture or desktop input is involved.

Run `npm run dist -- --publish never` on the OS and architecture you’re targeting. For Linux x64, you can use `npm run dist:linux`. Building on the target OS lets npm install the correct optional Koffi binary.

Each build compares the packaged app and assets with the files in the build directory, including the unpacked GNOME helper and Linux resources. It also checks for unexpected top-level files, common credential filenames and missing native binaries. Build from a clean checkout. A byte match can catch a packaging mistake, but the source and dependencies still need review.

For release checks, use `npm run verify:mac -- path/to/Parachute.zip` on a Mac. For Windows x64 releases, configure the signing identity and run `npm run dist:win -- --config.win.forceCodeSigning=true`. This builds Setup and the ZIP together without publishing. Keep the Microsoft signature on `d3dcompiler_47.dll`. Review the DLL list in `build.win.signExts` on Electron updates.

Before publishing, run `./scripts/verify-windows.ps1 -Path <path>` in PowerShell on Setup, the extracted ZIP directory and the installed directory. Test startup from both packages as a standard user on a clean Windows 11 machine with [Smart App Control enabled](https://learn.microsoft.com/en-us/windows/apps/develop/smart-app-control/test-your-app-with-smart-app-control). Check that setup opens and that Windows records no Code Integrity blocks. Generate checksums and update metadata from the final signed files.

The release workflow verifies the published checksums. It checks the Mac signatures and notarization tickets. On Windows, it checks signatures and timestamps, compares the installed files with the ZIP, starts both copies, checks for a visible setup window and the package’s own native module, and uninstalls the app. The startup check looks for Code Integrity events 3033 and 3077 even if the app fails to open. Windows Server cannot confirm Windows 11 Smart App Control enforcement. When PowerShell reports a catalog signature for the Microsoft DLL, the verifier uses SignTool from the Windows SDK to check the embedded signature. Both Linux archives run unpacked on separate virtual X11 displays.

The X11 capture test runs only on a new 1920 × 1200 Xvfb display in the trusted Linux job. It checks the local X server and its authority file, then verifies both halves of a test page in two successive screen streams. The red and blue halves trade places between streams. No image is saved or sent to a provider.

For trusted Linux builds and public downloads, the startup check compares the mounted AppImage with the tar.gz on fresh virtual X11 displays. It checks the window’s process and profile lock, waits 20 seconds and runs `--stop`. One pass sets GNOME session markers to exercise the X11 relaunch. The other checks ordinary X11 startup. A real GNOME Wayland session is still needed to check the compositor and portal. A runner without usable FUSE cannot verify a mounted launch.

On the official GitHub-hosted runners, [release tests](scripts/test-release.sh) compare the downloaded app’s manifest, code and assets with the release checkout. The [Mac startup check](scripts/check-mac-release.swift) opens the verified ZIP’s app with a fresh profile and checks twice for the same visible setup-sized window. It reads window metadata only. It cannot verify the text inside the window or a separate system prompt.

The speech tests use the downloaded speech programs on Mac and Windows. Linux builds a separate test server. A hidden Electron window runs the reviewed code against a synthetic spoken request and checks the result, cancellation and refusal. No microphone or live provider is involved. A published release and a manual run from its matching tag run these checks. A manual run from a different revision can still check older downloads without comparing them to newer source.

For a pre-release check, run the workflow manually from the reviewed release commit with the release tag, numeric draft ID and one of **mac**, **windows** or **linux**. Only do this for files ready to share. The staging job makes those two files available to repository readers as an Actions artifact for one day. Only that job gets the access GitHub requires to read drafts. It runs no code from the packages or checkout. The launch tests run separately with read-only permissions. Forks should set their publisher in [the verifier](scripts/verify-windows.ps1).

To publish updates, attach the final packages and the matching platform metadata (`latest-mac.yml`, `latest-linux.yml` or `latest.yml`) to the same stable `vX.Y.Z` release. Check filenames, sizes and SHA-512 digests against the final files after signing, notarization and stapling. Update the download links in the main and translated READMEs together.

Keep signing credentials out of the repository. For a fork, change the app ID, branding, publisher and update destinations in [package.json](package.json) and [app/updates.js](app/updates.js) before distributing builds.

Contributions are accepted under the [MIT license](LICENSE).
