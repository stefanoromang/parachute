# Every step

What people do, what Parachute does and what happens when it goes wrong. Names like `mic` match the pictures in [SCREENS.md](SCREENS.md), and open directly in the prototype: `prototype.html#mic`.

Every screen must appear here. `npm run check` looks for it.

## Setup

```mermaid
flowchart LR
  welcome --> mic --> voice-try --> voice-heard --> ai --> access --> shortcut --> practice --> ready
  mic -. "Don’t Allow" .-> off-mic -. fixed .-> voice-try
  mic -. "Continue without voice" .-> ai
  ai -. "sign-in closed" .-> off-signin -.-> ai
  access -. "Not now" .-> off-access -.-> shortcut
  ready -. "something off" .-> off-ready
```

Windows has no `access` step. Linux has one system dialog there. Each step can be revisited with the back button, and closing the window keeps what’s done. Opening Parachute again returns to the same step.

### 1. Welcome

| Person | Parachute | Screen |
| --- | --- | --- |
| Opens Parachute for the first time | Plays three requests in the bar, so the idea lands without reading | `welcome`, `win-welcome` |
| Presses **Set up Parachute** | Goes to the microphone | |

Nothing is asked for, installed or sent on this screen.

### 2. Voice

| Person | Parachute | Screen |
| --- | --- | --- |
| Sees the microphone | The large microphone and the main button do the same thing | `mic`, `win-mic` |
| Presses it | macOS asks. Windows doesn’t, so listening starts at once | `mic-prompt` |
| Chooses **Allow** | Starts listening and asks for “Scroll down” | `voice-try` |
| Says it | Scrolls the list, says the speech never left the computer, shows **Continue** | `voice-heard` |

| If | Then | Screen |
| --- | --- | --- |
| They press **Don’t Allow** | macOS won’t ask twice. Parachute says so and opens the exact page | `off-mic`, `off-mic-settings` |
| They turn it on there | Parachute notices within a second and continues by itself | `voice-try` |
| Windows blocks the microphone | The same page says so, before or after they press the button. **Open Microphone Settings** opens the switch, and turning it on continues by itself | `off-mic` |
| They choose **Continue without voice** or **Type instead** | Setup carries on, and every later step says “type” instead of “say” | `ai` |
| They’re on Linux | Parachute checks for local Whisper. When it’s ready, they can turn on the microphone. Otherwise they can open the guide or type. Coming back from the guide checks again | `linux-voice`, `mic` |
| Nothing is heard for 8 seconds | The sentence under the heading suggests checking the right microphone is selected. **Skip** stays | `voice-try` |

### 3. Choose your AI

CollectivIQ is recommended. Its gateway address is fixed. In CollectivIQ, choose **Settings → Developer Access → Create API key → Developer API** (not Standard). Paste the key in Parachute and press **Connect**. The model list is announced and its selected usable model receives focus. A custom server that needs a typed model name focuses that field instead. Back lets people choose another AI.

| Person | Parachute | Screen |
| --- | --- | --- |
| Arrives | One large choice and three smaller ones | `ai`, `win-ai` |

**ChatGPT**

| Person | Parachute | Screen |
| --- | --- | --- |
| Chooses it | Installs OpenAI’s connector, then opens the browser | `chatgpt` |
| Approves in the browser | Comes back to the front, picks the best model on their plan and waits | `chatgpt-done` |
| Presses **Use ChatGPT** | Connects the chosen model and continues setup or returns to Settings | `chatgpt-done` |
| Closes the browser tab or presses Cancel | Says nothing changed. **Try again** or **Choose another way** | `off-signin` |

**On this computer**

| Person | Parachute | Screen |
| --- | --- | --- |
| Chooses it | Checks memory and storage before offering anything | `local` |
| Sees models from OpenCode | Each row names its local server and whether the settings list picture support. **Use this model** tests just that choice with a sample picture. Changing the choice discards the earlier test result. | `local` |
| Presses **Download** | Shows real progress, **Cancel** and **Continue while it downloads**. Cancel also works during verification | `local-getting` |
| Presses **Cancel** | Keeps the downloaded bytes for **Resume**. Only finished, verified files reduce the space required | `local-stopped` |
| Loses the connection | Keeps what’s there. **Resume** | `local-stopped` |
| Has too little storage | Says how much to free. **Check again** | `local-space` |

