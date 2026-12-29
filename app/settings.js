// Settings, one page at a time inside the bar. Changes apply at once. If one
// can't be saved, the control goes back and the page says why.
let page = "";
const followsWindow = () =>
  prefs.screens?.some((s) => s.id === "auto" && s.selected);
const here = () =>
  tr(
    prefs.platform === "darwin"
      ? "this Mac"
      : prefs.platform === "win32"
        ? "this PC"
        : "this computer",
  );
const set = async (name, value) =>
  applyPrefs(await sky.invoke("set", name, value));
let appearanceClip,
  cueVisit = 0;
function quietAppearance() {
  cueVisit++;
  appearanceClip?.pause();
  appearanceClip = null;
}
function canPlaySettingsCue() {
  return (
    !document.hidden &&
    document.hasFocus() &&
    !voice &&
    !busy &&
    starting !== version &&
    !stream &&
    !opening &&
    !display &&
    recorder?.state !== "recording" &&
    mode === "idle" &&
    !window.speechSynthesis?.speaking &&
    ![...document.querySelectorAll("audio, video")].some(
      (el) => !el.paused && !el.ended,
    )
  );
}
// The existing bar owns the microphone, screen stream and recording. A mode
// change must never start any of them, or speak into an active session.
async function chooseAppearance(value) {
  quietAppearance();
  const visit = cueVisit;
  const saved = await sky.invoke("set", "appearance", value);
  applyPrefs(saved);
  if (
    visit !== cueVisit ||
    saved.appearanceCue !== value ||
    !["light", "dark"].includes(value) ||
    !saved.sound ||
    page !== "main" ||
    !canPlaySettingsCue()
  )
    return;
  appearanceClip = new Audio(`brand/${value}-mode.mp3`);
  await appearanceClip.play().catch(() => {}); // Audio refusal doesn't undo a saved theme.
}
sky.on?.("ui", (name, data) => {
  if (
    name === "activityExport" &&
    page === "activity" &&
    data?.format === activityDialog &&
    ["csv", "pdf"].includes(activityDialog)
  ) {
    const status = $("settings").querySelector("[role=status]");
    if (status)
      status.textContent = tr(
        activityDialog === "csv"
          ? "Downloading Data File"
          : "Downloading Data in PDF",
      );
    if (data.cue && prefs.sound !== false && canPlaySettingsCue()) {
      quietAppearance();
      appearanceClip = new Audio(`brand/download-${activityDialog}.mp3`);
      appearanceClip.play().catch(() => {});
    }
  }
  if (
    [
      "quietAppearance",
      "listen",
      "media",
      "record",
      "review",
      "busy",
      "reset",
    ].includes(name)
  )
    quietAppearance();
});
window.addEventListener("blur", quietAppearance);
window.addEventListener("visibilitychange", () => {
  if (document.hidden) quietAppearance();
});
window.addEventListener("play", quietAppearance, true);
// Run something from a page and show its problem there, not over it.
const attempt = (fn) => async (value) => {
  $("settings").querySelector(".problem")?.remove();
  try {
    await fn(value);
  } catch (error) {
    const text = tr(reason(error));
    $("settings").append(h("p.problem", { role: "alert" }, text));
    throw error;
  }
};
const quietly = (fn) => (value) => attempt(fn)(value).catch(() => {});
const languageName = (id) => {
  const entry = prefs.languages.find((l) => l.id === id);
  return entry?.native || entry?.label || tr("Automatic");
};
const askNames = {
  matters: "Moving, sending, buying, deleting",
  all: "Every click and keystroke",
  never: "Never asks",
};
const modeNames = { drive: "Drive", guide: "Guide", "dry-run": "Dry run" };
const modeDetails = {
  drive: "Parachute can click and type. Your Ask before setting applies.",
  guide: "Parachute can answer and point things out. It can’t click or type.",
  "dry-run":
    "Parachute waits for you to choose Run for each group of steps. Sensitive steps can still need separate approval.",
};
let choosingMode = false,
  readingHelp = false,
  helpReturn;
function modeSetting() {
  const current = prefs.controlMode ?? "drive";
  const select = h(
    "select",
    {
      id: "mode-setting",
      "aria-describedby": "mode-detail",
      ...(choosingMode && { "aria-disabled": "true" }),
    },
    ...Object.entries(modeNames).map(([value, name]) =>
      h("option", { value }, tr(name)),
    ),
  );
  select.value = current;
  select.onchange = async (event) => {
    const next = select.value;
    // The native picker can propose a mode, never announce it as active before main confirms.
    select.value = prefs.controlMode ?? "drive";
    if (!event.isTrusted || choosingMode || next === select.value) return;
    const visit = navigation;
    choosingMode = true;
    select.setAttribute("aria-disabled", "true");
    const settings = $("settings");
    settings.querySelector(".mode-error")?.remove();
    try {
      await set("controlMode", next);
    } catch {
      if (visit === navigation && page === "main")
        settings
          .querySelector(".mode-setting")
          .append(
            h(
              "small.problem.mode-error",
              { role: "alert" },
              tr("That setting couldn’t be changed."),
            ),
          );
    } finally {
      choosingMode = false;
      $("mode-setting")?.setAttribute("aria-disabled", "false");
    }
  };
  return h(
    ".mode-setting",
    null,
    h("label", { for: "mode-setting" }, tr("Control mode")),
    select,
    h("small", { id: "mode-detail" }, tr(modeDetails[current])),
  );
}
// Native Help can close before the bar gets its keyboard back on X11.
function resumeHelp() {
  const trip = helpReturn;
  if (!trip || readingHelp || !document.hasFocus()) return;
  const settings = $("settings");
  if (trip.restored && !settings.hidden) return;
  if (settings.hidden) {
    settings.hidden = false;
    panel.classList.toggle("paged", page !== "main");
    applyPrefs(prefs);
  }
  if (trip.destination === "commands" && page !== "commands") go("commands");
  else $(page === "commands" ? "command-search" : "open-help").focus();
  trip.restored = true;
  helpReturn = trip;
}
async function openHelp() {
  if (readingHelp) return;
  const trip = (helpReturn = {});
  readingHelp = true;
  try {
    trip.destination = await sky.invoke("openSetup", "help");
  } catch (error) {
    if (helpReturn === trip) helpReturn = undefined;
    throw error;
  } finally {
    readingHelp = false;
  }
  resumeHelp();
}
function accessRows() {
  const { input, screen, mic } = prefs.permissions;
  const fix = (action) => () =>
    prefs.platform === "darwin" && action !== "mic"
      ? sky.invoke("openSetup", "access").catch(fail)
      : sky.invoke("permissions", action).then(watchAccess, fail);
  const rows = [];
  const add = (title, detail, state, action) => {
    const off = ["allow", "settings", "help", "restricted"].includes(state);
    rows.push({
      off,
      node: off
        ? h(
            "button.ln",
            { onclick: fix(action), disabled: state === "restricted" },
            h("span.st.no"),
            words(
              title,
              state === "restricted"
                ? tr("Turned off by whoever manages this computer")
                : detail,
            ),
            h(
              "span.r",
              null,
              h(
                "span.btn.sec.sm",
                null,
                tr(state === "help" ? "Help" : "Turn on"),
              ),
            ),
          )
        : row(title, detail, tr("On"), "ok"),
    });
  };
  if (prefs.voice) add(tr("Microphone"), tr("To hear you"), mic, "mic");
  if (prefs.platform === "win32") return rows;
  const action = prefs.platform === "linux" ? "help" : "input";
  add(
    tr("Click and type"),
    tr("Only when you ask for something"),
    input,
    action,
  );
  add(
    tr("See your screen"),
    tr("To find the right button"),
    screen,
    prefs.platform === "linux" ? "help" : "screen",
  );
  return rows;
}
// Access changes in System Settings. Notice when people come back.
async function watchAccess() {
  applyPrefs(await sky.invoke("settings"));
}
window.addEventListener("focus", () => {
  resumeHelp();
  if (page === "access" || page === "main") watchAccess().catch(() => {});
});

