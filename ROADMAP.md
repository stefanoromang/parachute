# Parachute roadmap

Parachute is a fork of Opensky for Mac and Windows, in CollectivIQ's look, with CollectivIQ as the recommended AI. This page says what is done and what comes next. The [README](README.md) says where the app stands today.

## Done

- **A fork that keeps getting Opensky's fixes.** `scripts/sync-upstream.sh` renames each Opensky snapshot and merges it.
- **Parachute's own name, app ID and Mac signing identity.** A second build keeps the Mac permissions of the first.
- **CollectivIQ first** when choosing an AI, with the server already set.
- **Models already on the computer** are found in OpenCode's settings and offered before any download.
- **CollectivIQ's colors and typefaces**, and a parachute for the icon.
- **Mac installers** built and signed from one command.

## Now

- **Finish removing Linux.** The Linux code is gone. Twelve tests that drove it still fail, and each is being rewritten for Mac and Windows or removed if it only ever concerned Linux. No test of a Mac or Windows safety rule is dropped to get there.
- **Windows.** Build it and try it. Nothing has been built for Windows yet.
- **Updates that only tell.** Parachute should say a newer version exists and never install one by itself.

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
