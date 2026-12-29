# Parachute: product verification

**Provisional product score: 8.50/10**, up from 7.50 after first-use improvements and 8.25 after the everyday-controls review. The latest quarter-point is for successful installation and verified first windows on Windows and Debian 13. Speed is excluded. Both selected models completed the isolated practice task. A permission-preserving Mac upgrade and complete multi-step journeys with an installed app are still unverified.

| Criterion (2 points each) | First use | Everyday controls | What earns the current score |
|---|---:|---:|---|
| Installation readiness | 1.50 | 1.75 | Windows and Debian installed and opened a verified first window; Ubuntu installed and started the same `.deb`. The Intel signing fixture preserved identity, but a real Mac permission-preserving upgrade is outstanding. |
| Real-AI task reliability | 1.00 | 1.50 | GPT-6.1 Terra and local Qwen4 each clicked once and read the correct random receipt. One independently checked task per model does not establish long-task reliability. |
| User control and privacy | 1.75 | 1.75 | Guide blocks input; Dry run rechecks the approved target and retains separate sensitive-action reviews. Stop retires a pending retry. Native focus return still needs wider coverage. |
| First use and accessibility | 1.75 | 1.75 | Keyboard, contrast, Help and reduced-motion checks passed on the tested pages. A coordinate-only approval can still lack a control name a screen reader could announce. |
| Everyday features | 1.50 | 1.75 | Activity, CSV/PDF, reviewed instructions and opt-in spoken replies are implemented. Real listening quality and packaged-device journeys are separate checks. |

**Local release candidate.** At `7965afc`, Node 24.24.0 reported **2,165 passed, 11 skipped, 0 failed**. The local run excluded `test/mac-identity.test.js` so it did not touch the developer’s signing keychain. All 20 simulated workflow outcome checks passed with zero wrong actions or false pauses. The design generator, Prettier, whitespace checks and dependency-tree check passed. `npm audit` reported zero known vulnerabilities; all 270 audited registry signatures verified. No new dependency was added. Native results are listed separately below.

The review of unnamed coordinate clicks covered all four locales in Light and Dark. The review shows the matched role when available, says when no control name can be verified, and names the button that cancels the action. A person who cannot identify the target nonvisually can decline and use a named control or perform the step manually. A role and coordinates alone still do not establish the target’s identity.

### Hosted evidence by revision