**API key**

| Person | Parachute | Screen |
| --- | --- | --- |
| Chooses it | Names the services it works with, and says where the key is kept | `key` |
| Pastes a Google key | Recognizes it, selects Gemini 4 Live and says the voice goes to Google | `key-google` |
| Pastes another key | Recognizes it and selects the default for that service | `key-openrouter` |
| Pastes a key that could be from two services | Asks which one. One click | `key-which` |
| Pastes something else | Lists the services again | `key-unknown` |
| Presses **Continue** | Encrypts the key, makes one small request to prove it works, then continues | `access` |

If the computer can’t encrypt, Parachute doesn’t save the key. It says it will ask again next time.

**Your own server**

| Person | Parachute | Screen |
| --- | --- | --- |
| Chooses it | Asks for an address, and a key if there is one | `server` |
| Presses **Connect** | Lists the models. For a server on this computer or the local network, waits for **Continue** to test just the chosen model. For a public server, checks up to four models first. If the chosen model is still untested, **Continue** checks just that one before saving. Grays out models that fail the picture test. | `server-done` |
| Has a model that isn’t listed, a server that rejects listing or no listed model that can see | Offers a field for its name and tests that one. A rejected key or an unreachable server still shows the error. | `server-done`, `server-name` |
| Changes the address, key, name or model after a test starts | Ignores the old result. **Connect** checks the new details. **Continue** tests a new local selection | `server` |
| Names a model that answers with nothing, an error or half a reply | Says it didn’t give a usable answer, and keeps the AI they had | `server-name` |
| Tests a model while the server says it’s busy or the account is out of credit | Says so and keeps the AI they had. **Try again** lists the models again | `server-name` |
| Uses an address without encryption | Allowed for home networks, with an amber note. Refused for addresses on the internet | `server-done` |
| Gets no answer | Lists what to check. **Try again** | `server-none` |

### 4. Let it help on screen

macOS and Linux only.

| Person | Parachute | Screen |
| --- | --- | --- |
| Arrives | Two rows. The whole row opens the right page | `access` |
| Presses either row or the main button | Opens System Settings with a tile floating below it | `access-drag` |
| Drags the tile into the list | Notices, moves to the second list, then returns to setup | `access-done` |
| Is on Linux | One “Share your screen” dialog covers both | `linux-share` |
| Presses **Not now** | Says what won’t work. **Continue for now** | `off-access` |

macOS may need Parachute to restart after seeing the screen is allowed. Parachute restarts itself and comes back to this step.

### 5. Shortcut

| Person | Parachute | Screen |
| --- | --- | --- |
| Presses both keys | The keys move, and the bar drops in where it will always be | `shortcut`, `shortcut-done`, `win-shortcut` |
| Can’t, because another app has them | Offers another shortcut, already checked to be free | `settings-shortcut-taken` |

### 6. Practice

Three optional tasks on the person’s own desktop.

| Task | What it teaches | Screens |
| --- | --- | --- |
| “Turn on dark mode” | It can do things for you | `practice-1`, `practice-1-done`, `win-practice` |
| “How do I make text bigger?” | It can show you instead | `practice-2` |
| “Put my screenshots in a folder” | It checks with you first | `practice-3`, `practice-3-done` |

The bar announces the instructions. Tab reaches the practice heading; Shift+Tab from the command field reaches **Skip**. A reply, completion or notice can prompt a question about the specific result, never mark the task done. **Try again** returns to the same instructions without sending anything. **I saw it** shows the completion card, where **Continue** replaces Skip. Back revisits the instructions. Skip advances without claiming success.

The third question asks whether the person saw a move request, not whether files moved. The coach never answers a permission or approval prompt (`off-task`). No files need to move to finish setup.

### 7. Ready

| Person | Parachute | Screen |
| --- | --- | --- |
| Arrives | Daylight. Lists what’s on, and offers to open at login | `ready` |
| Skipped something | Shows it in amber with **Turn on**. The main button still works | `off-ready` |

## Every day

