# Parachute, in Rust (work in progress)

> **Do not use this build yet.** It can click and type on your computer, and most of Parachute's safety rules are not in it. The released Parachute is on the [`main` branch](https://github.com/stefanoromang/parachute).

This branch rebuilds Parachute as a Rust desktop agent for Windows, Linux and Apple silicon Macs. You say or type what you want, and it reads the screen, points, clicks and types, using CollectivIQ or a model on your own computer.

Parachute was inspired by [Skydive](https://openai.com/index/meet-skydive/), [Opensky](https://github.com/saadkamal/opensky), [Freefall](https://github.com/walidboulanouar/freefall) and [BUADive](https://github.com/AliSharjeell/BUADive). We ran and tested each of them, kept the features that held up best, and brought them together in Rust with BUADive as the base: the code on this branch began from BUADive v5.0.0 by Ali Sharjeel, under the MIT license. Parachute adds CollectivIQ, where one key reaches GPT, Claude, Gemini, Grok and other models, and its own features, listed [below](#what-is-different-from-buadive-the-code-it-began-from).

## Screenshots

Parachute drew these itself on a Mac, with sample data (`parachute snap`). No real key or task is in them.

<p align="center"><img src="docs/screenshots/welcome.png" width="720" alt="Parachute’s welcome screen: the parachute between two sound waves, the words Welcome to Parachute and a Get started button." /></p>

| Timeline | CollectivIQ’s own models |
| --- | --- |
| <img src="docs/screenshots/timeline.png" width="400" alt="The Timeline asks What can I do for you? above a box that says Describe a task, with Voice and send buttons. The sidebar lists New session, Timeline, Settings and How to use." /> | <img src="docs/screenshots/collectiviq-models.png" width="400" alt="Settings, Model: the provider is CollectivIQ and the model menu is open, listing Claude Haiku 5.5, Claude Sonnet 5.5, Claude Opus 5.5, GPT 6 Luna, GPT 6.2 Astra and Gemini 4 Neon. The API key field is empty." /> |
| Type a task, or press the shortcut to speak. | With a CollectivIQ key, the list comes from CollectivIQ, under each model’s own name. |

| Asking before it acts | The bar at the top of the screen |
| --- | --- |
| <img src="docs/screenshots/allow-or-deny.png" width="400" alt="A question titled Allow this? for Delete 3 files in Finder, with Deny and Allow buttons and the hint Say Allow or Deny." /> | <img src="docs/screenshots/bar.png" width="400" alt="The bar shows the request Draw a house with a red roof, its plan, the tools in use and the reply, with a Stop button." /> |
| Parachute’s own card, on Windows. A Mac and Linux show the system’s dialog. | What Parachute is doing. Stop ends the task. |

| Settings in Light | How to use |
| --- | --- |
| <img src="docs/screenshots/controls-light.png" width="400" alt="Settings, Controls in Light: switches for the notch and Close to menu bar, and the choice of Light, Dark or System." /> | <img src="docs/screenshots/how-to-use.png" width="400" alt="How to use lists your first request in six steps, then when Parachute asks first." /> |
| Light, Dark or System, Pause motion and Sound. | Six steps, when Parachute asks, the story and the license. |

## What is different from BUADive, the code it began from

- **It does not update itself.** There is no update check, download or install. Settings → Updates shows the version and a link.
- **No other program can drive it.** The MCP server and the `connect` command are removed.
- **Asking cannot be switched off.** "Bypass all" is gone from the confirmation, from speech and from Settings. A step that needs a yes does not run when nobody can be asked.
- **CollectivIQ is the default AI**, at `https://api.prod.collectiviq.ai/v1`. A redirect from an AI server is refused.
- **Your AI’s own model list.** With a CollectivIQ key, or any OpenAI-compatible server, Settings lists the models that server serves. Settings → Providers shows only the sign-in tools installed on your computer.
- **A model on your own computer.** It lists the local models from your OpenCode settings and tests one with a sample picture before using it.
- **It contacts no one in the background.** The connection check is off unless you turn it on.
- **It looks and sounds like Parachute.** Light, Dark and System, Pause motion, soft sounds, and a How to use page with the story and the license notice. Settings → Controls has the switches.

## What is not safe yet

These Parachute rules are **not** in this build. [REPORT.md](REPORT.md) lists each one.

- The AI's steps run as they arrive. They are not checked as a group first.
- The AI can open almost any program and read files in your home folder.
- Apps, sites and scrolling can start before you finish a sentence.
- A spoken "yes" can approve paying, sending or deleting on Windows and Linux.
- A confirmation waits forever. It does not time out to "no".
- On Windows and Linux your API key is not saved at all yet, so you paste it each time you start. On a Mac it is kept in the Keychain.
- Guide, Dry run, Activity and Remember do not exist here.

## Build and test

You need Rust 1.99.1 (read from `rust-toolchain.toml`) and, on a Mac, the Xcode command line tools.

```sh
cargo test --locked --workspace
cargo build --locked --release -p parachute-app --bin parachute
```

On Linux, install the packages in [docs/linux.md](docs/linux.md) first. The tests use stand-in servers on your own computer and send no input to your desktop.

`scripts/rename-parachute.py` turns a copy of BUADive into this tree's names. Each BUADive release is renamed with it on the `vendor-buadive` branch and merged here.

## License

MIT. See [LICENSE](LICENSE) for Ali Sharjeel's notice and [NOTICE.md](NOTICE.md) for the other copyright holders, the font and the libraries.

The AI Solution logo and the CollectivIQ name are not covered by the MIT license. Parachute is an independent project. It is not made or endorsed by OpenAI or by the projects named above.