| Revision and check | What the run established |
|---|---|
| `5d55ffe` · [Windows installer](https://github.com/stefanoromang/parachute/actions/runs/52448509228/job/162248573498) | **Passed.** The unsigned x64 installer installed in a clean profile. The installed executable owned a visible setup window and loaded the packaged native module. Uninstall removed the directory and per-user registration. This was a hosted Windows runner, not Windows 11 Smart App Control. |
| `5d55ffe` · [Ubuntu and Debian installers](https://github.com/stefanoromang/parachute/actions/runs/52448509228/job/162248573142) | **Ubuntu passed** installation and the installed `--stop` startup check. The superseding workflow cancelled the Debian job during image assembly, before it could test the first window. |
| `88835b5` · [Linux everyday controls and Orca](https://github.com/stefanoromang/parachute/actions/runs/52451380717/job/162258074299) | **Partial; job failed.** On isolated X11, Drive reached the fixture driver; Dry run Cancel/Stop sent no input. Activity opt-in, refusal outcomes and opt-out passed. The Help-to-command-guide-and-Back stage timed out before the test checked Orca speech. |
| `88835b5` · [Intel Mac](https://github.com/stefanoromang/parachute/actions/runs/52451380777/job/162258073719) | **Partial; job failed.** 2,163 tests passed, 12 skipped, zero failed, including the disposable signing test. Native Electron printed the Activity PDF and passed CSV, Cancel and Clear. The system generated 20,221 non-silent audio samples to a file, and the renderer selected one of 180 local voices. The short-display navigation test passed. The desktop smoke reached its overall timeout later; this was not a listening or VoiceOver test. |
| `5808535` · [Intel Mac, updated desktop test](https://github.com/stefanoromang/parachute/actions/runs/52452971587/job/162263335082) | **Native desktop smoke passed through shutdown.** 2,168 unit tests passed, 12 skipped, zero failed. Browser checks, hidden-window desktop outcomes, scrolling, packaging and package inspection all passed. In the final, separate packaged Whisper check, a timeout fired before the first successful transcription was reported. Neither speech recognition nor the spoken multi-step task received a pass. |
| `8e414ae` · [Intel Mac follow-up](https://github.com/stefanoromang/parachute/actions/runs/52456321934/job/162274319878) | The unit, native desktop, browser and hidden-window task checks passed again. This time the offscreen scrolling test timed out after repeated graphics initialization and bitmap errors. The job **did not reach** the instrumented Whisper check, so it supplied no new result for speech recognition. |
| `ed9184b` · [Intel Mac desktop and packaged speech](https://github.com/stefanoromang/parachute/actions/runs/52457781686/job/162279121599) | **Job passed.** 2,173 unit tests passed, 12 skipped, zero failed. Native Electron controls, browser actions, scrolling, packaging and inspection passed. The packaged Whisper server passed health and warm-up, transcribed the pinned recording correctly, and passed restart and spoken-command checks. The daily-report fixture passed spoken input and replay, decline, Stop and replacement. This used recorded audio and a hidden test window; it did not use a hardware microphone, a real user desktop or VoiceOver. |
| `fae412c` · [Linux Help diagnostic](https://github.com/stefanoromang/parachute/actions/runs/52451823068/job/162259554007) | The correct local link was activated and the Help window closed. The bar regained focus on its prompt with Settings closed, before the fixture sent Escape. This narrows the failure to returning to the searchable command guide. No Orca speech result. |
| `3f74c2f` · [Linux focus trace](https://github.com/stefanoromang/parachute/actions/runs/52452755840) | The bar **did** open command search on its first focus event. Closing the native Help window produced another blur and focus; Settings dismissed search on the intermediate blur. The first correction (`c1eda28`) handled late focus but did not resolve this sequence. |
| `85cdf7e` · [Linux Help, Guide and Orca](https://github.com/stefanoromang/parachute/actions/runs/52453169746) | **Help passed on X11:** the link opened focused search, Back returned to Settings, and Escape closed native Help. Guide displayed and announced the refusal in its DOM live region and sent no input. Orca connected to the accessibility bus and speech backend, but the check did not recognize a fresh spoken refusal. The job is not a screen-reader pass. |
| `56487c6` · [Linux X11 and Orca](https://github.com/stefanoromang/parachute/actions/runs/52454616382/job/162268679802) | **Passed.** The fixture enabled its private accessibility bridge and independently found the focused mode selector in Electron’s accessibility tree. Orca produced fresh speech output for that selector and then for the localized Guide refusal after submission. Drive reached the fixture driver; Dry run Cancel/Stop and Guide sent no input. Activity and both native Help return paths passed. Audio used a null sink; this proves the screen reader issued those utterances, not their listening quality or a full screen-reader audit. |
| `88835b5` · [Desktop matrix](https://github.com/stefanoromang/parachute/actions/runs/52451380722) | Windows failed a test fixture that expected Unix separators for the completion marker. The regression now exercises Windows and POSIX paths. Ubuntu's native review test lost a renderer frame before the pending call returned. ARM Mac completed no steps; GitHub recorded no assigned runner. |
| `88835b5` · [Windows and Linux installers](https://github.com/stefanoromang/parachute/actions/runs/52451405960) | Ubuntu installed and started the `.deb`. Debian 13 installed the same package and its dependency/linkage check passed inside the test image. The offline first-window check had no positive result before the workflow was superseded. The Windows job stopped at the Unix-only path expectation before packaging. |
| `d62532a` · [desktop matrix](https://github.com/stefanoromang/parachute/actions/runs/52454144965) and [installers](https://github.com/stefanoromang/parachute/actions/runs/52454144968) | Both Windows and Ubuntu passed `npm run check`: 2,160 tests passed, 21 skipped, zero failed on each. The corrected Windows path test passed on Windows. Ubuntu installed and started the `.deb`. The newer workflow superseded this run during Debian window testing and Windows packaging. |
| `92a819c` · [Windows and Linux installers](https://github.com/stefanoromang/parachute/actions/runs/52455247269) | **Both jobs passed.** Windows installed the unsigned x64 Setup, verified that the installed executable owned the visible setup window and loaded its packaged native module, then verified uninstall. Ubuntu installed and started the `.deb`. Debian 13 installed the **same package** and verified a visible first-run window owned by `/opt/Parachute/parachute`, running offline as a nonroot user. Both jobs produced checksums and uploaded their installer artifacts. |
| `d595138` · [desktop matrix](https://github.com/stefanoromang/parachute/actions/runs/52456814909) | The Windows and Ubuntu unit suites passed. Ubuntu started its private window manager, then the desktop test timed out checking the practice controls at 320px. Windows passed native control, browser and workflow checks before its recovery test timed out waiting for a “Working” status. ARM Mac ran no test steps. Locally, 2,162 tests passed, 11 skipped. |
| `7965afc` · [Windows desktop](https://github.com/stefanoromang/parachute/actions/runs/52459364609/job/162284272000) | **Job passed.** 2,165 unit tests passed, 21 skipped, zero failed. The real bar accepted synthetic audio through its own frame; deliberate retry, takeover and cancellation passed. Native desktop controls, browser actions, scrolling, packaging, both packaged speech-server builds and the recorded multi-step task passed. |
| `7965afc` · [Ubuntu desktop](https://github.com/stefanoromang/parachute/actions/runs/52459364609/job/162284272431) and [Apple silicon](https://github.com/stefanoromang/parachute/actions/runs/52459364609/job/162284272410) | Ubuntu's unit suite passed. Its native smoke timed out while tabbing from the bar to the practice heading, *before* the narrow-panel sizing check. On Apple silicon, GitHub reported runner capacity constraints and no runner acquired the job; zero steps ran. |
| `805c0a6` · [keyboard follow-up](https://github.com/stefanoromang/parachute/actions/runs/52462537203) | Both Windows and Ubuntu reached the practice heading, navigated to Skip and back to the command field by keyboard. Both then timed out waiting for a confirmation question. Offline Chromium reproduced the test defect: raw Enter down/up produced zero form submissions; the complete Enter sequence submitted the sample command exactly once. Apple silicon ran no steps. |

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

At the end of the first-use pass, the model task, installed Mac upgrade and hands-on assistive-technology checks were open. The later [real-model checks](#real-models-isolated-practice-task) completed the first of these on an isolated page.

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

### Everyday renderer: modes and help

**Paused keyboard focus and spoken-answer consent.** In offline headless Chromium, the paused command field kept focus but initially painted no visible focus pixels on the status text. After the CSS fix its 2px ring was visible in Light, Dark and forced colors without overlapping the mode label or Carry on. Tab reached Carry on and Stop; Shift+Tab returned to the prompt, where inserting `안` kept the first character without submitting or resuming. In the same renderer a Sound-on profile with no Spoken answers preference showed the switch off. A scripted click did not enable it; Space toggled it on and off without losing focus or changing Sound. Fake speech/media tests exercised normal completion, cancellation, and text-only fallback. No physical device, audio output or native app window was used for these checks.

Offline, sandboxed Chromium loaded the actual packaged HTML with synthetic preferences. In English, Korean, Simplified Chinese and Traditional Chinese, in both themes, the native selector accepted keyboard input and retained the previous mode on refusal. The 240 × 42 idle bar and 320 × 42 typing bar kept the draft, focus ring, mode label and Stop in bounds. The help window’s section links, license disclosure and return to the searchable guide were exercised. No HTTP requests or page errors were observed.

| Surface | Light | Dark |
|---|---|---|
| Main Settings, including Pause motion | [Light](docs/screenshots/everyday/settings-final-light.png) | [Dark](docs/screenshots/everyday/settings-final-dark.png) |
| Mode during work | [Light](docs/screenshots/everyday/working-bar-light.png) | [Dark](docs/screenshots/everyday/working-bar-dark.png) |
| How to use | [Light](docs/screenshots/everyday/how-to-use-light.png) | [Dark](docs/screenshots/everyday/how-to-use-dark.png) |
| Appearance, Pause motion and Activity in Help | [Light](docs/screenshots/everyday/help-preferences-light.png) | [Dark](docs/screenshots/everyday/help-preferences-dark.png) |
| Three-step story | [Light](docs/screenshots/everyday/help-story-light.png) | [Dark](docs/screenshots/everyday/help-story-dark.png) |
| Project credit and notice | [Light](docs/screenshots/everyday/help-notice-light.png) | [Dark](docs/screenshots/everyday/help-notice-dark.png) |

**The story behind it, from Help:**

> “Which button gets me back to the numbers?” With a monthly budget open, we can spot a total that looks wrong before we can find the row behind it. We scroll past groceries, hunt for the search box, then lose the total while checking the numbers. Each time the question changes, we have to find our place again.
>
> “What if we could just ask where?” On the AI Solutions team, we wanted to ask about the sheet without writing out which row, column and menu to open. Sometimes pointing to the search box is enough. If you want the AI to make an edit, you should be able to read its next steps before your hands leave the keyboard.
>
> “We put that choice in the bar.” We built Parachute so you can ask CollectivIQ or a local model about the screen. Guide can mark the button and leave the click to you. Dry run shows a group of steps and waits for Run; Drive can click and type, with Stop still in the bar.

Axe 4.14.1 reported no automatic WCAG A/AA violations on English Settings and Help in either theme. Axe could not determine every contrast pair on the gradient bar; the mode label and description measured at least **7.02:1 in Light and 8.78:1 in Dark** across both gradient stops over black or white. The help-to-guide handoff used fake window events and IPC; native window management, desktop actions and screen-reader speech were not tested in this pass. The trademark notice remains subject to review by counsel.

### Activity: retry and PDF export

- **Retry:** Offline Chromium reproduced focus falling to `BODY` and an empty status after both successful and failed reads. In the fixed renderer, keyboard focus stays on **Try again** after failure and moves to **Export CSV** or the history switch after recovery, depending on whether anything was saved. The live region reported the outcome; tabbing away during a read and passive expiry refreshes preserved the user’s focus. Both themes showed a visible keyboard outline. Screen-reader speech was not tested.
- **PDF:** `python3 scripts/check-activity-print.py` printed the shipped report HTML offline with Chromium 148.0.7778.96, passed the bytes through the real export guard, and opened the saved PDF with PyMuPDF. No repair was needed. All five fields of **200 rows across seven pages** matched the CSV in order. The smoke uses existing Python Playwright/Chromium and PyMuPDF only; they are not app dependencies. Unit regressions checked that rejected or incomplete print output leaves an existing file byte-for-byte unchanged. The native Electron dialog and printer were not exercised on this Mac.

### Real models, isolated practice task

`scripts/provider-task.js` used Parachute’s production `CustomGateway` connection, desktop tool schema, native tool-call parser and follow-up image path. Each model was asked to select **Apricot** on a newly generated page and read the five-digit receipt shown afterward. Button order and receipt were randomized. The fixture dispatched only one validated click inside its offline, headless page. It checked the selected button, click count and receipt directly from the document, separately from the model’s answer.

| Provider | Model | Model requests | Selected Apricot exactly once | Read the new receipt |
|---|---|---:|---|---|
| CollectivIQ gateway | GPT-6.1 Terra (`gpt-6.1-terra`) | 2 (both HTTP 200) | Pass | Pass |
| Loopback server | Configured local Qwen4 35B | 2 (both HTTP 200) | Pass | Pass |

Each request capped output at 256 tokens. Only generated sample content was sent; no user desktop, native input driver, microphone or personal document was involved. This proves a live model→action→changed screen→answer loop, not a fresh-install, real-desktop journey or long-task success rate.

### Activity, speech and user control

- Activity is opt-in and device-only. Its five fields are timestamp, category, action, outcome and whether a review appeared. A failed disk write does not retry a desktop action. The Light, Dark, PDF and CSV confirmations all match the four supplied recording files byte for byte. Sound, focus and media checks gate playback; this file comparison is not a listening test.
- A saved instruction follows the chosen AI when providers change. The confirmation says so before displaying the line; clearing Activity leaves saved instructions alone. An upgraded profile that already enabled interface sounds does not thereby enable reading potentially private replies aloud.
- Guide rejects a mixed batch before the first modifying step. Dry run shows the full literal input and distinguishes opposite workflow conditions such as **Checked** and **Unchecked**. A second action cannot use the first approval after the target changes. A typed takeover now leaves Stop on screen; delayed Carry and Retry could replay the stopped request before the fix, and neither replays it or opens the microphone in the regression test.
- On the [Intel Mac check](https://github.com/stefanoromang/parachute/actions/runs/52448509338/job/162248573803), native signing tests passed. Replacing v1 with a different v2 payload at the same path preserved the designated signing requirement and synthetic preferences. Both builds used the same **disposable identity**. This does not verify that a real user's TCC permissions survive an upgrade. The first native smoke stopped at a layout assertion that still assumed **More** was the last row, although **How to use** now follows it. A real 320→260px-height renderer retest showed **More** stayed focused and fully visible; the smoke now measures the opener and tests the last row’s reachability independently.