```mermaid
stateDiagram-v2
  [*] --> Idle
  [*] --> Listening: opened with the shortcut, tray or Dock
  Idle --> Listening: microphone
  Idle --> Working: type and press Return
  Listening --> Working: you stop talking
  Listening --> Idle: nothing heard
  Working --> Asking: the next action could cost something
  Asking --> Working: Allow
  Asking --> Idle: no, or 24 seconds
  Working --> Paused: open the bar or use an input the task needs
  Paused --> Working: Carry on
  Working --> Reply
  Working --> Done
  Reply --> Listening: follow-up
  Done --> Idle: 2 seconds
```

Stop works from every state and goes straight to Idle.

Spoken answers starts off, independently of Sound. Turn on **Settings → Voice → Spoken answers** to hear a locally transcribed question’s finished reply with an installed voice. The bar shows **Reading answer** and **Stop**, with the microphone off. **Esc** also silences it. The reply stays on screen, including when no local voice is available. A new press on the microphone starts the next voice session.

### The bar

| State | Starts when | Ends when | Screen |
| --- | --- | --- | --- |
| Idle | It opens and listening is off, or Stop was pressed. Pointing at it reveals Settings without moving the microphone | The shortcut or Escape hides it | `bar` |
| Typing | Someone types | They press Return or Escape | `bar-typing` |
| Listening | The bar opens, or the microphone is pressed. Never in the tray or at login | They stop talking for a moment, or start typing | `bar-listening` |
| Didn’t catch that | Nothing useful was heard | They press the microphone or type | `bar-missed` |
| Working | There’s something to do. The bar steps aside for the picture and brings Stop back during longer waits | It finishes, asks or is stopped | `bar-working`, `bar-pointer` |
| Paused | The person opens the bar or uses an input the task needs. On Mac and Windows a voice request can keep reading, pointing or pressing a verified button while they type elsewhere | **Carry on**, Return in the empty bar or Stop, or they type or open the bar again | `bar-paused` |
| Recording | They asked to record | Time’s up or Stop | `bar-recording` |
| Done | It worked and there’s nothing to say | After 2 seconds | `bar-done` |
| Reply | There’s an answer | They ask again or choose **Close** to clear the finished reply and hide the bar | `bar-reply`, `bar-long` |
| Learn a workflow | They type `learn workflow` with a name. The bar shows the step count and Stop. | `review workflow` shows the proposed steps below an editable command. Enter saves it. An invalid edit stays in the bar. Stop, Escape or `cancel workflow` discards it. | `bar-typing`, `bar-reply`, `bar-done` |

In the command bar, the second line shows the saved control mode from launch through listening, typing and work. It takes no room from Stop or the draft. The command field and Stop use that line as their accessible description.

### Asking first

| Action | Asks by default | What the question shows | Screen |
| --- | --- | --- | --- |
| Open, scroll, find, read, point | No | | |
| Click and type along the way | No | | |
| Move or rename files | Yes | How many, and where they go | `practice-3` |
| Delete anything | Yes, and not by voice | What, and whether it can be undone | `ask-delete` |
| Send, post or share | Yes | To whom, and the exact words | `ask-send`, `ask-click` |
| Pay, order or book | Yes, and not by voice | The amount first, then who and from what | `ask-pay` |
| Record the screen | Yes | How long, and that there’s no sound | `ask-record` |
| Type words for someone else to read | Yes, or always with “Every click and keystroke” | The exact words and where | `ask-type` |
| Remember an instruction | Guide refuses. Dry run asks **Run**, then **Allow**. Drive asks **Allow**. | The full line in each review; the save question explains who gets it after an AI switch and where to edit or remove it. Clearing Activity leaves it in Instructions. Cancel or timeout saves nothing. | `ask-type`, `settings-instructions` |
| Replace text, choose an option or click a control in the separate browser | Always, by hand | Site, control and any named group with the replacement text, chosen option or a local click preview. Cancel leaves the page alone. A changed target or unconfirmed result returns to the bar. | `ask-type`, `ask-click`, `bar-reply` |

