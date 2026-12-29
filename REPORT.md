# Parachute: first-use verification

**Scope:** connecting a model, practice feedback, appearance, the command guide and checking for updates. Speed is outside the rating. An installer artifact, a synthetic desktop test and a real task with a chosen AI are different pieces of evidence.

**Starting score: 6.5/10** at `13381fc`. Five areas each contribute two points: supported installations (1.5), successful tasks with a real AI (1), user control and privacy (1.5), first use and accessibility (1.25), and everyday features (1.25). The score is a product assessment, not the percentage of passing tests.

The baseline [desktop run](https://github.com/stefanoromang/parachute/actions/runs/52407934384) passed on Windows and Ubuntu, including the Ubuntu two-screen job. Four signing-fixture tests failed on macOS. The [installer run](https://github.com/stefanoromang/parachute/actions/runs/52407942850) produced Windows and Linux artifacts and installed the `.deb` on Ubuntu. The first-run walkthrough could report success after an unrelated reply; the interface was dark-only, and the list of commands gave no searchable previews.

## Verification on the feature branch

| Area | Outcome for the selected features |
|---|---|
| Integrity | Saved appearance survives a reload; System follows an OS change. Legacy update preferences no longer schedule any work. Installer and platform evidence is reported separately. |
| Design | Light and Dark passed the offline renderer checks at 390, 768 and 1,440px; a Settings sheet constrained to 320px remained usable. The six pictures below show the actual app HTML. |
| Effects | The keyboard focus ring is visible on the command field and Ready controls. The two spoken appearance recordings match the supplied MP3s; synthetic playback and mute checks passed. Listening quality was not assessed. |
| Details | CollectivIQ setup names the Developer API key, its fixed destination and the selected model. A discovered model’s reported picture support is distinguished from a passed test. |
| Functionality | Practice outcomes require personal confirmation. The guide’s search, preview, empty state, Clear and Back passed with an unsent draft. Explicit update checks, dismissal and link consent were exercised with a synthetic release. |
| Security | The guide needs no command or capture IPC or external request; appearance messages are limited to the app’s own documents. Checks neither download installers nor install on exit. This was a focused review of the change. |

An installed upgrade retaining macOS permissions, an end-to-end task with a real CollectivIQ account or local model, and hands-on assistive-technology use require their own verification. A simulated desktop or browser accessibility tree is not a substitute for those checks.

### Reproduced before and after

- In a 320px-wide renderer, Settings previously extended to 352px, and keyboard focus on the command field had no visible outline. The sheet now fits at 240, 320 and 390px and still uses its intended width on a larger display. Tab now gives the field a visible outline.
- With a synthetic environment credential, **Your AI** previously said the key was saved on the computer. It now reports the active environment variable, a locally saved key, or no configured key as appropriate. No credential value appears in the renderer.
- In the offline Settings renderer, searching “clipboard” and expanding **Take a screenshot** described the clipboard replacement. The only IPC call was the initial settings read. Clear search restored focus; neither the desktop nor the draft changed.
- On the CollectivIQ setup page, pressing Enter in the key box now moves focus to the selected, enabled model and announces “Connected. Choose a model, then continue.” No provider selection is committed until Continue. Simulated failures showed distinct recovery instructions for CollectivIQ and a local server.
- An unrelated practice response can now trigger a question, but cannot mark the lesson done. Only the current coach card accepts its own confirmation. That confirmation does not approve a desktop action.

### Visual evidence

The images below show bundled app pages with synthetic preferences in an offline Chromium renderer. The floating bar is intentionally narrower than the desktop viewport. They are not captures of anyone’s desktop, a native installer or a live AI session.

| Surface (desktop viewport) | Light | Dark |
|---|---|---|
| AI chooser (1,440px) | [Chooser, light](docs/screenshots/first-use/chooser-light.png) | [Chooser, dark](docs/screenshots/first-use/chooser-dark.png) |
| Main Settings (768px) | [Settings, light](docs/screenshots/first-use/settings-light.png) | [Settings, dark](docs/screenshots/first-use/settings-dark.png) |
| Command preview (390px) | [Guide, light](docs/screenshots/first-use/guide-light.png) | [Guide, dark](docs/screenshots/first-use/guide-dark.png) |

On Node 24.24.0, the local suite run excluding `test/mac-identity.test.js` to avoid the developer’s signing keychain reported **2,008 passed, 11 skipped, 0 failed**. The 232 targeted first-use and connection checks also passed separately. Formatting passed. The guide was exercised in both themes at 390, 768 and 1,440px, with no page errors or HTTP requests. Axe reported zero automatic violations on the chooser, main Settings, guide and Updates in both themes; it could not automatically resolve all gradient contrast, so those checks were also addressed by palette tests. This is not a blanket accessibility certification.

The independent accessibility retest found the Ready screen’s “Open at login” keyboard ring improved from **1.05:1** to **17.32:1 in Light / 15.12:1 in Dark**. “Start using Parachute” measured **14.25:1 / 13.64:1**. In four appearance cases the model picker placed focus on the checked model and updated the polite live region. Screen-reader speech was not tested.

### Product score after this pass: **7.5/10 (provisional)**

On the same scale: installations 1.5/2; tasks with a real AI 1/2; control and privacy 1.75/2; first use and accessibility 1.75/2; everyday features 1.5/2. The gain comes from observed changes in the first session, legible themes and clearer consent. A 10 still needs the real-AI and device/upgrade evidence named above, plus the longer-term features such as a point-only Guide mode and an activity history. Public source changes do not update an installed copy.
