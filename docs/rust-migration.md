# Rust in Parachute: implementation and parity

Parachute uses Rust in two places: a bundled WebAssembly (Wasm) module for decisions inside the existing desktop, and a standalone native terminal program for practice and Activity summaries. Electron still owns the graphical app, approvals, Stop, capture and desktop input. Installing the desktop does not require installing Rust.

**Source versions:** the `first-use-experience` migration starts from Parachute `846811b889d4c8c12594e07d26b033ed2f8a73cf`. The complete [BUADive workspace][workspace] is an optional [source submodule](../.gitmodules) at `third_party/BUADive`, pinned to `0a22885a0c888431c1d8df4a6773a0abadc1bd56`. The [Parachute workspace](../Cargo.toml) builds `parachute-core` and `parachute-app`, not the reference application or its seven crates. This record describes the working checkout, not a release.

## What runs, and what does not

| BUADive reference | Integrated in Parachute | Difference that matters |
| --- | --- | --- |
| [`buadive-app`][app]: Rune companion, notch, tray, setup, CLI and updater. | Electron [bar](../app/bar.js), [setup](../app/setup-window.js), tray, settings and Help. The [native terminal program](../native/parachute-app/src/main.rs) runs offline Guide/Dry run/Drive practice on sample data. | Practice sends no input and changes no saved setting. Native commands are not a Rust GUI, a replacement installer or an automatic updater. [Update checks](../app/updates.js) remain manual. |
| [`buadive-voice`][voice]: `cpal` capture, Silero voice detection, transcribe.cpp, speech packs, partial steering and speaker filtering. | [Speech](../app/speech.js) uses Rust for [PCM power](../native/parachute-core/src/audio.rs): squared amplitudes of signed 16-bit little-endian samples, optionally peak-limited. The host averages them to detect audible speech. [Whisper](../app/whisper.js) still transcribes; local spoken replies remain opt-in. | The meter does not open a microphone, recognize words or approve anything. This is not a port of the native audio stack, speaker recognition or predictive steering. |
| [`buadive-agent`][agent]: local routes, batch plans, revision checks, nested interruptions and postconditions. | [Control mode](../app/control-mode.js) calls Rust for each Guide action kind; one disallowed step blocks the group. [Task switching](../app/task-agenda.js) uses a [Rust stack](../native/parachute-core/src/agenda.rs) of up to eight opaque IDs. | A classification is not a grant. Dry run still requires **Run** for the group and any separate sensitive-action **Allow**. No speculative dispatch or automatic replay. |
| [`buadive-uia`][uia]: native control trees, tab discovery, diffs and watchers. The agent adds waits for appearance, disappearance and value changes. | [Workflows](../app/workflows.js) use Rust to match a reported boolean and its role (e.g. checked checkbox, selected tab) and to detect a previously seen control disappearing. [Temporary references](../app/controls/map.js) and [numbered controls](../app/controls/numbers.js) still use existing drivers. | The host must establish identity and completeness. Unknown state is not false. No continuous background watcher, broader label sharing or editable-value read. See the platform limits below. |
| [`buadive-cursor`][cursor]: capture, tile/edge changes, numbered marks, Lens selection, gestures and clipboard. | After a stale input is refused, [the guard](../app/controls/guard.js) combines a full-resolution check with [Rust settling](../native/parachute-core/src/vision.rs) on two 96 × 54 thumbnails of the same patch (8 × 6 tiles). Existing [pointing](../app/pointing.js), [close-ups](../app/controls/detail.js), recordings and [scroll checks](../app/controls/outcome.js) remain. | A quiet patch tells the host **when to look again**, not whether to click or whether a scroll succeeded. No new capture, lens gesture, canvas drawing or game driver. |
| [`buadive-providers`][providers]: warm subscription CLIs, HTTP clients, Codebuff SDK, context compaction and optional local reflex/vision models. | CollectivIQ, [Codex](../app/codex.js), [on-device inference](../app/on-device.js) and existing API/live clients remain. The new [direct Anthropic adapter](../app/anthropic.js) uses the official Messages API; setup checks model metadata. | [A workspace Developer API key](anthropic.md) is not a Claude subscription. Text and selected images can reach Anthropic, not microphone audio. No silent fallback or external tool runner. [Protocol tests](../test/anthropic.test.js) use mock responses; no live Anthropic test. Extra provider sessions and [model targets][roadmap] remain outside parity. |
| [`buadive-core`][core]: multilingual routing, steering events, memory, app notes and detailed [timelines][traces]. | [41 distinct exact phrases](../native/parachute-core/src/phrases.rs) supplement the existing [phrasebook](../app/languages.js): French (12), Romanian (10), Russian (11) and Arabic (8). They map only to scroll up/down or open Calculator/browser, in Automatic or the matching language. | No fuzzy execution or use of aliases as approvals. [Activity](../app/activity.js) stays opt-in: 200 entries, 30 days, no task contents. The CSV summary below is not a raw/full timeline. “Sent” does not establish an effect. |
| **External callers and tests:** the reference has an MCP server, client registration, Arena replay and native test windows. | Parachute retains the [user-invoked CLI](cli.md) with its own terminal approval, [isolated browser](browser.md), [learned/saved workflows](commands.md) and [effect-counting fixture](../scripts/desktop-bench-fixture.js). | Do not enable shell-capable runners, remote desktop/tool endpoints, external registration or agent-driven host-file access. The reference checkout confers no capabilities. |