function aiLine() {
  if (!prefs.configured) return tr("Not set up yet");
  const name = modelName(prefs.model);
  return (
    tr(serviceName(prefs.provider, prefs.customBaseUrl)) +
    (name ? ", " + name : "")
  );
}
function aiStatus() {
  const id = prefs.provider;
  if (id === "chatgpt") return tr("Signed in");
  if (["here", "ollama", "studio", "minicpm"].includes(id))
    return tr("On {computer}", { computer: here() });
  const saved = prefs.credentials[id];
  if (id === "custom" && !isCollectivIQ(prefs.customBaseUrl))
    return prefs.customBaseUrl;
  if (saved?.env) return tr("Key from {variable}", { variable: saved.env });
  return saved?.saved
    ? tr("Key saved on {computer}", { computer: here() })
    : tr("No API key configured");
}
// Where the sound goes. Only ChatGPT works both ways without a live
// conversation, so only there it's a choice.
function hearing() {
  const computer = { computer: here() };
  if (prefs.provider !== "chatgpt")
    return tip(
      prefs.hears === "ai"
        ? tr("{service} hears you directly while you talk.", {
            service: tr(serviceName(prefs.provider, prefs.customBaseUrl)),
          })
        : tr(
            "Speech is turned into text on {computer}. The sound is never saved or sent.",
            computer,
          ),
    );
  if (!prefs.voice) return null;
  const direct = prefs.hears === "ai";
  // Starting the connector tells whether this model can hear. No sound or
  // picture goes anywhere, and the page is drawn again with the answer.
  if (direct && prefs.deaf === null) sky.send("warm");
  const able = direct && prefs.deaf && hearer();
  return [
    toggles(
      tr("Turn speech into text on {computer}", computer),
      tr(
        !direct
          ? "The sound is never saved or sent"
          : prefs.deaf
            ? "Off. This ChatGPT model can’t hear you."
            : "Off. ChatGPT hears you directly.",
      ),
      !direct,
      attempt((on) => set("localVoice", on)),
      { warn: direct && prefs.deaf },
    ),
    able &&
      section(
        "ai",
        tr("Choose another model"),
        tr("{model} can hear you", { model: modelName(able) }),
      ),
  ];
}
// Never leave voice selection to the synthesizer: its default can be online.
function localAnswerVoice() {
  if (typeof SpeechSynthesisUtterance !== "function") return;
  let voices;
  try {
    voices = globalThis.speechSynthesis
      ?.getVoices()
      .filter((voice) => voice.localService === true);
  } catch {
    /* Treat an unavailable system speech service as text-only. */
  }
  if (!voices?.length) return;
  const lang =
    (prefs?.language === "auto" ? "" : prefs?.language) ||
    globalThis.navigator?.language ||
    prefs?.locale ||
    "";
  return (
    voices.find((v) => v.lang?.toLowerCase() === lang.toLowerCase()) ||
    voices.find((v) => v.lang?.split("-")[0] === lang.split("-")[0]) ||
    voices.find((v) => v.default) ||
    voices[0]
  );
}
globalThis.speechSynthesis?.addEventListener?.("voiceschanged", () => {
  if (page === "voice") applyPrefs(prefs);
});
// A ChatGPT model that can hear, preferably one from the short list.
const hearer = () =>
  chatModels.find((m) => prefs.hearers.includes(m.id))?.id || prefs.hearers[0];
const connect = async (connection, model) => {
  const saved = await sky.invoke("connect", { connection, model });
  if (saved) applyPrefs(saved);
  return saved;
};

// Identify the destination even when a model or permission changes the rows.
const section = (name, title, detail, props) =>
  opens(title, detail, () => go(name), { ...props, "data-page": name });
const commandGuide = () =>
  section(
    "commands",
    tr("What you can say"),
    tr("First steps and command previews"),
  );

let checkResults = [],
  checking = false,
  checkError = false,
  navigation = 0;
