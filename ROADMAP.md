# Parachute roadmap

Parachute is a desktop agent for Mac, Windows and Linux, in CollectivIQ's look, with CollectivIQ as the recommended AI. It was inspired by Skydive, Opensky, Freefall and BUADive. This page says what is done and what comes next. The [README](README.md) says where the app stands today.

## Done

- **Opensky's fixes keep arriving.** Parachute's code began from Opensky's, and `scripts/sync-upstream.sh` brings in each new Opensky snapshot.
- **Parachute's own name, app ID and Mac signing identity.** Earlier signed builds share the same macOS signing requirement. Permission retention across a running upgrade still needs verification.
- **CollectivIQ first** when choosing an AI, with the server already set.
- **Models already on the computer** are found in OpenCode's settings and offered before any download.
- **CollectivIQ's colors and typefaces**, and a parachute for the icon.
- **Mac installers** built and signed from one command.
- **Linux and Windows installers** built by this repository on demand.
- **Manual update checks.** Parachute can report a newer compatible release and open its GitHub page if you choose. It never installs an update.
- **[Remember an instruction](docs/commands.md#remember-an-instruction).** Review one line before adding it to the instructions that accompany future requests.
- **[Spoken answers](PRODUCT.md#voice).** Opt in to have an installed local voice read the final reply to a locally transcribed question. A desktop without a local voice stays text-only.
- **Control modes.** Drive acts under the current approval settings; Guide only points or explains. Dry run waits for Run for each group and refuses to act if it can’t verify the target.
- **Local Activity.** Opt in to a 30-day history of action categories and outcomes. It excludes typed text, screenshots and audio. Export CSV, JSON, Markdown or PDF, or clear the history from Settings.
- **[Direct Claude API keys](docs/anthropic.md).** Connect a workspace Developer API key to Anthropic without a gateway. Mocked protocol checks pass; a live-account check is still outstanding.

## Now

- **Try Linux and Windows by hand.** The `.deb` started on Ubuntu and opened a first-run window on Debian 13. The hosted Windows installer opened its setup window and uninstalled cleanly. A complete installed first-use session with an AI on a clean desktop still needs verification.

## Later

- Prefer an app's own shortcut over a click.
- The graphics card for the private AI on Windows.
- A privacy guard that blacks out chosen apps before a picture leaves the computer.
- A way for other agents to use Parachute, started only from Parachute's own window.

Anything that widens what Parachute can reach needs a clear way to say yes, a way to stop, and a test of what happens on “no”. A timer running out is never a yes.