## Where the desktop enforces consent

BUADive’s [GUI entry][gui] wires voice, providers, observation and execution into one harness. Parachute loads [its own bundled module](../app/rust-core.js) in the host, rejects all Wasm imports and exposes neither its memory nor a transport to the renderer or model.

- **Typed:** the bar sends `command` through [preload](../app/preload.js). [main.js](../app/main.js) checks the sender and routes browser, workflow and settings commands separately. `run` handles shortcuts, numbers and pointing before `connect().ask` is needed. Locally transcribed final commands enter through the callbacks in `connect`; audio during a review goes to the local [approval listener](../app/controls/answer.js), not to a planner.
- **Proposed desktop action:** `modelSteps` checks the model contract. Where supported, `bindScreen` binds it to a one-use observation. In `main.js`, `act` → `runBatch` → `dispatchBatch` → `withMode` → `execute` is the normal desktop path. `execute` retains the native checks, separate [approval window](../app/controls/review.js) and outcome check. Workflow replay resolves names inside that path. A Dry run **Run** is not the sensitive action’s **Allow**.
- **Stop:** the user’s `stop` clears parked tasks and calls `endSession`. Its `cancel` advances the request epoch and aborts the old guard; the host clears pending targets, ends sharing and closes the live connection. A late result is discarded; an input already sent cannot be undone. See [RUN, MODE, ASK and STOP rules](../PRODUCT.md).

## What qualifies as “gone”

`wait gone Uploading` requires a unique, exact, case-sensitive sighting of **Uploading**, then a complete fresh scan of the **same foreground window** with no matching control. An empty first scan proves nothing. The host checks the native identity, pins window geometry, enforces a four-second deadline and rechecks before the dependent input, including after review. Two matching names, an identity change or a partial scan cannot release that input.

Only supported [macOS](../app/controls/mac.js) and [X11](../app/controls/linux.js) windows qualify; X11 requires 100% scale. Keep the entire window on the shared display, without moving or resizing it. The accessibility tree must be fully accounted for: unreadable, covered, filtered or unsupported controls can make even a foreground window ineligible. **Windows, Wayland and One window only do not support this wait.** This limit does not remove ordinary positive waits or other desktop controls. [Workflow cases](../test/workflows.test.js)

On macOS the window and each visited control must explicitly report that they are not busy. The request can retain up to 256 native control identities, so a renamed control returning after an empty scan is still recognized. Missing busy status or exhausting that budget prevents the wait from completing.

A disappearance scan reads no `AXValue`. If the next step needs a checkbox, switch, tab, radio button or menu state, the ordinary state-aware lookup must confirm that same control in the same window and frame. The host still checks disappearance again; a guessed boolean does not count. After a dependent click, Parachute reads the actual outcome and does not repeat an ignored click.

The wait also needs evidence that the user has not taken over since it began. It can use input counts or, on X11, the system’s idle time. Idle time alone cannot separate a physical **Allow** from other keyboard or mouse input during a review. If either occurs after the wait starts, the dependent action stops. A Dry run **Run** happens before the wait starts.

## Pause a task without replaying its actions