let activityDialog = false;
function checkButton(label) {
  const button = btn("sec", tr(checking ? "Testing…" : label), async () => {
    if (checking) return;
    const visit = navigation;
    let shown = false;
    checkError = false;
    checking = button.disabled = true;
    button.textContent = tr("Testing…");
    try {
      const result = await sky.invoke("testAccess");
      if (visit !== navigation) return;
      checkResults = result;
      checking = false;
      go("checks");
      shown = true;
    } catch {
      if (visit === navigation) checkError = true;
    } finally {
      checking = false;
      if (!shown && ["access", "checks"].includes(page)) applyPrefs(prefs);
    }
  });
  button.disabled = checking;
  return button;
}
const pages = {
  main() {
    const off = accessRows().some((r) => r.off);
    const places =
      prefs.platform === "darwin" ? ["Menu bar", "Dock"] : ["Tray", "Taskbar"];
    return [
      section("ai", tr("Your AI"), aiLine()),
      modeSetting(),
      commandGuide(),
      section(
        "voice",
        tr("Voice"),
        !prefs.voice
          ? tr("Off")
          : prefs.deaf
            ? tr("This ChatGPT model can’t hear you")
            : prefs.hears === "ai"
              ? tr("Heard by {service}", {
                  service: tr(serviceName(prefs.provider, prefs.customBaseUrl)),
                })
              : tr("Turned into text on {computer}", { computer: here() }),
        { warn: prefs.voice && prefs.deaf },
      ),
      section("ask", tr("Ask before"), tr(askNames[prefs.reviewMode])),
      section(
        "access",
        tr("Access"),
        tr(off ? "Something is off" : "Everything is on"),
        { warn: off },
      ),
      section(
        "shortcut",
        tr("Shortcut"),
        prefs.shortcutKeys.join(" ") || tr("Not set"),
        { warn: !prefs.shortcutKeys.length && !prefs.shortcutFixed },
      ),
      prefs.platform !== "linux" &&
        row(
          tr("Show Parachute in"),
          "",
          segments(
            tr("Show Parachute in"),
            [
              ["bar", tr(places[0])],
              ["dock", tr(places[1])],
              ["both", tr("Both")],
            ],
            prefs.show,
            attempt((value) => set("show", value)),
          ),
        ),
      row(
        tr("Appearance"),
        "",
        segments(
          tr("Appearance"),
          [
            ["light", tr("Light")],
            ["dark", tr("Dark")],
            ["system", tr("System")],
          ],
          prefs.appearance ?? "system",
          attempt(chooseAppearance),
        ),
      ),
      toggles(
        tr("Pause motion"),
        tr("When off, Parachute follows your computer’s motion setting."),
        prefs.pauseMotion === true,
        attempt((on) => set("pauseMotion", on)),
        {
          trustedOnly: true,
          "aria-label": tr("Pause motion"),
          detailId: "pause-motion-detail",
        },
      ),
      toggles(
        tr("Sound"),
        tr("Confirmations and any spoken answers you enable"),
        prefs.sound !== false,
        attempt((on) => {
          quietAppearance();
          return set("sound", on);
        }),
      ),
      prefs.startAtLoginAvailable &&
        toggles(
          tr("Open at login"),
          "",
          prefs.startAtLogin,
          attempt((on) => sky.invoke("startAtLogin", on).then(applyPrefs)),
        ),
      section(
        "activity",
        tr("Activity"),
        tr(prefs.activityHistory ? "On this device" : "Off"),
      ),
      section("more", tr("More"), "", {
        value: tr("Version {version}", { version: prefs.version }),
      }),
      opens(
        tr("How to use"),
        tr("First steps, story and license"),
        quietly(openHelp),
        { id: "open-help" },
      ),
    ];
  },
  ai() {
    const service = serviceFor(prefs.provider);
    const chat = prefs.provider === "chatgpt";
    const list = chat
      ? chatModels.map((m) => ({ ...m, connection: "chatgpt" }))
      : (service?.models || []).filter((m) => !m.live || m.id === prefs.model);
    const current = prefs.provider + " " + prefs.model;
    const key = (m) => m.connection + " " + m.id;
    if (prefs.model && !list.some((m) => key(m) === current))
      list.push({
        connection: prefs.provider,
        id: prefs.model,
        name: modelName(prefs.model),
        detail: tr("The one you chose"),
      });
    const pair = livePair(prefs.provider);
    const live = isLive(prefs.provider);
    const name = tr(serviceName(prefs.provider, prefs.customBaseUrl));
    return [
      section(
        "switch",
        name,
        prefs.configured ? aiStatus() : tr("Not set up yet"),
        { value: tr("Switch") },
      ),
      list.length > 0 && h(".lab", null, tr("Model")),
      list.length > 0 &&
        choices(
          tr("Model"),
          list.map((m, i) => ({
            value: key(m),
            title: m.name,
            detail: tr(m.detail),
            badge: !i && list.length > 1 && !live && tr("Suggested"),
          })),
          current,
          attempt((value) => {
            const at = value.indexOf(" ");
            return connect(value.slice(0, at), value.slice(at + 1));
          }),
        ),
      (chat ||
        browsable.includes(prefs.provider) ||
        ["custom", "ollama"].includes(prefs.provider)) &&
        section("models", tr("More models"), ""),
      chat &&
        row(
          tr("Speed"),
          tr("Fast uses more of your plan"),
          segments(
            tr("Speed"),
            [
              ["", tr("Normal")],
              ["priority", tr("Fast")],
            ],
            prefs.speed === "ultrafast" ? "priority" : prefs.speed,
            attempt((value) => set("speed", value)),
          ),
        ),
      pair &&
        toggles(
          tr("Live conversation"),
          live
            ? followsWindow()
              ? tr(
                  "Your voice and the screen with the active window go to {service} until you stop.",
                  { service: name },
                )
              : tr("Your voice and screen go to {service} while you talk", {
                  service: name,
                })
            : tr("Follows along as you talk. Costs more."),
          live,
          attempt((on) => {
            // Each way keeps the model somebody chose for it.
            const { connection, id } = on ? pair.live : pair.quiet;
            return connect(connection, prefs.models[connection] || id);
          }),
        ),
    ];
  },
  models() {
    const list = h("div", null, tip(tr("Looking…")));
    const find = h("input.find", {
      placeholder: tr("Search models"),
      "aria-label": tr("Search models"),
    });
    sky.invoke("models").then(
      (models) => {
        find.oninput = () => {
          const query = find.value.trim().toLowerCase();
          const shown = models
            .filter((m) => m.id.toLowerCase().includes(query))
            .slice(0, 60);
          list.replaceChildren(
            shown.length
              ? choices(
                  tr("Model"),
                  shown.map((m) => ({
                    value: m.id,
                    title: modelName(m.id),
                    detail: modelName(m.id) === m.id ? "" : m.id,
                  })),
                  prefs.model,
                  attempt(async (id) => {
                    if (await connect(prefs.provider, id)) go("ai");
                  }),
                )
              : tip(
                  prefs.provider === "custom"
                    ? tr("Nothing found. Try another name.")
                    : tr("Nothing found. Only models that can see are listed."),
                ),
          );
        };
        find.oninput();
      },
      (error) => list.replaceChildren(tip(tr(reason(error)), "warn")),
    );
    return [find, list];
  },
  switch() {
    const setup = (step) => () => sky.invoke("openSetup", step).catch(fail);
    function reconnect(id, name) {
      const credential = prefs.credentials[id];
      if (
        prefs.provider === id ||
        (id === "openrouter" && prefs.provider === "routerlive")
      )
        return;
      if (!credential?.env && !(id === "anthropic" && credential?.saved))
        return;
      const visit = navigation;
      const busy = h("span", { role: "status" });
      const errorId = "reconnect-error-" + id;
      let problem;
      const choice = opens(
        name,
        credential.env
          ? tr("Key from {variable}", { variable: credential.env })
          : tr("Key saved on {computer}", { computer: here() }),
        async (event) => {
          if (
            !event?.isTrusted ||
            visit !== navigation ||
            choice.getAttribute("aria-busy") === "true"
          )
            return;
          choice.setAttribute("aria-disabled", "true");
          choice.setAttribute("aria-busy", "true");
          busy.textContent = tr("Checking…");
          problem?.remove();
          choice.removeAttribute("aria-describedby");
          try {
            if (
              (await connect(id, prefs.models[id])) &&
              visit === navigation &&
              page === "switch"
            )
              go("ai");
          } catch (error) {
            if (visit !== navigation || page !== "switch") return;
            problem = h(
              "p.problem",
              { id: errorId, role: "alert" },
              tr(reason(error)),
            );
            choice.after(problem);
            choice.setAttribute("aria-describedby", errorId);
            const focused = document.activeElement;
            if (!focused || !document.hasFocus()) return;
            const nearest = { block: "nearest", container: "nearest" };
            if (focused === choice) problem.scrollIntoView(nearest);
            else if ($("settings").contains(focused)) {
              const row = focused.getBoundingClientRect();
              const pane = $("settings").getBoundingClientRect();
              if (row.top < pane.top || row.bottom > pane.bottom)
                focused.scrollIntoView(nearest);
            }
          } finally {
            choice.setAttribute("aria-busy", "false");
            choice.setAttribute("aria-disabled", "false");
            busy.textContent = "";
          }
        },
        { value: busy },
      );
      return choice;
    }
    return [
      // The same order as in setup: CollectivIQ first.
      opens(
        "CollectivIQ",
        tr("Recommended. Add your CollectivIQ API key"),
        setup("collectiviq"),
      ),
      opens(
        tr("On {computer}", { computer: here() }),
        tr("Use your local server or Parachute’s offline model."),
        setup("local"),
      ),
      opens("ChatGPT", tr("Uses the plan you already have"), setup("chatgpt")),
      reconnect("anthropic", "Anthropic"),
      reconnect("openrouter", "OpenRouter"),
      opens(
        tr("API key"),
        tr("Anthropic, Google, OpenAI, OpenRouter and more."),
        setup("key"),
      ),
      opens(
        tr("Your own server"),
        tr("On your network or online"),
        setup("server"),
      ),
      tip(tr("Your current AI stays connected until the new one works.")),
    ];
  },
  voice() {
    return [
      toggles(
        tr("Voice"),
        tr(prefs.voice ? "Say it instead of typing" : "You can still type"),
        prefs.voice,
        attempt((on) => set("voice", on)),
      ),
      section("language", tr("Language"), languageName(prefs.language)),
      toggles(
        tr("Spoken answers"),
        tr(
          !localAnswerVoice()
            ? "No local voice is available. Answers stay on screen."
            : prefs.hears === "ai"
              ? "Available when speech is turned into text on this computer."
              : "Read replies to spoken questions with a voice on this computer.",
        ),
        prefs.spokenAnswers === true,
        attempt((on) => set("spokenAnswers", on)),
        { trustedOnly: true },
      ),
      prefs.voice &&
        toggles(
          tr("Start listening when Parachute opens"),
          prefs.hears === "ai" &&
            !prefs.deaf &&
            (followsWindow()
              ? tr(
                  "Your voice and the screen with the active window go to {service} until you stop. This can cost money.",
                  {
                    service: tr(
                      serviceName(prefs.provider, prefs.customBaseUrl),
                    ),
                  },
                )
              : tr(
                  "Your voice and screen go to {service} until you stop. This can cost money.",
                  {
                    service: tr(
                      serviceName(prefs.provider, prefs.customBaseUrl),
                    ),
                  },
                )),
          prefs.autoListen,
          attempt((on) => set("autoListen", on)),
        ),
      ...[hearing()].flat(),
    ];
  },
  language() {
    const find = h("input.find", {
      placeholder: tr("Search {count} languages", {
        count: prefs.languages.length,
      }),
      "aria-label": tr("Search languages"),
    });
    const list = h("div");
    const all = [
      {
        value: "auto",
        title: tr("Automatic"),
        detail: tr("Switches as you do"),
        badge: tr("Suggested"),
      },
      ...prefs.languages.map((l) => ({
        value: l.id,
        title: l.native || l.label,
        detail:
          l.whisper === false && prefs.hears === "here"
            ? tr("Typing only")
            : l.native && l.native !== l.label
              ? l.label
              : "",
      })),
    ];
    find.oninput = () => {
      const query = find.value.trim().toLowerCase();
      const shown = all.filter(
        (l) =>
          // Some have no name on this computer. A search by code finds them.
          (query || l.title !== l.value) &&
          (l.value + " " + l.title + " " + l.detail)
            .toLowerCase()
            .includes(query),
      );
      list.replaceChildren(
        shown.length
          ? choices(
              tr("Language"),
              shown,
              prefs.language,
              attempt((id) => set("language", id)),
            )
          : tip(tr("No language with that name.")),
      );
    };
    find.oninput();
    return [find, list];
  },
  ask() {
    const never = prefs.reviewMode === "never";
    return [
      choices(
        tr("Ask before"),
        [
          {
            value: "matters",
            title: tr("Only when it matters"),
            detail: tr("Moving, sending, buying, deleting or recording."),
            badge: tr("Suggested"),
          },
          {
            value: "all",
            title: tr("Every click and keystroke"),
            detail: tr("Slower. You approve each step."),
          },
          {
            value: "never",
            title: tr("Never"),
            detail: tr("Parachute acts without checking with you."),
          },
        ],
        prefs.reviewMode,
        attempt((mode) => set("reviewMode", mode)),
      ),
      tip(
        tr(
          never
            ? "A wrong click could send, buy or delete something. Stop still works at any time."
            : "Press Stop to end the task. You can also say “Stop” while Parachute is listening and transcribing on this computer.",
        ),
        never && "warn",
      ),
    ];
  },
  access() {
    return [
      ...accessRows().map((r) => r.node),
      tip(tr("The test stays on {computer}.", { computer: here() })),
      checkError && tip(tr("Stop the current task and check again.")),
      two(checkButton("Check my computer")),
    ];
  },
  checks() {
    return [
      ...checkResults.map(({ name, detail, ok, skipped }) =>
        row(
          tr(name),
          tr(detail),
          tr(skipped ? "Skipped" : ok ? "Ready" : "Check"),
          skipped ? "" : ok ? "ok" : "no",
        ),
      ),
      tip(
        tr("No typing, clicks or recording. Results stay on {computer}.", {
          computer: here(),
        }),
      ),
      checkError && tip(tr("Stop the current task and check again.")),
      two(checkButton("Check again")),
    ];
  },
  shortcut() {
    if (prefs.shortcutFixed)
      return [
        tip(
          tr(
            "Your desktop doesn’t let apps set this. Add a shortcut in its keyboard settings that opens Parachute.",
          ),
        ),
      ];
    return [
      caps(prefs.shortcutKeys),
      prefs.shortcutKeys.length
        ? tip(tr("Opens and hides Parachute from any app."))
        : tip(tr("Not set"), "warn"),
      two(btn("sec", tr("Change"), () => recordShortcut())),
    ];
  },
  more() {
    return [
      commandGuide(),
      section(
        "instructions",
        tr("Instructions"),
        tr("How Parachute should work with you"),
      ),
      prefs.screens?.length > 0 &&
        h(".lab", null, tr("Screen to share until you quit")),
      prefs.screens?.length > 0 &&
        choices(
          tr("Screen to share until you quit"),
          prefs.screens.map(({ id, main, label, width, height }, i) =>
            id === "auto"
              ? {
                  value: id,
                  title: tr("The screen I’m using"),
                  detail: tr("Follows the window you work in"),
                }
              : {
                  value: id,
                  // The first one in the list is the choice above.
                  title: main
                    ? tr("Main screen")
                    : tr("Screen {number}", { number: i }),
                  detail: [label, width + " × " + height]
                    .filter(Boolean)
                    .join(" · "),
                },
          ),
          prefs.screens.find((s) => s.selected)?.id,
          attempt((id) => set("workScreen", id)),
        ),
      // Linux shares the pointer, so movement there can pause a task.
      prefs.platform === "linux" &&
        row(
          tr("Pause when I move the mouse"),
          "",
          segments(
            tr("Pause when I move the mouse"),
            [
              ["sensitive", tr("Easily")],
              ["standard", tr("Normal")],
              ["controller", tr("Less")],
            ],
            prefs.pointerMode,
            attempt((mode) => set("pointerMode", mode)),
          ),
        ),
      (prefs.windowSupported || prefs.oneWindow) &&
        toggles(
          tr("One window only"),
          prefs.oneWindow
            ? tr(
                "Focus the window, open the bar with your shortcut and type “use this window”.",
              )
            : tr("Keep other windows out of view."),
          prefs.oneWindow,
          attempt((on) => set("oneWindow", on)),
        ),
      toggles(
        tr("Slower mouse"),
        tr("So you can follow along"),
        prefs.slow,
        attempt((on) => set("slow", on)),
      ),
      prefs.controlNames &&
        toggles(
          tr("Share button names"),
          tr("Helps your AI find things. Names can include private text."),
          prefs.shareControls,
          attempt((on) => set("shareControls", on)),
        ),
      section("updates", tr("Updates"), ""),
      opens(tr("Set up again"), "", () =>
        sky.invoke("openSetup", "welcome").catch(fail),
      ),
    ];
  },
  commands() {
    const mac = prefs.platform === "darwin";
    const lang = prefs.language === "auto" ? prefs.locale : prefs.language;
    const own =
      lang !== "en" && prefs.languages.find((l) => l.id === lang)?.examples;
    const noScroll = tr(
      "One window only blocks wheel scrolling. Use a page key instead.",
    );
    const noLaunch = tr("One window only can’t open another app.");
    const unavailable = tr("Unavailable in One window only");
    // languageCatalog supplies these four phrases in order. English command
    // words are examples, not interface strings to translate with tr().
    const examples = [
      ["Scroll down", tr("Scrolls down under the pointer."), "", noScroll],
      ["Scroll up", tr("Scrolls up under the pointer."), "", noScroll],
      [
        "Open Calculator",
        tr("Opens the calculator app if it’s installed."),
        "",
        noLaunch,
      ],
      [
        "Open browser",
        tr(mac ? "Opens Safari." : "Opens Google in your default browser."),
        "",
        noLaunch,
      ],
      [
        mac ? "Press Command A" : "Press Ctrl A",
        tr("Uses the active app’s Select All shortcut."),
        "",
        tr("One window only blocks the Select All shortcut."),
      ],
      [
        "Type Hello",
        tr(
          "Types “Hello” in the focused field. Keep the word “type” in English.",
        ),
        tr("Where you’re typing"),
      ],
      [
        "Show numbers",
        () =>
          [
            tr(
              prefs.controlMode === "guide"
                ? "Numbers the available controls in the active window. Click the control yourself; Guide won’t click a number for you."
                : "Numbers the available controls in the active window. Choosing a number asks for approval.",
            ),
            prefs.platform === "linux" &&
              tr("On Linux, numbering needs X11 at 100% scale."),
          ]
            .filter(Boolean)
            .join(" "),
      ],
      [
        "Point to the Search button",
        tr(
          "Marks a matching Search button. If it can’t find one locally, your AI may receive a screenshot.",
        ),
        tr("May use your AI"),
      ],
      [
        "Take a screenshot",
        tr(
          "Copies an image of the shared screen. It replaces what’s on your clipboard.",
        ),
        tr("To the clipboard"),
        tr("One window only can’t copy screenshots to the clipboard."),
      ],
      [
        "Record 10",
        tr(
          mac
            ? "Saves 10 seconds of silent screen video in your Movies folder."
            : "Saves 10 seconds of silent screen video in your Videos folder.",
        ),
        tr("Seconds of video"),
        tr("One window only can’t record video or save a recording."),
      ],
    ];
    const find = h("input.find", {
      id: "command-search",
      type: "search",
      dir: "auto",
      autocomplete: "off",
      spellcheck: "false",
    });
    const clear = btn("sec sm", tr("Clear search"), () => {
      find.value = "";
      find.oninput();
      find.focus();
    });
    const status = h("p.tip", { role: "status" });
    const list = h(".cmds");
    const fold = (text) =>
      text
        .toLowerCase()
        .normalize("NFD")
        .replace(/(\p{Script=Latin})\p{M}+/gu, "$1");
    const entry = h("li");
    const rows = examples.map(([phrase, preview, hint, restriction], i) => {
      const alias = own?.[i];
      const id = "command-effect-" + i;
      const note = h("p.tip", { id, hidden: true });
      const hintText = h("span");
      const button = opens(
        h("bdi", { lang: alias ? lang : "en" }, alias || phrase),
        h("span", null, alias && h("bdi", { lang: "en" }, phrase), hintText),
        () => {
          note.hidden = !note.hidden;
          button.setAttribute("aria-expanded", String(!note.hidden));
        },
        { "aria-controls": id, "aria-expanded": "false" },
      );
      const row = h(".guide-example", null, button, note);
      list.append(row);
      return (terms) => {
        const effect = typeof preview === "function" ? preview() : preview;
        const blocked = prefs.oneWindow && restriction;
        const guideOnly =
          prefs.controlMode === "guide" &&
          !["Show numbers", "Point to the Search button"].includes(phrase);
        const label = blocked
          ? unavailable
          : guideOnly
            ? tr("Unavailable in Guide")
            : hint || "";
        const description =
          blocked ||
          (guideOnly
            ? tr(modeDetails.guide)
            : prefs.controlMode === "dry-run"
              ? effect + " " + tr(modeDetails["dry-run"])
              : effect);
        note.textContent = description;
        hintText.textContent = (alias && label ? " · " : "") + label;
        const searchable = fold(
          [alias, phrase, hint, effect, description, label]
            .filter(Boolean)
            .join(" "),
        );
        const shown = terms.every((term) => searchable.includes(term));
        if (!shown) {
          if (document.activeElement === button)
            find.focus({ preventScroll: true });
          note.hidden = true;
          button.setAttribute("aria-expanded", "false");
        }
        row.hidden = !shown;
        return shown;
      };
    });
    const update = () => {
      entry.textContent = prefs.oneWindow
        ? tr(
            "Close Settings. Focus the window, open the bar with your shortcut and type “use this window”. Then type your request.",
          )
        : tr(
            "Close Settings. Type in the bar and press Send, or use the microphone if available.",
          );
      const terms = fold(find.value.trim()).split(/\s+/u);
      const count = rows.filter((show) => show(terms)).length;
      clear.disabled = !find.value;
      status.textContent = !find.value.trim()
        ? tr("Choose an example to read its preview. Nothing runs here.")
        : count
          ? tr("Matches: {count}", { count })
          : tr("No matches. Try another word or clear the search.");
    };
    find.oninput = update;
    update();
    return [
      h("h2.lab", null, tr("Your first request")),
      h(
        "ol.guide-steps",
        null,
        h(
          "li",
          null,
          tr(
            "Choose a connection in Settings → Your AI. Built-in commands don’t need one.",
          ),
        ),
        entry,
        h(
          "li",
          null,
          tr(
            "When asked, check the action before choosing Allow. Stop ends the task but can’t undo a step.",
          ),
        ),
      ),
      h(
        "label.lab.guide-label",
        { for: "command-search" },
        tr("Search commands"),
      ),
      h(".guide-search", null, find, clear),
      status,
      list,
      tip(
        tr(
          "Use the phrases as written. Settings → Voice shows who hears spoken requests.",
        ),
      ),
    ];
  },
  instructions() {
    const area = h("textarea.area", {
      "aria-label": tr("Instructions"),
      placeholder: tr("For example: use metric units, and keep emails short."),
      maxlength: 3000,
      dir: "auto",
    });
    area.defaultValue = area.value = prefs.preferences;
    return [
      area,
      tip(
        tr(
          "Type “remember” followed by one line. Guide won’t save it. In Dry run, choose Run to see the separate Allow question. Drive goes straight to Allow.",
        ),
      ),
      tip(
        tr(
          "Saved instructions go with future requests to whichever AI you choose, even after you switch.",
        ) +
          " " +
          tr("Don’t put passwords here."),
      ),
      two(
        btn(
          "pri",
          tr("Save"),
          quietly(async (event) => {
            if (!event?.isTrusted) return;
            applyPrefs(
              await sky.invoke(
                "set",
                "preferences",
                area.value,
                area.defaultValue,
              ),
            );
            go("more");
          }),
        ),
      ),
    ];
  },
  activity() {
    const visit = navigation;
    const current = () => page === "activity" && navigation === visit;
    const status = h("p.tip", { role: "status" });
    const list = h("div", null, tip(tr("Looking…")));
    let timer,
      latestRead = 0,
      lastSummary;
    const setHistory = async (on) => {
      try {
        await set("activityHistory", on);
        if (current()) await load();
      } catch {
        if (current()) status.textContent = tr("Activity is unavailable.");
        toggle.setAttribute(
          "aria-checked",
          String(prefs.activityHistory === true),
        );
      }
    };
    const toggle = toggles(
      tr("Keep activity on this device"),
      tr("Up to 200 entries for 30 days. No words, names or pictures."),
      prefs.activityHistory === true,
      setHistory,
      { trustedOnly: true },
    );
    const undo = tip(
      tr(
        "To undo typing, use Undo in the original app. Parachute can’t tell if another edit came after it.",
      ),
    );
    const labels = {
      csv: "Export CSV",
      json: "Export JSON",
      md: "Export Markdown",
      pdf: "Export PDF",
      clear: "Clear activity",
    };
    const control = (op) =>
      opens(tr(labels[op]), "", async (event) => {
        if (!event?.isTrusted || !current() || activityDialog) return;
        activityDialog = op;
        try {
          const result = await sky.invoke("activity", op);
          if (!current()) return;
          status.textContent = tr(
            {
              saved: "Export saved.",
              cancelled: "Cancelled",
              empty: "No saved activity.",
              cleared: "Activity cleared.",
            }[result.status] || "Activity is unavailable.",
          );
          if (result.status === "cleared" || result.status === "empty") {
            await load();
            if (current()) toggle.focus({ preventScroll: true });
          }
        } catch {
          if (current())
            status.textContent = tr(
              op === "clear"
                ? "Activity is unavailable."
                : "Couldn’t save the export.",
            );
        } finally {
          activityDialog = false;
        }
      });
    // Keep action nodes mounted across reads. Only a disappearing focused
    // action needs a new focus target; tabbing elsewhere always wins.
    const retry = opens(tr("Try again"), "", () => load(true));
    const exports = ["csv", "json", "md", "pdf"].map(control);
    const clear = control("clear");
    const actions = [retry, ...exports, clear];
    actions.forEach((action) => (action.hidden = true));
    function showActions(hasRows, failed) {
      const focused = document.activeElement;
      retry.hidden = !failed;
      for (const button of exports) button.hidden = !hasRows;
      clear.hidden = !failed && !hasRows;
      if (actions.includes(focused) && focused.hidden)
        (failed ? retry : hasRows ? exports[0] : toggle).focus();
    }
    async function load(retried = false) {
      const read = ++latestRead;
      clearTimeout(timer);
      if (retried) status.textContent = tr("Checking…");
      try {
        const { rows, missed } = await sky.invoke("activity", "list");
        if (!current() || read !== latestRead) return;
        if (retried || (lastSummary && status.textContent === lastSummary)) {
          lastSummary = rows.length
            ? tr("Saved entries: {count}", { count: rows.length })
            : tr("No saved activity.");
          if (missed)
            lastSummary += " · " + tr("Some activity couldn’t be saved.");
          status.textContent = lastSummary;
        } else if (missed)
          status.textContent = tr("Some activity couldn’t be saved.");
        else if (status.textContent === tr("Activity is unavailable."))
          status.textContent = "";
        const fmt = new Intl.DateTimeFormat(prefs.locale, {
          dateStyle: "medium",
          timeStyle: "short",
        });
        list.replaceChildren(
          ...(rows.length
            ? rows.map((r) =>
                row(
                  tr(r.category) + " · " + tr(r.action),
                  fmt.format(r.timestamp) +
                    " · " +
                    tr(r.reviewed ? "Review shown" : "No review"),
                  tr(r.outcome),
                ),
              )
            : status.textContent.startsWith(tr("No saved activity."))
              ? []
              : [tip(tr("No saved activity."))]),
        );
        showActions(rows.length > 0, false);
        // A page left open must not keep showing expired entries. Cap delays
        // below the platform timer limit; leaving cancels this page’s timer.
        if (rows.length)
          timer = setTimeout(
            () => {
              if (current()) load();
            },
            Math.max(
              1,
              Math.min(
                86_400_000,
                rows.at(-1).timestamp + 30 * 86_400_000 - Date.now(),
              ),
            ),
          );
      } catch {
        if (!current() || read !== latestRead) return;
        list.replaceChildren();
        status.textContent = tr("Activity is unavailable.");
        showActions(false, true);
      }
      if (current()) refresh();
    }
    releaseActivityPage = () => clearTimeout(timer);
    load();
    return [toggle, status, ...actions, list, undo];
  },
  updates() {
    return [
      row(
        "Parachute " + prefs.version,
        prefs.updateProgress ||
          tr(
            "Check GitHub for a newer version. Nothing is downloaded or installed.",
          ),
        "",
      ),
      two(
        btn(
          "sec",
          tr("Check now"),
          quietly((event) => event?.isTrusted && sky.invoke("checkUpdates")),
        ),
      ),
    ];
  },
};
const titles = {
  activity: ["Activity", "main"],
  ai: ["Your AI", "main"],
  models: ["More models", "ai"],
  switch: ["Switch AI", "ai"],
  voice: ["Voice", "main"],
  language: ["Language", "voice"],
  ask: ["Ask before", "main"],
  access: ["Access", "main"],
  checks: ["Computer check", "access"],
  shortcut: ["Shortcut", "main"],
  more: ["More", "main"],
  commands: ["What you can say", "main"],
  instructions: ["Instructions", "more"],
  updates: ["Updates", "more"],
};

