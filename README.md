# Parachute

**Parachute is a desktop agent for Mac and Windows.** You say or type what you want, and it opens apps, points to buttons, clicks, scrolls and types for you. It works with CollectivIQ, or with a model that runs on your own computer.

Parachute is a fork of Opensky by Saad Kamal. Opensky is free under the MIT license, and so is Parachute. [What Parachute changed](#what-parachute-changed) · [License](#license)

> **Early work.** Parachute is being built in the open. Read [Where it stands](#where-it-stands) before you rely on it. It can click and type on your real computer, so start with something small and watch it work.

## Where it stands

| | |
| --- | --- |
| Mac, Apple silicon | Builds and runs. Tried by hand on one Mac. |
| Windows | Not built or tried yet. |
| Linux | Not supported. Parachute removed Opensky's Linux code. |
| Tests | 1,728 automated tests, of which 12 still fail. All 12 are tests that drove the removed Linux code and are being rewritten for Mac and Windows. |
| Downloads | None published yet. [Build it from source](#build-from-source). |

Parachute publishes no speed figures. Opensky's own measurements were made on Opensky and are not repeated here.

## Choose your AI

Setup asks which AI should read your screen and work out the steps.

| Choice | What it means |
| --- | --- |
| **Use CollectivIQ** (recommended) | Paste your CollectivIQ API key. The server, `api.prod.collectiviq.ai`, is already set. Then pick a model from your own list. Your screen and requests go only to that address. |
| **Keep it on this Mac** or **this PC** | Nothing you say or show leaves your computer. If you already run a model here for [OpenCode](https://opencode.ai), Parachute finds it in your OpenCode settings and offers it. Otherwise it can download a small one, 1.9 GB. |
| **Use ChatGPT** | Sign in with the account you have. |
| **Another key or server** | A key from OpenAI, Google, OpenRouter and others, or the address of your own server. |

**About the models it finds on your computer.** Parachute reads the list of models from your OpenCode settings file. It takes only a server on this computer from that file, never reads a key that is in it, and tests the server before using it.

**Your voice.** By default, speech becomes text on your computer, and the AI gets the text. **Settings → Voice** shows who hears you.

## Stay in control

- **Stop** always works. Press it in the bar, or press Esc twice.
- Before it sends, buys, deletes, moves or records something, Parachute shows what it is about to do and waits for you.
- Close anything private first. Once an AI is connected, it can see your screen.
- A web page can hide text that gives orders to an AI. Only take it to sites you trust.

[What leaves your computer, and when Parachute asks first](SECURITY.md) · [Everything it does](PRODUCT.md) · [Commands you can type without an AI](docs/commands.md)

## First launch

Parachute isn't signed by Apple or Microsoft, because that takes paid certificates it doesn't have.

- **Mac.** The app is signed with Parachute's own certificate, which macOS doesn't know. If macOS says it can't check the app, right-click it in Applications and choose **Open**. That certificate stays the same from one build to the next, so the permissions you give are meant to survive an update. This has been checked on two builds, not yet across a real update.
- **Windows.** Windows will warn about an unknown publisher.

When downloads exist, each will come with a `SHA256SUMS` file so you can check that what you got is what was published.

## Build from source

Use Node.js 24 or newer, npm and CMake. This builds for the computer you are on.

```sh
git clone https://github.com/stefanoromang/parachute.git
cd parachute
node scripts/check-lockfile.js
npm ci --ignore-scripts
npm start
```

| Command | What it does |
| --- | --- |
| `npm run check` | Checks formatting and runs the tests. |
| `npm run pack` | Builds the speech and local-AI servers, then an unpacked app. |
| `npm run dist` | Also makes the installers. |

On a Mac, `pack` and `dist` sign the app with an identity called “Parachute Self-Signed”. Make your own once with `scripts/make-mac-identity.sh`. Your identity is yours: it lives in a keychain on your computer and is never part of this repository.

## What Parachute changed

- **CollectivIQ first.** It is the recommended way to choose an AI, with the server already set.
- **Models already on your computer.** Found in your OpenCode settings and offered before any download.
- **CollectivIQ's look.** Its colors and typefaces, and a parachute for the icon.
- **Mac and Windows only.** Opensky's Linux code, website, demo videos, translated guides and published measurements were removed.
- **Updates.** Parachute never installs an update by itself. It only tells you a newer version exists.

Opensky keeps improving, and Parachute takes its fixes with `scripts/sync-upstream.sh`.

## License

MIT. See [LICENSE](LICENSE).

Copyright 2026 Saad Kamal and Opensky contributors.
Copyright 2026 Stefano Roman and Parachute contributors.

The AI Solution logo and the CollectivIQ name are not covered by the MIT license. See [TRADEMARKS.md](TRADEMARKS.md). The typefaces in `app/fonts` are under the SIL Open Font License; each has its license file beside it.

Parachute is an independent project. It is not made or endorsed by OpenAI, and it is not Opensky.
