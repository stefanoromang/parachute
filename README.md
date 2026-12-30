<p align="center">
  <img src="assets/icon.png" width="80" alt="Parachute app icon" />
</p>

<h1 align="center">Parachute</h1>

Parachute is a voice and text command bar for Windows, Linux and macOS. Ask it to point out a button, read a table or click and type in the app in front of you. Use CollectivIQ, a model on your own computer or another provider. Built-in commands work without an AI account.

[Download](#download) · [Try your first command](#first-launch) · [Choose your AI](#choose-your-ai) · [Screenshots](#screenshots) · [Build from source](#build-it-yourself)

Parachute was inspired by [Skydive](https://openai.com/index/meet-skydive/), [Opensky](https://github.com/saadkamal/opensky), [Freefall](https://github.com/walidboulanouar/freefall) and [BUADive](https://github.com/AliSharjeell/BUADive).

<p align="center"><img src="docs/screenshots/current/welcome.png" width="500" alt="Welcome shows example requests to move screenshots, check a budget and turn on dark mode, above the Set up Parachute button." /><br /><em>The welcome screen uses sample requests. Nothing in this example moves your files.</em></p>

<a name="get-it"></a>

## Download

Sign in to GitHub, download the bundle for your system, then extract the outer ZIP. Each bundle contains the packages listed below and a SHA-256 checksum file. The build commit beside each link identifies the source. These are unsigned GitHub Actions builds.

| Your computer | Download | Which file to use |
| --- | --- | --- |
| Windows x64 | [Windows x64 bundle](https://github.com/stefanoromang/parachute/actions/runs/52660471914/artifacts/18203339043) · [`fa1e8d2`](https://github.com/stefanoromang/parachute/commit/fa1e8d2) | Use **Setup.exe** to install for your account, or extract the inner **ZIP** and open `Parachute.exe`. [Windows setup and checksums](docs/windows.md) |
| Linux x64 | [Linux x64 bundle](https://github.com/stefanoromang/parachute/actions/runs/52660471914/artifacts/18205059318) · [`fa1e8d2`](https://github.com/stefanoromang/parachute/commit/fa1e8d2) | Choose **.deb** on Debian or Ubuntu, **AppImage** to run a single file, or **tar.gz** if you can’t use AppImage. [Linux setup and checksums](docs/linux.md) |
| Mac (Apple silicon or Intel) | [Run from source](#build-it-yourself) | The installer workflow does not supply a Mac download. |

GitHub keeps these artifacts for 14 days. If a link expires, open a [successful Installers run on `main`](https://github.com/stefanoromang/parachute/actions/workflows/installers.yml?query=branch%3Amain+is%3Asuccess). Under **Artifacts**, choose `parachute-windows-x64` or `parachute-linux-x64`. If no run has files, [use the source](#build-it-yourself). Keep your operating system’s security protections on.

<a name="local-commands"></a>

## First launch

1. Open Parachute and choose **Set up Parachute**. You can skip the microphone, choose **Decide later** on the AI screen and skip the desktop practice. On Linux, local speech needs a [separate Whisper server](docs/local.md#add-voice-with-whisper); **Type for now** works without it.
2. Open the bar with the shortcut setup shows, or use the menu bar on Mac or the tray on Windows and Linux. Type `label Hello` and press **Enter**. A temporary **Hello** label appears on the desktop. This exact command does not call a model.
3. Open the gear in the bar and choose **What you can say**. Select an example to preview what it does without running it. **How to use** holds the offline walkthrough. When you want an AI, open **Settings → Your AI → Switch**.

For a screen request, close private windows and notifications first. On Mac, screen capture and input need separate permissions in System Settings. Windows protects elevated windows from standard apps. On Linux, what you can share or control depends on your [desktop session](docs/linux.md). **Settings → Access → Check my computer** checks locally without sending clicks, recording audio or contacting a model.

<a name="choose-a-connection"></a>

## Choose your AI

<img src="app/brand/ai-solution-logo-dark.png" width="240" alt="AI Solution, Powered by CollectivIQ" />

**Use CollectivIQ (recommended).** In CollectivIQ, open **Settings → Developer Access → Create API key** and choose **Developer API**, not Standard. Paste the key into Parachute and choose **Connect**. Pick a model from your account and press **Continue**. Parachute uses the fixed address `https://api.prod.collectiviq.ai/v1`; there’s no server address to enter. Setup checks picture support with a sample image, not your desktop. Screen requests use your CollectivIQ allowance. [See the key screen](docs/screenshots/current/collectiviq-setup.png).

**Use a model on your computer.** The **Keep it on…** option looks in your [OpenCode](https://opencode.ai) settings for models served from this computer (for example, on `localhost`). It lists up to 50 without importing keys or starting servers. Start your server, select its model and choose **Use this model** to test it with a sample picture. A local server can still forward requests; check its settings before sharing your screen. Packaged Mac and Windows apps also offer an optional 1.9 GB offline model download. On Linux, bring your own [local server](docs/local.md). [See the sample model list](docs/screenshots/current/local-models.png).

You can also choose **Use ChatGPT** to sign in, or **Another key or server** for a supported provider such as [Anthropic](docs/anthropic.md) or an OpenAI-compatible server. Parachute doesn’t fall back from a local model to a cloud provider. For keys supplied through the environment, see [gateway settings](SECURITY.md#custom-gateways).

## Stay in control

In **Settings → Control mode**, choose how much Parachute can do. The bar shows the active mode.

| Mode | What happens when you ask |
| --- | --- |
| **Guide** | Parachute can read the screen, answer and point. You do the clicking and typing. |
| **Dry run** | You see the proposed steps before they run. **Run** applies only to that group; **Cancel** sends none of its input. Any required sensitive-action approval still applies. |
| **Drive** (default) | Parachute can click and type. With the default **Ask before** setting it asks about AI steps it identifies as sensitive, such as sending or deleting. Ordinary clicks and explicit built-in commands can run without a second question. |

**Stop** in the bar or tray ends the task, microphone and screen sharing. It cannot undo a click or recall data already sent. A model can misread a button or follow instructions on a page, so check the target before approving.

Guide and Dry run limit actions; they do not make a cloud request private. Your chosen service can receive your request, selected screen, recent conversation and action results. **Settings → Voice** tells you who hears you. Packaged Windows and Mac apps transcribe locally by default; a live voice connection can send audio and screen updates until you stop. [Privacy and permissions](SECURITY.md).

**Activity** is off by default. If you turn it on, Parachute keeps up to 200 action outcomes for 30 days on this device, without your words, screenshots or audio. [Export the five fields](docs/activity-exports.md) as CSV, JSON, Markdown or PDF. A saved export is yours to delete. To undo typing, check the original app and use its Undo.

[Built-in commands](docs/commands.md) · [Pause and resume a task](docs/commands.md#pause-a-task-and-come-back) · [Remember an instruction](docs/commands.md#remember-an-instruction) · [Product guide](PRODUCT.md)

## Screenshots

These images show Parachute’s own HTML screens, captured offline in headless Chromium with sample data and platform settings. They show what you’ll see **inside the app**, not a native installer, a personal desktop or a live model response.

| Windows: open the bar | Linux: start without a microphone |
| --- | --- |
| <img src="docs/screenshots/current/windows-setup.png" width="360" alt="Windows setup displays the Ctrl and Space keys under Call it from anywhere, with an option to skip." /> | <img src="docs/screenshots/current/linux-setup.png" width="360" alt="Linux setup without local speech shows a muted microphone and offers Open the guide or Type for now." /> |
| The sample shortcut is **Ctrl + Space**. Use whichever shortcut setup shows on your PC. | **Type for now** continues setup without starting the microphone. |

<details>
<summary>AI setup: choose a provider, connect CollectivIQ or use a local model</summary>

<p><img src="docs/screenshots/current/choose-ai.png" width="480" alt="Choose your AI recommends CollectivIQ and also offers a model on this PC, ChatGPT, another key or server, and Decide later." /><br /><em>On the Windows setup screen, Decide later takes you straight past the provider choices.</em></p>

| CollectivIQ key | Models from OpenCode |
| --- | --- |
| <img src="docs/screenshots/current/collectiviq-setup.png" width="360" alt="Use CollectivIQ shows an empty Developer API key field, the fixed destination api.prod.collectiviq.ai and a disabled Connect button." /> | <img src="docs/screenshots/current/local-models.png" width="360" alt="Two sample models share a localhost server. Only Example vision model lists picture support; Use this model tests the selection." /> |
| The field is empty. You supply your own Developer API key. | These names are examples; your choices come from your own settings. |

</details>

<details>
<summary>Settings: what Guide allows and what Activity keeps</summary>

| Control mode (detail) | Activity (detail) |
| --- | --- |
| <img src="docs/screenshots/current/control-mode.png" width="320" alt="Settings shows Guide selected in the Control mode menu. The description says Parachute can answer and point, but cannot click or type." /> | <img src="docs/screenshots/current/activity.png" width="320" alt="Activity has four export controls above three sample outcomes: an option selection completed, a scroll sent and a workflow stopped." /> |
| This example uses Guide with a sample CollectivIQ model. | Activity records that a scroll was sent, not which page you were reading. |

</details>

## Where it stands

Electron runs the desktop and handles approvals, screen sharing and Stop. A bundled [Rust core](docs/rust-migration.md) checks which actions Guide allows and whether a saved workflow can continue. The included Rust command-line tool lets you practice on sample controls or summarize an exported Activity CSV. You don’t need to install Rust to use any of the downloads.

The [Windows installer check](https://github.com/stefanoromang/parachute/actions/runs/52660471914/job/162967286455) installed the x64 Setup, verified its first window and uninstalled it. The [Linux installer check](https://github.com/stefanoromang/parachute/actions/runs/52660471914/job/162986136997) started the `.deb` on Ubuntu and opened a setup window offline on Debian 13 as a regular user. All five downloads matched their SHA-256 checksums. Those checks didn’t exercise Windows 11 Smart App Control, a real Wayland portal or a complete first session with a live AI in either installed app.

GitHub had no runner available for the [Apple silicon desktop check on this build](https://github.com/stefanoromang/parachute/actions/runs/52660451213/job/162967207116). Earlier [Apple silicon](https://github.com/stefanoromang/parachute/actions/runs/52619503669/job/162830115509) and [Intel Mac](https://github.com/stefanoromang/parachute/actions/runs/52643408428/job/162910558811) desktop checks passed on the revisions linked. Keeping Mac permissions through an in-place upgrade still needs a hands-on check. See [verification by revision](REPORT.md#verification-at-a-glance), [earlier visual checks](REPORT.md#visual-evidence) and the [roadmap](ROADMAP.md).

### Check for updates

**Settings → More → Updates → Check now** checks GitHub for a compatible stable release. **View release** opens the [release page](https://github.com/stefanoromang/parachute/releases/latest) only if there’s a match and you choose it. This check doesn’t find Actions artifacts, download updates or install anything. For workflow builds, use the [download links](#download).

## Build it yourself

Use Git, Node.js 24 and npm on a graphical desktop. Clone the repository’s default branch (`main`). Review the checkout before starting an app that can control your desktop.

```sh
git clone https://github.com/stefanoromang/parachute.git
cd parachute
node scripts/check-lockfile.js
npm ci --ignore-scripts
npm start
```

The first launch may download Electron. `npm start` uses the bundled Rust/Wasm module; you don’t need a Rust compiler or the optional BUADive checkout to run the desktop. The separate [Rust companion](docs/rust-migration.md) offers offline practice and can summarize an exported Activity CSV.

To package the app, follow the [Rust toolchain setup](CONTRIBUTING.md#build-and-check-the-rust-workspace) and [platform build instructions](CONTRIBUTING.md#package-a-build). On Windows and Mac, building the bundled voice and vision servers also needs Git, CMake and a C++ toolchain.

| Command | Result |
| --- | --- |
| `npm run check` | Check formatting and run the tests. |
| `npm run pack` | Build an unpacked development app. |
| `npm run dist:win` | Build Windows x64 Setup and ZIP on Windows. |
| `npm run dist:linux` | Build the x64 `.deb`, AppImage and tar.gz on Linux. |
| `npm run dist` | On Mac, build the DMG and ZIP using your own [Parachute Self-Signed identity](scripts/make-mac-identity.sh). This is not Apple notarization. |

## Inspired by

- [Skydive](https://openai.com/index/meet-skydive/)
- [Opensky](https://github.com/saadkamal/opensky)
- [Freefall](https://github.com/walidboulanouar/freefall)
- [BUADive](https://github.com/AliSharjeell/BUADive)

## License

Parachute's code began from Opensky's. Both use the MIT license. See [LICENSE](LICENSE) for the terms and Opensky's copyright notice.

Copyright 2026 Saad Kamal and Opensky contributors.
Copyright 2026 Stefano Roman and Parachute contributors.

The Rust phrase aliases and visual settling code adapted from BUADive retain [Ali Sharjeel’s MIT notice](app/rust/BUADive-LICENSE.txt).

The AI Solution logo and the CollectivIQ name are not covered by the MIT license. See [TRADEMARKS.md](TRADEMARKS.md). The typefaces in `app/fonts` are under the SIL Open Font License, and each has its license file beside it.

Parachute draws inspiration from [Skydive](https://openai.com/index/meet-skydive/), [Opensky](https://github.com/saadkamal/opensky), [Freefall](https://github.com/walidboulanouar/freefall) and [BUADive](https://github.com/AliSharjeell/BUADive). It is an independent project and is not made or endorsed by OpenAI or by those projects.