| Answer | Then | Screen |
| --- | --- | --- |
| **Allow**, by click, keyboard or voice | Does it, then checks that it worked | `bar-working` |
| The other button | Stops, keeps the work and offers it again | `ask-cancelled` |
| Nothing for 24 seconds | Cancels, says nothing was sent | `ask-timeout` |
| Moving the mouse somewhere else | Nothing. The question stays until it’s answered or times out | |

“Allow” counts only when it’s the whole sentence and it was said after the question appeared. Paying and deleting need a click or a key, because a video playing on the computer could say it too. Saying the other button always works.

### Marks on the screen

| Mark | Used for | Screen |
| --- | --- | --- |
| Pointer with a label | One button or place | `mark-label` |
| Box | An area, several rows | `mark-box` |
| Underline | A word or number | `mark-line` |
| Numbers | Choosing by voice: “Click 7” | `mark-numbers` |

Marks disappear when the window under them moves, when the next request starts or on Stop. They never take clicks.

### Menus

| Where | Opens with | Screen |
| --- | --- | --- |
| Mac menu bar | Click | `menu-mac` |
| Mac Dock | Right-click. Drawn by macOS | `menu-dock` |
| Windows tray | Right-click. A click opens the bar | `menu-tray` |
| Windows taskbar | Right-click | `menu-taskbar` |

The menu shows only what works now. While Parachute is busy, **Stop** is first: `menu-working`. If something is off, the fix is first: `menu-mic-off`.

## Settings

```mermaid
flowchart LR
  settings --> settings-ai --> settings-switch
  settings --> settings-voice --> settings-language
  settings --> settings-ask
  settings --> settings-access --> settings-checks
  settings --> settings-activity-off --> settings-activity
  settings-activity --> settings-activity-error
  settings-checks --> settings-checks-off
  settings-more --> settings-window
  settings --> settings-shortcut --> settings-shortcut-record
  settings --> settings-commands
  settings --> how-to-use --> settings-commands
  settings --> settings-more --> settings-commands
  settings-more --> settings-instructions
  settings-more --> settings-updates
```

Settings opens inside the bar, one page at a time. The × on every page closes it, and so does a click anywhere else. Changes apply at once, so there’s no Save, except for instructions.

| Page | Contains | Screen |
| --- | --- | --- |
| Settings | Rows show current values. **What you can say** opens the command guide directly. | `settings`, `win-settings` |
| Control mode | The native selector offers **Drive**, **Guide** and **Dry run**. Drive can click and type; Guide can only answer or point things out. Dry run waits for **Run** for the displayed group, and required sensitive approvals still apply. Giving Parachute more control opens a separate confirmation. Cancelling or failing to save leaves the active mode unchanged. | `settings`, `bar-working` |
| Appearance, Pause motion and Sound | Arrow keys choose Light, Dark or System. Tab to **Pause motion** and press Space or Enter to hold animations still across Parachute. Off follows the computer’s motion preference. An explicit Light or Dark change can speak when Sound is on. All three choices are saved locally. | `settings`, `win-settings` |
| Your AI | The account, the model, speed on ChatGPT plans, live conversation where it exists. On a local server, **More models** lists and searches without loading any model. Switching checks only the new choice and keeps the previous model on failure | `settings-ai`, `settings-ai-google` |
| Switch AI | Offers the four setup options. Back on any of them shows all four, and **Keep** there closes setup. If an OpenRouter environment key is available, choosing its row checks the key before switching. The old AI stays connected until the new one works | `settings-switch` |
| Voice | On or off, language, listen when opened. With ChatGPT, whether speech becomes text on this computer. If that’s off and the model can’t hear, the page says so and offers another model. With any other AI, one line says who hears you | `settings-voice`, `settings-voice-chatgpt`, `settings-voice-deaf`, `settings-voice-google` |
| Language | Automatic, recent ones, search | `settings-language` |
| Ask before | Only when it matters, every click and keystroke, never | `settings-ask`, `settings-ask-never` |
| Access | Check my computer runs local checks without sending input. Back returns to permissions. Closing before the test starts skips it. A failed check has help and Check again | `settings-access`, `settings-checks`, `settings-checks-off` |
| Activity | Starts off. Turn on **Keep activity on this device** to keep up to 200 recent outcomes for 30 days. Turning it off stops new entries. CSV and PDF open a native Save dialog; Cancel writes nothing. **Clear activity** asks first and leaves exported files alone. On a storage problem, try again or clear the local file. | `settings-activity-off`, `settings-activity`, `settings-activity-error` |
| One window only | In More, turn on the restriction. Focus the window, open the bar with the shortcut and type “use this window”. A missing or changed window blocks sharing and input. Turn off the switch to return to screen sharing | `settings-window` |
| Shortcut | The keys. Press new ones to change them | `settings-shortcut`, `settings-shortcut-record`, `settings-shortcut-taken` |
| More | Phrases, instructions, slower mouse, updates, setup. With multiple displays on Mac, Windows or X11, there’s a screen choice that starts on **The screen I’m using**. Picking a screen pins it until quit. Changing the setting ends the session. Linux also offers mouse sensitivity | `settings-more` |
| What you can say | Choose an AI, type or speak, then review or stop. Search has focus when the guide opens. Filter by phrase or effect; Enter or Space on an example expands its description without running it. Clear an empty search to see every example again. Back or Escape returns to the row in Settings or More that opened the guide. | `settings-commands` |
| How to use | The final Settings row opens a separate local reading window. Jump to the AI Solutions team’s story (problem, idea, delivered solution), or to the notice for inspiration credits, code provenance, MIT terms and trademark exclusions. When the bar regains focus, **What you can say** returns to command search; **Close** or Escape returns to the How to use row. Repeated focus changes hide and resume that same page until the next bar gesture. Clicking outside Settings in the bar, closing Settings or choosing another page cancels the return. The bar draft stays untouched. | `how-to-use` |
| Instructions | Text sent with every request | `settings-instructions` |
| Updates | Installed version, the GitHub destination and **Check now**. Opening the page does not check | `settings-updates` (older prototype) |

