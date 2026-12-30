<p align="center">
  <img src="assets/icon.png" width="112" alt="Parachute" />
</p>

<h1 align="center">Parachute</h1>

<p align="center">
  <strong>Your computer, by voice.</strong><br />
  Say or type what you want. Parachute sees your screen and does the clicking.
</p>

<p align="center">
  <a href="#get-it">Get it</a> ·
  <a href="#choose-your-ai">Choose your AI</a> ·
  <a href="#stay-in-control">Stay in control</a> ·
  <a href="#where-it-stands">Where it stands</a> ·
  <a href="#build-it-yourself">Build it yourself</a>
</p>

<p align="center">
  <img src="docs/screenshots/setup-welcome.png" width="720" alt="Parachute's welcome screen: a small bar that reads “Put my screenshots in a folder”, over mountains in purple and pink." />
</p>

Parachute is a desktop agent for **Mac, Windows and Linux**. Ask it to open an app, find a button, fill in a form or tidy a folder, and it clicks, scrolls and types for you while you watch. It works with **CollectivIQ**, or with a model that runs on your own computer.

Parachute was inspired by [Skydive](https://openai.com/index/meet-skydive/), [Opensky](https://github.com/saadkamal/opensky), [Freefall](https://github.com/walidboulanouar/freefall) and [BUADive](https://github.com/AliSharjeell/BUADive).

<p align="center">
  <img src="app/brand/ai-solution-logo-dark.png" width="300" alt="AI Solution, Powered by CollectivIQ" />
</p>

## Choose your AI

Setup asks which AI should read your screen and work out the steps.

<p align="center">
  <img src="docs/screenshots/setup-ai.png" width="720" alt="Choose your AI. Use CollectivIQ is the large, recommended card. Beside it: Keep it on this Mac, Use ChatGPT, and Another key or server." />
</p>

| Choice | What it means |
| --- | --- |
| **Use CollectivIQ** (recommended) | Paste your CollectivIQ API key. The server, `api.prod.collectiviq.ai`, is already set. Then pick a model from your own list. |
| **Keep it on this computer** | Use a model already running here for [OpenCode](https://opencode.ai), or download a 1.9 GB model. The bundled model processes requests locally. If you supply a server, its own privacy settings apply. |
| **Use ChatGPT** | Sign in with the account you have. |
| **Another key or server** | Use [Anthropic directly](docs/anthropic.md) with a workspace Developer API key, a key from OpenAI, Google, OpenRouter or another supported service, or the address of your own server. |

### CollectivIQ, in two steps

In CollectivIQ, go to **Settings → Developer Access → Create API key** and choose **Developer API**. A Standard key won’t work with the gateway. In Parachute, paste your key, then pick a model. Setup tests the connection with a sample image rather than your desktop.

| | |
| :-: | :-: |
| <img src="docs/screenshots/setup-collectiviq.png" width="420" alt="Use CollectivIQ: one box to paste the API key. Below it: your screen and requests go only to api.prod.collectiviq.ai." /> | <img src="docs/screenshots/setup-collectiviq-models.png" width="420" alt="Connected. A list of models to choose from, each tested to see your screen." /> |
| Paste your key | Pick a model |

### A model you already run

If your OpenCode settings list models at a loopback address, Parachute can offer up to 50 of them without a download. Listing a model does not mean its server is running.

<p align="center">
  <img src="docs/screenshots/setup-local.png" width="720" alt="Private on this Mac. From your OpenCode settings: a model that can see your screen, and a button, Use this model." />
</p>

Parachute reads your OpenCode settings to find model names and addresses on this computer. It doesn’t import API keys from that file. When you choose a model, Parachute checks it with a sample image before using it for your screen.

**Your voice.** By default, speech becomes text on your computer, and the AI gets the text. **Settings → Voice** shows who hears you. With **Spoken answers** turned on and a local system voice available, Parachute releases the microphone before it reads the finished answer. Stop or Esc silences it. Listening again takes a new press.

## Stay in control

**Choose how Parachute helps.** In **Settings → Control mode**, choose **Drive** to let it click and type, **Guide** to get answers and pointers without clicks or typing, or **Dry run** to review each group of steps first. The bar shows the active mode. In Dry run, only **Run** releases the group you just read. Required sensitive-action approvals still apply. **Cancel** leaves that group unexecuted.

**Return to a task deliberately.** Open the bar while an eligible typed request such as `summarize this page` is working and type `pause task`. Later, return to the page and type `resume task`. Parachute asks again against the current screen; it does not replay clicks or reuse an approval. [List, resume or discard paused tasks](docs/commands.md#pause-a-task-and-come-back).

**Settings → How to use** opens an offline reading window with the first steps, project story, MIT license and trademark notice. Its **What you can say** link returns to the searchable command guide.

**Activity** is off by default. Turn it on to keep up to 200 action outcomes for 30 days on this device. The record shows actions such as “Type text” and “Declined”, never the text, pictures or audio themselves. Save the same five fields as CSV, JSON, Markdown or PDF, or clear the history. To undo an edit, use **Undo** in the original app; Activity can’t tell which edit that app would undo now.

**Remember a preference.** Type `remember Use short paragraphs`. Guide refuses the command. In Dry run, review the line and choose **Run**, then **Allow** in the separate save question. Drive asks only for **Allow**. Saved lines accompany future requests to whichever AI you choose. Edit or remove them in **Settings → More → Instructions**; clearing Activity does not remove instructions.

**Learn a command before running it.** Open the gear in the bar and choose **What you can say**. Search for a phrase or an effect, such as “clipboard”. Select an example to read its preview. The guide works offline and leaves your desktop and command draft alone.

**Appearance** is on the main Settings page. Choose **Light**, **Dark** or **System**. System follows your computer while Parachute is open; the other choices affect only Parachute’s windows. Turn on **Pause motion** to stop animations, or leave it off to follow your computer’s motion setting. **Sound** mutes the recorded confirmations for appearance changes and CSV/PDF exports. [See the two themes and command guide](REPORT.md#visual-evidence).

- **Stop** always works. Press it in the bar, or press Esc twice.
- In **Drive**, with the default **Ask before** setting, Parachute pauses for AI-proposed actions it identifies as sensitive, such as sending, buying, deleting, moving or recording. Check the target and details before pressing **Allow**. An explicit command such as `Record 10` doesn’t ask a second time in Drive.
- Close anything private before asking an AI to look. A normal request can include a picture of the selected screen; live conversation can keep sharing until you stop.
- A web page can hide text that gives orders to an AI. Only take it to sites you trust.

<p align="center">
  <img src="docs/screenshots/setup-access.png" width="720" alt="Let Parachute help on screen. Two things to allow: click and type, and see your screen. Each has its own switch." />
</p>

[What leaves your computer, and when Parachute asks first](SECURITY.md) · [Everything it does](PRODUCT.md) · [Commands you can type without an AI](docs/commands.md)

## Where it stands

Parachute is early, and it can click and type on your real computer. Start with something small and watch it work.

| | |
| --- | --- |
| **Mac**, Apple silicon | The [native desktop CI job](https://github.com/stefanoromang/parachute/actions/runs/52619503669/job/162830115509) passed at `9c44d72`. A newer unsigned development package was verified separately. A real upgrade preserving previously granted permissions is still untested. |
| **Mac**, Intel | The [full Intel desktop check](https://github.com/stefanoromang/parachute/actions/runs/52643408428/job/162910558811) passed, including packaged speech, a recorded multi-step task and all 336 scroll cases with no false positives in 1,098 non-scroll cases. The CPU-only speech binary no longer initializes unused Metal libraries at startup. [Verification by revision](REPORT.md#verification-at-a-glance) |
| **Linux**, x64 | The [installer job](https://github.com/stefanoromang/parachute/actions/runs/52638069033/job/162892649360) built the `.deb`, AppImage and archive. Ubuntu installed and started the `.deb`; on offline Debian 13, the installed Rust companion opened the packaged desktop as a nonroot user. [Linux guide](docs/linux.md) |
| **Windows**, x64 | The [installer job](https://github.com/stefanoromang/parachute/actions/runs/52638069033/job/162892648955) installed the unsigned x64 package, ran its Rust companion, verified the desktop’s first window and uninstalled it. Windows 11 Smart App Control remains untested. |
| **Live AI task** | CollectivIQ (GPT-6.1 Terra) and local Qwen4 each selected the requested button in an isolated practice page and read its new receipt correctly. Each used two real requests. The page was generated for the test; this did not exercise an installed app on a personal desktop. |

The current source keeps the Electron desktop and uses bundled Rust for local checks. A separate Rust terminal program lets you practice without touching the desktop and summarize an exported Activity CSV. The [Rust integration record](docs/rust-migration.md) distinguishes those features from a native GUI and explains what the offline disappearance test measures. The direct Anthropic connection has mock protocol tests, not a live account result. None of this is an app-wide speed measurement.

## Get it

Nothing is published as a release yet. Until then:

- **Mac.** [Build it yourself](#build-it-yourself). It takes one command.
- **Linux and Windows.** Download the [verified `127d93d` build](https://github.com/stefanoromang/parachute/actions/runs/52638069033) or choose a newer successful run under [Actions → Installers](../../actions/workflows/installers.yml). You need to be signed in to GitHub to download the artifacts. Each platform’s checksum manifest covers exactly its downloadable files.

### First launch

Parachute isn't signed by Apple or Microsoft, because that takes paid certificates it doesn't have.

- **Mac.** The app uses Parachute’s own signing certificate. macOS may ask you to confirm the first launch. The stable signing identity is intended to preserve permissions between builds; that still needs a hands-on update check.
- **Windows.** Windows will warn about an unknown publisher. Choose **More info**, then **Run anyway**.
- **Debian and Ubuntu.** `sudo apt install ./Parachute-0.1.0-linux-amd64.deb`. This also installs what Parachute needs to click and type.

### Check for updates

In **Settings → More → Updates**, **Check now** asks GitHub for a newer stable release for your computer. You can also choose **Check for updates** in the app’s tray or Dock menu. If a compatible release exists, **View release** opens the [project’s release page](https://github.com/stefanoromang/parachute/releases/latest); **Later** leaves it closed. Parachute never checks in the background, downloads an app update, or installs one when you quit.

## Build it yourself

Use Node.js 24, npm and CMake for the Electron desktop. `npm start` uses the bundled Wasm; desktop users do not need Rust or the optional BUADive source checkout. To package the app, rebuild the module or build the native practice program, set up [Rust 1.99.1](CONTRIBUTING.md#build-and-check-the-rust-workspace).

```sh
git clone --branch first-use-experience https://github.com/stefanoromang/parachute.git
cd parachute
node scripts/check-lockfile.js
npm ci --ignore-scripts
npm start
```

| Command | What it does |
| --- | --- |
| `npm run check` | Checks formatting and runs the tests. |
| `npm run pack` | Builds the speech and private-AI servers, then an unpacked app. |
| `npm run dist` | Mac: also makes the disk image and the ZIP. |
| `npm run dist:linux` | Linux: the `.deb`, the AppImage and the archive. |
| `npm run dist:win` | Windows: the installer and the ZIP. |

On a Mac, the installers are signed with an identity called “Parachute Self-Signed”. Make your own once with `scripts/make-mac-identity.sh`. Your identity is yours: it lives in a keychain on your computer and is never part of this repository.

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

Parachute is an independent project. It is not made or endorsed by OpenAI, and it is not Skydive, Opensky, Freefall or BUADive.