let recording;
function stopRecording(action = "cancel") {
  if (!recording) return;
  recording = null;
  window.removeEventListener("keydown", onShortcutKey, true);
  // Leaving the page resumes the old shortcut. A change registers its own.
  if (action === "cancel") sky.invoke("shortcut", "cancel").catch(fail);
}
// Electron's names for the keys. It finds a letter or a digit by what the key
// types. Named by its place on a US keyboard, it would be another key on a
// French one.
function keyOf({ code, keyCode }) {
  // An input method can hide what the key types. Its keyboard has the letters
  // where a US one has them.
  const typed =
    keyCode === 229
      ? code.replace(/^(?:Key|Digit)/, "")
      : String.fromCharCode(keyCode);
  if (/^[A-Z0-9]$/.test(typed) && !code.startsWith("Numpad")) return typed;
  if (code === "Space") return "Space";
  if (/^F\d{1,2}$/.test(code)) return code;
  return {
    ArrowUp: "Up",
    ArrowDown: "Down",
    ArrowLeft: "Left",
    ArrowRight: "Right",
    Enter: "Enter",
    Tab: "Tab",
  }[code];
}
function shortcutHint(retry = false) {
  if (prefs.platform !== "darwin")
    return tr("Use Ctrl or Alt with another key.");
  return retry
    ? tr("Hold Control, Option or Command and press another key with it.")
    : tr("Use Control, Option or Command with another key.");
}
async function onShortcutKey(event) {
  event.preventDefault();
  event.stopPropagation();
  if (event.code === "Escape") return go("shortcut");
  const key = keyOf(event);
  if (!key || event.repeat) return;
  const held = [
    event.metaKey && (prefs.platform === "darwin" ? "Command" : "Super"),
    event.ctrlKey && "Control",
    event.altKey && "Alt",
    event.shiftKey && "Shift",
  ].filter(Boolean);
  stopRecording("change");
  const result = await sky
    .invoke("shortcut", "change", [...held, key].join("+"))
    .catch(() => ({ error: "unsaved" }));
  if (!result?.error) return go("shortcut");
  const owner =
    result.owner === "input"
      ? tr("switching keyboards")
      : result.owner === "system" || !result.owner
        ? ""
        : result.owner;
  let warning;
  if (result.error === "unsuitable") warning = shortcutHint(true);
  else if (result.error === "unsaved") warning = tr("That didn’t work");
  else
    warning = owner
      ? tr("{app} already uses this one. Pick another.", { app: owner })
      : tr("Another app already uses this one. Pick another.");
  draw1(
    "Shortcut",
    "shortcut",
    caps(result.keys || []),
    tip(warning, "warn"),
    two(
      btn(
        "sec",
        prefs.shortcutKeys.length
          ? tr("Keep {keys}", { keys: prefs.shortcutKeys.join(" ") })
          : tr("Cancel"),
        () => go("shortcut"),
      ),
      btn("pri", tr("Try again"), () => recordShortcut()),
    ),
  );
}
async function recordShortcut() {
  if (recording) return;
  const request = (recording = sky.invoke("shortcut", "record"));
  try {
    await request;
  } catch (error) {
    if (recording !== request) return;
    recording = null;
    return fail(error);
  }
  // Back or Close may already have cancelled this particular recording.
  if (recording !== request) return;
  const box = caps([], "rec");
  box.append(tr("Press the keys you want"));
  draw1(
    "Shortcut",
    "shortcut",
    box,
    tip(shortcutHint()),
    two(btn("sec", tr("Cancel"), () => go("shortcut"))),
  );
  window.addEventListener("keydown", onShortcutKey, true);
}