## When something is off

Each of these says what happened, what still works and the next step. None of them uses an error code.

| What happened | Way back | Screen |
| --- | --- | --- |
| The microphone was turned off later, or none is connected | **Turn on** opens the page. Typing works. Opening the bar says it once | `off-mic-later` |
| No internet | Quick commands work. **Try again** | `off-offline` |
| The service or their server refused the key | **Paste a new key**. For their server, it opens the page with its address | `off-key` |
| The plan’s limit was reached | **Use another AI** | `off-limit` |
| ChatGPT signed them out | **Sign in** | `off-signed-out` |
| Their own Codex is too old for ChatGPT’s models | **Add it** gets Parachute’s own copy and keeps theirs | `off-old-connector` |
| Their server stopped answering | **Try again** or **Use another AI** | `off-server` |
| The AI sent something Parachute can’t use | **Try again** or **Use another AI**. If their own server gave two steps the same ID, it says to check the server | `off-answer` |
| Parachute couldn’t confirm an action | Gives help for the last step. **Look again** checks a model result without sending input. Local commands only offer dismissal | `off-unsure` |
| Windows protects the window | They do one step, then **Carry on** | `off-protected` |

After any of these, the original request is kept, so nobody has to say it again.

## Updates

| Step | Parachute | Screen |
| --- | --- | --- |
| They open the bar after updating, and the earlier version had saved **Every click and keystroke** | Says once that it now asks only when it matters. **Change** opens Ask before | `update-asks-less` |
| They start Parachute or just open Updates | Shows no update notice and sends no update request, regardless of old preferences | |
| They choose **Check now** in Settings or **Check for updates** in the menu | Asks GitHub for the release list and compares versions locally | `settings-updates` |
| A newer compatible release exists | Names the available and installed versions. **View release** opens the project’s GitHub page; **Later** or leaving the notice does nothing | `update-manual` |
| No compatible release is newer | Shows the installed version and says it is up to date | `update-daily` |
| GitHub can’t be reached or checked | Explains that the check failed. No page opens; they can check again themselves | `update-getting` |
| Their browser cannot open the release page | Shows the address so they can open it themselves | `update-ready` |
| They hide the focused bar with its shortcut while a release notice is open | Dismisses that notice without opening GitHub. A new tray check brings back a fresh result. Temporarily hiding the bar for capture is not a dismissal | |

The prototype keeps the old screen identifiers and historical pictures. The running app has no daily notice, update download or restart prompt.
