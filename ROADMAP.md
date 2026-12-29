# Parachute roadmap

Parachute is a desktop agent for Mac, Windows and Linux, in CollectivIQ's look, with CollectivIQ as the recommended AI. It was inspired by Skydive, Opensky and Freefall. This page says what is done and what comes next. The [README](README.md) says where the app stands today.

## Done

- **Opensky's fixes keep arriving.** Parachute's code began from Opensky's, and `scripts/sync-upstream.sh` brings in each new Opensky snapshot.
- **Parachute's own name, app ID and Mac signing identity.** Earlier signed builds share the same macOS signing requirement. Permission retention across a running upgrade still needs verification.
- **CollectivIQ first** when choosing an AI, with the server already set.
- **Models already on the computer** are found in OpenCode's settings and offered before any download.
- **CollectivIQ's colors and typefaces**, and a parachute for the icon.
- **Mac installers** built and signed from one command.
- **Linux and Windows installers** built by this repository on demand.
- **Manual update checks.** Parachute can report a newer compatible release and open its GitHub page if you choose. It never installs an update.

## Now

- **Try Linux and Windows by hand.** GitHub installed the `.deb` on Ubuntu and built the Windows installer and ZIP. A first-use session on Debian or a clean Windows PC hasn’t been verified.

## Next

- **Spoken answers**, read aloud on the computer.
- **Three modes.** Drive does the work. Guide only points and draws. Dry run shows each group of steps and waits for Run.
- **An activity log** of what Parachute did, kept on the computer, without what was typed.
- **“Remember …”** to add a line to the standing instructions, after a confirmation.

## Later

- Prefer an app's own shortcut over a click.
- A key for Claude without a gateway.
- The graphics card for the private AI on Windows.
- A privacy guard that blacks out chosen apps before a picture leaves the computer.
- A way for other agents to use Parachute, started only from Parachute's own window.

Anything that widens what Parachute can reach needs a clear way to say yes, a way to stop, and a test of what happens on “no”. A timer running out is never a yes.