Type one complete command in the focused bar, with no arguments: `pause task` parks the current eligible request; `list paused tasks` shows newest first; `resume task` removes and re-asks the newest one; `discard paused task` forgets only the newest one. A ninth task does not replace an older entry. The commands are case-insensitive; `resume task 2` is not a selection.

Only typed English goals of at most 96 characters from a [fixed grammar](../app/task-agenda.js) are eligible, before they send input. One form is a listed verb, determiner, optional qualifier and screen noun (`summarize this page`, `compare both selected columns`); the other asks what is on or in a named kind of view (`what is on this screen?`). There is no free-text slot for names, paths or instructions. Speech, numbered choices, workflows and approvals cannot be parked.

Only the eligible wording stays in main-process memory; Rust holds IDs. Unlike the reference [agenda][agenda], nothing resumes when an interruption finishes. The screen or recipient may have changed: return to the intended window and explicitly resume for a fresh request under the current checks. Stop clears the stack; it cannot undo earlier input. [Commands and restrictions](commands.md#pause-a-task-and-come-back)

## Native practice and Activity exports

The `parachute` binary in [`native/parachute-app`](../native/parachute-app/Cargo.toml) defaults to **practice**: synthetic state checks, a Remember proposal and Stop before a late result. It can also summarize an actual UTF-8 CSV exported from **Settings → Activity**: `activity-summary --csv` reads standard input (at most 64 KiB and 200 data rows) and prints outcome counts. It takes no filename, opens no profile, edits no history and replays no action. This differs from counting sample outcomes supplied as arguments. See the [export format](../app/activity-files.js), [reader](../native/parachute-app/src/activity.rs) and [build instructions](../CONTRIBUTING.md#build-and-check-the-rust-workspace).

The native entry also has a [package-local launcher](../native/parachute-app/src/desktop.rs). `desktop` or `desktop --settings` requests the existing Electron executable beside a valid package, not a Rust window. A successful spawn does not prove the window appeared. Practice and CSV summaries do not launch it.

Find the companion relative to the installed app, not on the system `PATH`:

| Package | Companion |
| --- | --- |
| Mac | `Parachute.app/Contents/Resources/rust/parachute` |
| Windows | `resources\rust\parachute.exe` inside the Parachute installation |
| Debian or Ubuntu `.deb` | `/opt/Parachute/resources/rust/parachute` |

The same five Activity fields can be saved from Settings as CSV, JSON, Markdown or PDF. JSON entries use UTC timestamps; Markdown shows a readable table. Neither format carries prompts, typed text, recordings or screen contents. The terminal summary accepts the CSV format only.

## Offline comparison: first permitted wake, not speed

On seven fixed sequences of synthetic observations, the **Parachute workflow matched the specified first wake on 7/7; the pinned BUADive predicate matched on 2/7**. A wake means the first sample at which the wait may finish, or **no wake**. Both matched ordinary disappearance and the case where the control stayed present. The other five cases began absent before a later sighting, never saw the control, switched windows, supplied an incomplete scan, or encountered duplicate names.

The [harness](../scripts/compare-buadive.js) compares the Parachute workflow, Guard and bundled Wasm against the extracted `wait_gone` predicate and its matchers with stand-in UI types, **not** the BUADive executor. The [adapter](../scripts/compare-buadive.rs) supplies text observations; that predicate does not have Parachute’s explicit scan-completeness field. Two additional Parachute-only cases check reappearance before the next step and Stop during a pending read; neither counts toward the seven. The fixture counts simulated Tab inputs separately. This is a task-specific result, not an end-to-end comparison, latency measurement, general reliability score or product grade.

**Reproduce offline:** from the repository root run [`node scripts/compare-buadive.js`](../scripts/compare-buadive.js) with Node 24, Git, rustup with rustc 1.99.1 already installed, and the initialized pinned submodule. It validates the upstream revision and source bytes, compiles only the extracted predicate and its fixture, and reports per-case results and source hashes. It does not start either desktop or call a provider.

### Local shortcut recognition

[`node scripts/compare-shortcuts.js`](../scripts/compare-shortcuts.js) tests the actual old and current Parachute command parsers and the pinned BUADive phrase parser and local router. The 24 texts cover French, Romanian, Russian and Arabic. Each language contributes three commands, a negation, a compound request and a question. The scoring rule accepts one exact action only. No action is dispatched.

| Parser or router | Correct action / 12 | Correct refusal / 12 |
| --- | ---: | ---: |
| Parachute before this upgrade (`846811b`) | 4 | 12 |
| Parachute with the Rust aliases | 8 | 12 |
| BUADive local router | 11 | 8 |
| BUADive public phrase parser alone | 11 | 12 |

Parachute retained all four tested original commands and gained four aliases. BUADive understood “new tab” in all four languages; neither version of Parachute did. BUADive’s router proposed the first action of four compound requests and marked the rest as a trailing clause; its phrase parser declined those requests. Those four routing decisions count as errors under the single-action rule, not as four observed unwanted desktop actions. These are results on a fixed text set, not speech-recognition accuracy or a product ranking.

## Attribution

The 41 phrase aliases and [visual settling calculation][pixels] credit BUADive in their Rust sources. [app/rust/BUADive-LICENSE.txt](../app/rust/BUADive-LICENSE.txt) matches its pinned [MIT license][mit], `Copyright (c) 2026 Ali Sharjeel`. The [package check](../scripts/verify-package.js) checks the notice and the module’s import table. Retain the full notice, permission and disclaimer with adapted source and distributed binaries. Preserve the existing [code provenance](../README.md#license) and [LICENSE](../LICENSE), including `Copyright (c) 2026 Saad Kamal and Opensky contributors` and `Copyright (c) 2026 Stefano Roman and Parachute contributors`.

The workspace license alone does not clear dependencies, model weights, training data, runtime binaries, artwork or names. For example, the [bundled Inter font][font] has its own SIL Open Font License. Check each selected artifact and its notices before redistribution; [trademark terms](../TRADEMARKS.md) and any redistribution decision need counsel review.

[workspace]: https://github.com/AliSharjeell/BUADive/blob/0a22885a0c888431c1d8df4a6773a0abadc1bd56/Cargo.toml
[app]: https://github.com/AliSharjeell/BUADive/tree/0a22885a0c888431c1d8df4a6773a0abadc1bd56/crates/buadive-app
[voice]: https://github.com/AliSharjeell/BUADive/tree/0a22885a0c888431c1d8df4a6773a0abadc1bd56/crates/buadive-voice
[agent]: https://github.com/AliSharjeell/BUADive/tree/0a22885a0c888431c1d8df4a6773a0abadc1bd56/crates/buadive-agent
[uia]: https://github.com/AliSharjeell/BUADive/tree/0a22885a0c888431c1d8df4a6773a0abadc1bd56/crates/buadive-uia
[cursor]: https://github.com/AliSharjeell/BUADive/tree/0a22885a0c888431c1d8df4a6773a0abadc1bd56/crates/buadive-cursor
[providers]: https://github.com/AliSharjeell/BUADive/tree/0a22885a0c888431c1d8df4a6773a0abadc1bd56/crates/buadive-providers
[core]: https://github.com/AliSharjeell/BUADive/tree/0a22885a0c888431c1d8df4a6773a0abadc1bd56/crates/buadive-core
[gui]: https://github.com/AliSharjeell/BUADive/blob/0a22885a0c888431c1d8df4a6773a0abadc1bd56/crates/buadive-app/src/main.rs#L420-L460
[agenda]: https://github.com/AliSharjeell/BUADive/blob/0a22885a0c888431c1d8df4a6773a0abadc1bd56/crates/buadive-agent/src/agenda.rs
[pixels]: https://github.com/AliSharjeell/BUADive/blob/0a22885a0c888431c1d8df4a6773a0abadc1bd56/crates/buadive-cursor/src/cv_watch.rs#L203-L312
[roadmap]: https://github.com/AliSharjeell/BUADive/blob/0a22885a0c888431c1d8df4a6773a0abadc1bd56/DIVE5.md
[traces]: https://github.com/AliSharjeell/BUADive/blob/0a22885a0c888431c1d8df4a6773a0abadc1bd56/crates/buadive-core/src/trace.rs#L339-L373
[mit]: https://github.com/AliSharjeell/BUADive/blob/0a22885a0c888431c1d8df4a6773a0abadc1bd56/LICENSE
[font]: https://github.com/AliSharjeell/BUADive/blob/0a22885a0c888431c1d8df4a6773a0abadc1bd56/assets/fonts/Inter-LICENSE.txt