// Draw a page under its title. The main page keeps the bar on top instead.
function draw1(title, back, ...nodes) {
  const main = !title;
  panel.classList.toggle("paged", !main);
  $("settings").replaceChildren(
    ...(main
      ? []
      : [
          h(
            ".head",
            null,
            round("", tr("Back"), "back", () => go(back)),
            h(
              "span",
              { role: "heading", "aria-level": "1", tabindex: "-1" },
              tr(title),
            ),
            round("", tr("Close"), "close", closeSettings),
          ),
        ]),
    ...nodes.flat().filter(Boolean),
  );
}
const positions = new Map();
let releaseActivityPage;
function go(next) {
  helpReturn = undefined;
  releaseActivityPage?.();
  releaseActivityPage = undefined;
  navigation++;
  checkError = false;
  stopRecording();
  const settings = $("settings");
  const from = page;
  // Both the main page and More open the same guide.
  if (next === "commands")
    titles.commands[1] = from === "more" ? "more" : "main";
  const [title, back] = titles[next] || [];
  if (back === from) positions.set(from, settings.scrollTop);
  page = next;
  settings.hidden = false;
  draw1(title, back, pages[next]());
  // Fit the page with or without the command bar before scrollTop is clamped.
  refresh();
  const opener = settings.querySelector(`[data-page="${from}"]`);
  if (opener) {
    opener.focus({ preventScroll: true });
    // scrollIntoView can move the whole document while the native window
    // is growing. Only scroll Settings, keeping the row in the visible area.
    const view = settings.getBoundingClientRect();
    const row = opener.getBoundingClientRect();
    const first = Math.ceil(settings.scrollTop + row.bottom - view.bottom);
    const last = Math.floor(settings.scrollTop + row.top - view.top);
    const saved = positions.get(next) ?? 0;
    settings.scrollTop = Math.min(last, Math.max(first, saved));
    return;
  }
  settings.scrollTop = 0;
  // The command guide is ready to search; other pages start at their title.
  if (next !== "main")
    settings
      .querySelector(next === "commands" ? "input.find" : "[role=heading]")
      .focus();
}
function openSettings(next = "main") {
  if (prefs?.wayland) return;
  stopListening();
  closeSheet();
  positions.clear();
  page = "";
  $("settings").hidden = false;
  go(Object.hasOwn(pages, next) ? next : "main");
}
function closeSettings(focusPrompt = true) {
  if (!page) return;
  helpReturn = undefined;
  releaseActivityPage?.();
  releaseActivityPage = undefined;
  navigation++;
  checkResults = [];
  stopRecording();
  $("settings").hidden = true;
  $("settings").replaceChildren();
  panel.classList.remove("paged");
  page = "";
  refresh();
  if (focusPrompt && document.hasFocus()) input.focus();
}
function settingsBack() {
  const back = titles[page]?.[1];
  if (back) go(back);
  else closeSettings();
}
// Draw the open page again when something changed, but keep the place, what
// is being typed and the focused control.
function applyPrefs(next) {
  const changedScope = Boolean(prefs?.oneWindow) !== Boolean(next.oneWindow);
  const changedMode = prefs?.controlMode !== next.controlMode;
  if (page === "instructions" && prefs.preferences !== next.preferences) {
    const area = $("settings").querySelector("textarea");
    if (area.value === area.defaultValue)
      area.defaultValue = area.value = next.preferences;
  }
  prefs = next;
  const label = $("control-mode");
  const current = tr(modeNames[prefs.controlMode ?? "drive"]);
  label.hidden = !current;
  if (current) label.textContent = tr("Mode: {mode}", { mode: current });
  input.lang = prefs.language === "auto" ? "" : prefs.language;
  refresh();
  if (page === "commands" && (changedScope || changedMode))
    $("settings").querySelector("input.find").oninput();
  if (
    !page ||
    (helpReturn?.restored && $("settings").hidden) ||
    recording ||
    (page === "switch" && $("settings").querySelector('[aria-busy="true"]')) ||
    ["instructions", "models", "language", "commands", "activity"].includes(
      page,
    )
  )
    return;
  const top = $("settings").scrollTop;
  const list = () => [
    ...$("settings").querySelectorAll("button, input, select"),
  ];
  const at = list().indexOf(document.activeElement);
  const [title, back] = titles[page] || [];
  draw1(title, back, pages[page]());
  $("settings").scrollTop = top;
  list()[at]?.focus({ preventScroll: true });
}

$("gear").onclick = () =>
  $("settings").hidden ? openSettings() : closeSettings();
// Clicking anywhere else closes Settings, in the bar or in another app. Not
// while that would lose something: text that isn't saved, keys being recorded
// or a permission people are turning on in the system's own settings.
function leaveSettings(event) {
  // A blur alone cannot distinguish Help teardown from a click in another app.
  // Hide while away, keeping this visit (including the search field) until input.
  if (event?.type === "blur" && helpReturn?.restored) {
    if (!document.hasFocus() && !$("settings").hidden) {
      $("settings").hidden = true;
      panel.classList.remove("paged");
      refresh();
    }
    return;
  }
  if (
    $("settings").hidden ||
    (choosingMode && page === "main") ||
    (event?.type === "blur" && helpReturn) ||
    (activityDialog && page === "activity") ||
    recording ||
    (checking && ["access", "checks"].includes(page))
  )
    return;
  const area = $("settings").querySelector("textarea");
  if (area && area.value !== prefs.preferences) return;
  if (page === "access" && accessRows().some((r) => r.off)) return;
  closeSettings();
}
window.addEventListener("blur", leaveSettings);
function useBar() {
  if (!helpReturn) return;
  helpReturn = undefined;
  if ($("settings").hidden) closeSettings(false);
}
panel.addEventListener("keydown", useBar, true);
panel.addEventListener("input", useBar, true);
panel.addEventListener("pointerdown", ({ target }) => {
  useBar();
  if (!$("settings").contains(target) && !$("gear").contains(target))
    leaveSettings();
});
sky
  .invoke("settings")
  .then(async (saved) => {
    setPlatform(saved.platform);
    setUiLanguage(saved.locale);
    applyPrefs(saved);
    // A login launch stays quiet: no microphone, screen or ChatGPT process
    // until the bar is opened and the person asks.
    if (
      !saved.wayland &&
      !saved.startedAtLogin &&
      saved.onboarded &&
      !saved.autoListen &&
      saved.provider === "chatgpt"
    )
      sky.send("warm");
    settled = true;
    offer();
    await listenOnOpen();
  })
  .catch(fail);
