const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");
const { translate } = require("../app/i18n");

// The real bar script with just enough of a page around it.
function loadBar(options = {}) {
  const elements = new Map();
  const sent = [];
  const processors = [];
  let emit;
  function element(id, children = []) {
    const classes = new Set();
    const attributes = {};
    return {
      id,
      value: "",
      placeholder: "",
      textContent: "",
      children,
      dataset: {},
      style: {
        setProperty(name, value) {
          this[name] = value;
        },
      },
      offsetHeight: 42,
      offsetWidth: 80,
      scrollTop: 0,
      hidden: ["sheet", "settings"].includes(id),
      classList: {
        toggle: (name, on) => classes[on ? "add" : "delete"](name),
        contains: (name) => classes.has(name),
      },
      get firstChild() {
        return this.children[0];
      },
      get isConnected() {
        const includes = (node) =>
          node === this || node.children?.some(includes);
        return [...elements.values()].some(includes);
      },
      append(...nodes) {
        this.children.push(...nodes);
      },
      replaceChildren(...nodes) {
        this.children = nodes;
      },
      setAttribute: (name, value) => (attributes[name] = value),
      getAttribute: (name) => attributes[name],
      removeAttribute: (name) => delete attributes[name],
      matches: () => false,
      querySelector() {
        return this.children.find((c) => c?.id?.startsWith?.(".prog"))
          ?.children[0];
      },
      getContext: () => ({ measureText: (t) => ({ width: t.length * 7 }) }),
      focus() {
        if (!this.hidden) sandbox.document.activeElement = this;
      },
      closest(selector) {
        return selector === "[hidden]" && this.hidden ? this : null;
      },
      async play() {
        await options.play?.(this.srcObject);
      },
    };
  }
  const get = (id) => {
    if (!elements.has(id)) elements.set(id, element(id));
    return elements.get(id);
  };
  const h = (tag, all, ...children) => {
    const { style: _, ...props } = all || {};
    const localName = tag.split(/[.#]/)[0];
    const node = element(tag, children.flat().filter(Boolean));
    return Object.assign(node, { localName }, props);
  };
  const stream = {
    getAudioTracks: () => [{ onended: null }],
    getTracks: () => [],
  };
  const sandbox = {
    window: new EventTarget(),
    ...options.synthesis,
    document: Object.assign(new EventTarget(), {
      hidden: false,
      getElementById: get,
      querySelector: () => null,
      querySelectorAll: () => options.playing || [],
      createElement: (tag) =>
        tag === "video" && options.video ? options.video : element(tag),
    }),
    screen: options.screen || { availHeight: 900 },
    getComputedStyle: () => ({ font: "14px sans-serif" }),
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    performance: { now: () => Date.now() },
    ResizeObserver: class {
      observe() {}
    },
    navigator: {
      mediaDevices: {
        getUserMedia: options.getUserMedia || (async () => stream),
        getDisplayMedia: options.getDisplayMedia || (async () => stream),
      },
    },
    AudioContext: class {
      audioWorklet = { addModule: async () => {} };
      destination = {};
      createMediaStreamSource() {
        return { connect: () => ({ connect: () => ({}) }) };
      }
      async resume() {}
      async close() {}
    },
    AudioWorkletNode: class {
      port = {};
      constructor() {
        processors.push(this);
      }
    },
    Wave: class {
      start() {}
      stop() {}
      set() {}
    },
    loudness: () => 0,
    draw: (name) => element(name),
    drawScreen: (_, video) => video.srcObject.name,
    h,
    btn: (kind, label, onclick) => h("button." + kind, { onclick }, label),
    two: (...buttons) => h(".two", null, ...buttons),
    reason: (error) => error.message,
    sky: {
      send: (name, ...args) => name !== "resize" && sent.push([name, ...args]),
      invoke:
        options.invoke ||
        (async (name) =>
          name === "voice" ? { rate: 24000, capture: false } : {}),
      on: (name, fn) => {
        if (name === "ui") {
          const previous = emit;
          emit = (...args) => {
            const result = previous?.(...args);
            return Promise.all([result, fn(...args)]);
          };
        }
      },
    },
    tr: (text, values) => translate("en", text, values),
    closeSettings() {},
    openSettings() {
      sandbox.closeSheet();
    },
  };
  const source = fs.readFileSync(path.join(__dirname, "../app/bar.js"), "utf8");
  vm.runInNewContext(source, sandbox, { filename: "bar.js" });
  if (options.settings) {
    get("bar").addEventListener = () => {};
    const file = path.join(__dirname, "../app/settings.js");
    vm.runInContext(fs.readFileSync(file, "utf8"), sandbox);
    // Drawing a page needs everything in it. Opening one is enough here.
    vm.runInContext("go = (next) => (page = next)", sandbox);
  }
  if (options.platform) {
    sandbox.platform = options.platform;
    vm.runInContext("prefs = { platform }", sandbox);
  }
  if (options.prefs) {
    sandbox.saved = options.prefs;
    vm.runInContext("prefs = saved; settled = true", sandbox);
  }
  const text = (node) =>
    typeof node === "string"
      ? node
      : node.textContent + node.children.map(text).join("");
  return {
    get,
    sent,
    processors,
    document: sandbox.document,
    active: () => sandbox.document.activeElement,
    text: (id) => text(get(id)),
    // The two buttons under a message.
    buttons: () => get("sheet").children.at(-1).children,
    ui: (name, data) => emit(name, data),
    key: (event) => sandbox.document.onkeydown(event),
    submit: (isTrusted = true) =>
      get("command").onsubmit({ isTrusted, preventDefault() {} }),
    // What a key or an input method puts into the field.
    type(value) {
      get("prompt").value = value;
      get("prompt").oninput();
    },
  };
}

// Every browser boundary is fake; in particular, no system voice is queried or played.
function readingBar(t, overrides = {}) {
  const trace = [];
  let session = 9;
  const local = { name: "Installed", lang: "en-US", localService: true };
  const online = { name: "Online", localService: false, default: true };
  const synth = {
    getVoices: () => overrides.voices || [online, local],
    speak: (u) => trace.push(["speak", u]),
    cancel: () => trace.push(["cancel"]),
  };
  const track = { stop: () => trace.push(["mic off"]) };
  const playing = [];
  const bar = loadBar({
    settings: true,
    synthesis: {
      speechSynthesis: synth,
      SpeechSynthesisUtterance: class {
        constructor(text) {
          this.text = text;
        }
      },
    },
    playing,
    video: overrides.video,
    getDisplayMedia: async () => screenStream("synthetic monitor"),
    prefs: {
      spokenAnswers: true,
      sound: true,
      voice: true,
      hears: "here",
      language: "en",
      ...overrides.prefs,
    },
    async getUserMedia() {
      trace.push(["mic on"]);
      const mic = { getTracks: () => [track], getAudioTracks: () => [track] };
      return overrides.getUserMedia ? overrides.getUserMedia(mic) : mic;
    },
    invoke: (name) =>
      name === "voice"
        ? Promise.resolve({
            capture: !!overrides.video,
            rate: 16000,
            voiceSession: ++session,
          })
        : new Promise(() => {}),
  });
  t.after(() => bar.ui("reset"));
  const handoff = (voiceSession = 10, text = "**Sample** answer") =>
    bar.ui("end", { kind: "reply", text, voiceSession });
  const answer = async (id = 10, text) => {
    await handoff(id, text);
    await bar.ui("readAnswer", id);
  };
  return { ...bar, answer, handoff, trace, synth, local, playing };
}

test("a parked reply releases capture and drops queued PCM before the compositor returns", async (t) => {
  for (const action of [
    "show",
    "reset",
    "stop",
    "listen",
    "muted",
    "media",
    "still hidden",
  ]) {
    const b = readingBar(t);
    await b.submit();
    b.document.hidden = true;
    await b.handoff();
    assert.deepEqual(b.trace, [["mic on"], ["mic off"]]);
    assert.ok(
      !b.sent.some(([name]) => name === "answerSpeechEnded"),
      "a parked reply awaits its own restore",
    );
    b.processors[0].port.onmessage({ data: new ArrayBuffer(640) });
    assert.ok(!b.sent.some(([name]) => name === "audio"));
    await b.ui("busy", false);
    await b.ui("release");
    if (action === "stop") b.get("stop").onclick();
    if (["listen", "reset"].includes(action)) await b.ui(action);
    if (action === "muted")
      await b.ui("prefs", { voice: true, spokenAnswers: true, sound: false });
    if (action === "media") b.playing.push({ paused: false, ended: false });
    b.document.hidden = action === "still hidden";
    await b.ui("readAnswer", 10);
    await b.ui("readAnswer", 10);
    assert.equal(
      b.trace.filter(([n]) => n === "speak").length,
      action === "show" ? 1 : 0,
      action,
    );
    assert.equal(
      b.trace.filter(([n]) => n === "mic on").length,
      action === "listen" ? 2 : 1,
      action,
    );
    if (action === "show") b.trace.at(-1)[1].onend();
    assert.equal(b.get("stop").hidden, action !== "listen");
  }
});

test("only a final spoken reply releases the microphone and uses an explicit local voice", async (t) => {
  const b = readingBar(t);
  await b.submit();
  await b.ui("answering", "draft");
  await b.ui("end", { kind: "reply", text: "Typed answer" });
  await b.answer(9, "Old microphone");
  assert.deepEqual(b.trace, [["mic on"]]);
  await b.answer();
  await b.ui("busy", false);
  await b.ui("release"); // Normal main-process completion follows the handoff with both messages.
  assert.deepEqual(
    b.trace.map(([event]) => event),
    ["mic on", "mic off", "speak"],
  );
  const u = b.trace.at(-1)[1];
  assert.equal(u.voice, b.local);
  assert.equal(u.text, "Sample answer");
  b.processors[0].port.onmessage({ data: new ArrayBuffer(640) });
  assert.ok(!b.sent.some(([name]) => name === "audio"));
  assert.equal(b.get("stop").hidden, false);
  assert.equal(b.get("wave").hidden, true);
  await b.answer(10, "Duplicate delivery");
  assert.equal(b.get("stop").hidden, false);
  assert.match(b.text("sheet"), /Sample answer/);
  u.onend();
  assert.equal(b.get("stop").hidden, true);
  assert.match(b.text("sheet"), /Sample answer/);
  await b.answer(10, "Repeated result");
  assert.deepEqual(
    b.trace.map(([event]) => event),
    ["mic on", "mic off", "speak"],
  );
});

test("an explicit voice restart cancels playback before opening one mic and ignores late callbacks", async (t) => {
  const b = readingBar(t);
  await b.submit();
  await b.answer();
  const old = b.trace.at(-1)[1];
  await b.ui("listen");
  assert.deepEqual(
    b.trace.map(([e]) => e),
    ["mic on", "mic off", "speak", "cancel", "mic on"],
  );
  await b.answer(10, "Old answer");
  old.onend?.();
  assert.equal(b.get("wave").hidden, false);
  await b.answer(11, "New answer");
  old.onerror?.();
  assert.equal(b.trace.at(-1)[1].text, "New answer");
  assert.equal(b.get("stop").hidden, false);
  b.trace.at(-1)[1].onerror();
  assert.equal(b.get("stop").hidden, true);
  assert.equal(b.trace.filter(([e]) => e === "mic on").length, 2);
});

test("desktop sessions release their muted capture monitor before reading aloud", async (t) => {
  const monitor = { async play() {}, paused: false, ended: false };
  const b = readingBar(t, { video: monitor });
  await b.submit();
  const screen = monitor.srcObject;
  assert.ok(screen && monitor.muted);
  await b.answer();
  assert.equal(b.trace.at(-1)[0], "speak");
  assert.equal(monitor.srcObject, null);
  assert.equal(screen.track.stops, 1);
});

test("a canceled but unresolved microphone permission cannot open over a newer answer", async (t) => {
  let opens = 0;
  const requested = Promise.withResolvers(),
    permission = Promise.withResolvers();
  const b = readingBar(t, {
    async getUserMedia(mic) {
      if (++opens === 1) {
        requested.resolve();
        await permission.promise;
      }
      return mic;
    },
  });
  const first = b.submit();
  await requested.promise;
  await b.ui("reset");
  await b.submit();
  await b.answer(11);
  permission.resolve();
  await first;
  assert.match(b.text("sheet"), /Sample answer/);
  assert.deepEqual(
    b.trace.map(([e]) => e),
    ["mic on", "mic on", "mic off", "mic off"],
  );
});

test("a slow OS cancellation never opens a microphone over speech or later by itself", async (t) => {
  const b = readingBar(t);
  await b.submit();
  await b.answer();
  b.synth.speaking = true;
  await b.ui("listen");
  assert.deepEqual(
    b.trace.map(([e]) => e),
    ["mic on", "mic off", "speak", "cancel"],
  );
  b.synth.speaking = false;
  await b.ui("opened");
  assert.equal(b.get("stop").hidden, true);
  await b.submit();
  assert.equal(b.trace.at(-1)[0], "mic on");
});

test("the first key interrupts read-aloud and starts a typed follow-up without a mic", async (t) => {
  const b = readingBar(t);
  await b.submit();
  await b.answer();
  b.key({ key: "H", target: b.get("stop"), preventDefault() {} });
  assert.equal(b.get("prompt").value, "H");
  assert.equal(b.get("stop").hidden, true);
  await b.submit();
  assert.deepEqual(b.sent.at(-1), ["command", "H"]);
  assert.deepEqual(
    b.trace.map(([e]) => e),
    ["mic on", "mic off", "speak", "cancel"],
  );
});

test("an installed voice that refuses a reply leaves readable text and does not retry", async (t) => {
  const b = readingBar(t);
  await b.submit();
  b.synth.speak = () => {
    throw Error("Speech unavailable");
  };
  await b.answer();
  assert.equal(b.get("stop").hidden, true);
  assert.match(b.text("sheet"), /Sample answer/);
  assert.match(b.text("sheet"), /couldn’t read this answer/i);
  assert.deepEqual(b.trace, [["mic on"], ["mic off"]]);
  assert.deepEqual(b.sent.at(-1), ["answerSpeechEnded", 10]);
});

test("no local voice, muted sound, disabled speech, competing media and hidden pages stay text only", async (t) => {
  for (const args of [
    { voices: [] },
    { voices: [{ localService: false }, { localService: "true" }] },
    { prefs: { sound: false } },
    { prefs: { spokenAnswers: false } },
    { prefs: { spokenAnswers: undefined } },
    { prefs: { spokenAnswers: "true" } },
    { media: true },
    { hidden: true },
  ]) {
    const b = readingBar(t, args);
    await b.submit();
    if (args.media) b.playing.push({ paused: false, ended: false });
    b.document.hidden = !!args.hidden;
    await b.answer();
    // Main has already ended capture for this numbered handoff, even if the
    // renderer subsequently discovers playback isn't possible.
    assert.deepEqual(b.trace, [["mic on"], ["mic off"]]);
    assert.match(b.text("sheet"), /Sample answer/);
    if (args.voices)
      assert.match(b.text("sheet"), /No local voice is available/);
    await b.ui("reset");
  }
});

test("starting local transcription loads the voice list without queuing a stale reply", async (t) => {
  const b = readingBar(t);
  let loaded = false;
  b.synth.getVoices = () => {
    if (loaded) return [b.local];
    loaded = true;
    return []; // The first enumeration starts Chromium's asynchronous lookup.
  };
  await b.submit();
  assert.ok(loaded);
  assert.deepEqual(b.trace, [["mic on"]]);
  await b.answer();
  assert.equal(b.trace.at(-1)[1].voice, b.local);
});

test("a speaking reply stops on user, window and media events and never restarts capture", async (t) => {
  for (const interrupt of [
    (b) => b.key({ key: "Escape" }),
    (b) => b.get("stop").onclick(),
    (b) => b.ui("reset"),
    (b) => b.ui("cancel"),
    (b) => b.ui("quietAppearance"),
    (b) => b.ui("prefs", { spokenAnswers: false, sound: true }),
    (b) => b.ui("prefs", { spokenAnswers: "true", sound: true, voice: true }),
    (b) => b.ui("prefs", { spokenAnswers: true, sound: false }),
    (b) => {
      b.document.hidden = true;
      b.document.dispatchEvent(new Event("visibilitychange"));
    },
    (b) => b.document.dispatchEvent(new Event("play")),
  ]) {
    const b = readingBar(t);
    await b.submit();
    await b.answer();
    const u = b.trace.find(([event]) => event === "speak")?.[1];
    assert.ok(u);
    await interrupt(b);
    assert.deepEqual(
      b.trace.map(([event]) => event),
      ["mic on", "mic off", "speak", "cancel"],
    );
    u.onend?.(); // The OS can deliver this after cancel or a later start.
    assert.equal(b.get("stop").hidden, true);
  }
});

test("a synthetic submit cannot propose a remembered instruction", async () => {
  const { get, type, submit, sent } = loadBar();
  type("remember Use metric units.");
  await submit(false);
  assert.deepEqual(sent, []);
  await submit();
  assert.deepEqual(sent, [["command", "remember Use metric units."]]);
  assert.equal(get("prompt").value, "");
});

test("typing a private line ends live input even when the bar is idle between replies", async (t) => {
  const bar = loadBar();
  t.after(() => bar.ui("reset"));
  await bar.submit();
  await bar.ui("end", { kind: "note", text: "Sample" });
  bar.type("remember Private example");
  assert.deepEqual(bar.sent, [["stop"]]);
  bar.processors[0].port.onmessage({ data: new ArrayBuffer(960) });
  assert.deepEqual(bar.sent, [["stop"]]);
});

test("one click dismisses a completed reply and leaves the next question usable", async () => {
  const { ui, get, text, sent, submit } = loadBar();
  await ui("end", { kind: "reply", text: "Over budget." });
  const close = get("close-reply");
  assert.equal(close.hidden, false);
  assert.equal(close.getAttribute("aria-label"), "Close");
  assert.equal(get("stop").hidden, true);
  close.onclick();
  assert.equal(get("sheet").hidden, true);
  assert.equal(text("sheet"), "");
  assert.equal(close.hidden, true);
  assert.deepEqual(sent, [["hide"]]);
  await ui("opened");
  get("prompt").value = "What was the total?";
  await submit();
  assert.deepEqual(sent, [["hide"], ["command", "What was the total?"]]);
});

test("reply dismissal never replaces Stop or acts on a newer sheet", async () => {
  const { ui, get, sent } = loadBar();
  const close = get("close-reply");
  await ui("busy", true);
  await ui("answering", "Over");
  assert.equal(close.hidden, true);
  await ui("end", { kind: "reply", text: "Over budget." });
  assert.equal(close.hidden, true);
  assert.equal(get("stop").hidden, false);
  await ui("busy", false);
  assert.equal(close.hidden, false);
  await ui("review", true);
  assert.equal(close.hidden, true);
  assert.equal(get("stop").hidden, false);
  close.onclick();
  assert.deepEqual(sent, []);
});

test("the saved control mode stays visible with a draft, at keyboard focus and during work", async () => {
  const bar = loadBar({ settings: true, invoke: () => new Promise(() => {}) });
  for (const [value, name] of [
    [undefined, "Drive"],
    ["guide", "Guide"],
    ["dry-run", "Dry run"],
  ]) {
    await bar.ui("prefs", { controlMode: value, language: "auto" });
    await bar.ui("end", { kind: "missed" });
    const label = bar.get("control-mode");
    assert.equal(label.textContent, "Mode: " + name);
    assert.equal(label.hidden, false);
    bar.type("");
    assert.equal(bar.get("bar").style.width, "240px");
    bar.type("Unsent draft");
    assert.equal(bar.get("bar").style.width, "320px");
    bar.get("gear").onfocus();
    await bar.ui("status", "Reading");
    assert.equal(label.textContent, "Mode: " + name);
    assert.equal(label.hidden, false);
    assert.equal(bar.get("words").textContent, "Reading");
    assert.equal(bar.get("prompt").value, "Unsent draft");
    assert.equal(bar.get("stop").hidden, false);
    bar.get("stop").onclick();
  }
  assert.deepEqual(bar.sent, [["stop"], ["stop"], ["stop"]]);
});

test("long pages follow the available height even while already open", async () => {
  const screen = Object.assign(new EventTarget(), { availHeight: 1416 });
  const { get, ui } = loadBar({ screen });
  // The renderer smoke test checks how CSS divides this space between the
  // command and each page, including Back before a resize callback.
  const room = () => get("bar").style["--room"];
  assert.equal(room(), "1392px");
  // A window can move before its next page opens, without a change event.
  screen.availHeight = 876;
  await ui("reset");
  assert.equal(room(), "852px");
  get("settings").hidden = false;
  screen.availHeight = 320;
  screen.dispatchEvent(new Event("change"));
  assert.equal(room(), "296px");
  get("bar").classList.toggle("paged", true);
  screen.availHeight = 260;
  screen.dispatchEvent(new Event("change"));
  assert.equal(room(), "236px");
  get("bar").classList.toggle("paged", false);
  screen.availHeight = 120;
  screen.dispatchEvent(new Event("change"));
  assert.equal(room(), "160px");
  screen.availHeight = 1416;
  get("bar").classList.toggle("paged", true);
  screen.dispatchEvent(new Event("change"));
  assert.equal(room(), "1392px");
});

test("workflow review stays editable until the user submits or discards", async () => {
  const { active, get, key, processors, sent, submit, ui } = loadBar();
  const prompt = get("prompt");
  await ui("lesson", { count: 0 });
  assert.match(prompt.placeholder, /Learning · 0\/8/);
  assert.equal(get("stop").hidden, false);
  assert.equal(get("go").hidden, true);
  await submit();
  await ui("listen");
  assert.equal(processors.length, 0);
  prompt.value = "scroll down";
  await submit();
  assert.equal(prompt.value, "");
  await ui("lesson", { count: 1 });
  assert.match(prompt.placeholder, /Learning · 1\/8/);
  const draft = 'save workflow travel ["scroll down 600"]';
  await ui("end", { kind: "reply", text: "Review the steps" });
  await ui("lesson", { editor: 2, draft });
  assert.equal(active(), prompt);
  assert.equal(prompt.value, draft);
  assert.equal(get("go").title, "Send");
  assert.equal(get("stop").hidden, false);
  let prevented = false;
  key({
    key: "Enter",
    target: prompt,
    repeat: true,
    preventDefault: () => (prevented = true),
  });
  assert(prevented);
  assert.deepEqual(sent, [["command", "scroll down"]]);
  prompt.value = "x";
  prompt.oninput();
  await submit();
  assert.deepEqual(sent, [
    ["command", "scroll down"],
    ["command", "x", 2],
  ]);
  await ui("end", { kind: "reply", text: "Check your steps" });
  assert.equal(prompt.value, "x");
  key({ key: "Escape" });
  assert.deepEqual(sent.at(-1), ["stop"]);
  await ui("lesson", null);
  assert.equal(prompt.value, "");
  assert.equal(get("sheet").hidden, true);
  assert.equal(get("stop").hidden, true);
  assert.equal(get("go").title, "Start listening");
  assert.equal(processors.length, 0);
});

for (const [id, name] of [
  ["prompt", "the prompt"],
  ["go", "the Send button"],
])
  test(`holding Enter on ${name} submits once and leaves voice alone`, async (t) => {
    const { get, key, submit, sent, processors, ui } = loadBar();
    t.after(() => ui("reset"));
    const target = get(id);
    const enter = async (repeat) => {
      let prevented = false;
      key({
        target,
        key: "Enter",
        repeat,
        preventDefault: () => (prevented = true),
      });
      if (!prevented) await submit();
    };
    get("prompt").value = "scroll down";
    get("prompt").oninput();
    assert.equal(get("go").title, "Send");
    await enter(false);
    assert.equal(get("go").title, "Start listening");
    await enter(true);
    assert.deepEqual(sent, [["command", "scroll down"]]);
    assert.equal(processors.length, 0);

    // A fresh Enter on the empty prompt starts listening. Holding it
    // should not immediately stop listening again.
    await enter(false);
    await enter(true);
    assert.equal(processors.length, 1);
    assert.deepEqual(sent, [["command", "scroll down"]]);
  });

test("Enter repeat handling leaves composition, editing and Stop alone", () => {
  const { key, get } = loadBar();
  for (const event of [
    { target: get("prompt"), key: "Enter", isComposing: true },
    { target: get("prompt"), key: "ArrowDown" },
    { target: get("stop"), key: "Enter" },
    { target: get("carry"), key: "Enter" },
    { target: get("gear"), key: "Enter" },
  ])
    key({ ...event, repeat: true, preventDefault: assert.fail });
});

test("practice is announced and reachable by Tab without submitting a command", async () => {
  const { ui, get, sent, key, text, active } = loadBar();
  const input = get("prompt");
  const tab = (target, options) => {
    let prevented = false;
    key({
      key: "Tab",
      target,
      preventDefault: () => (prevented = true),
      ...options,
    });
    return prevented;
  };
  get("go").hidden = true; // Continue without voice.
  const gear = get("gear");
  assert.equal(tab(gear), false);
  await ui("practice", {
    title: "Type “Turn on dark mode”",
    text: "This is practice.",
    button: "Skip",
  });
  assert.match(
    text("live"),
    /Turn on dark mode.*This is practice.*Shift\+Tab.*Skip/,
  );
  assert.equal(input.getAttribute("aria-description"), text("live"));
  assert.equal(tab(input), false);
  assert.equal(tab(gear, { altKey: true }), false);
  get("settings").hidden = false;
  assert.equal(tab(gear), false);
  get("settings").hidden = true;
  assert.equal(tab(gear), true);
  assert.equal(tab(input, { shiftKey: true }), true);
  await ui("focus", "last");
  assert.equal(active(), gear);
  get("go").hidden = false;
  assert.equal(tab(gear), false);
  assert.equal(tab(get("go")), true);
  assert.deepEqual(sent, [
    ["next", "practice"],
    ["next", "practice:last"],
    ["next", "practice"],
  ]);
  await ui("practice", null);
  assert.equal(tab(get("go")), false);
  assert.equal(input.getAttribute("aria-description"), undefined);
  assert.equal(text("live"), "");
});

test("Tab leaves Stop and the keyboard alone during a voice request", async () => {
  const { ui, get, key, active, sent, submit } = loadBar();
  await ui("practice", {
    title: "Try a request",
    text: "Sample",
    button: "Skip",
  });
  await submit();
  const stop = get("stop");
  stop.focus();
  for (const target of [stop, get("go"), get("prompt")])
    key({
      key: "Tab",
      target,
      shiftKey: target === get("prompt"),
      preventDefault: assert.fail,
    });
  assert.equal(active(), stop);
  assert.equal(stop.hidden, false);
  assert.deepEqual(sent, []);
  await ui("reset");
});

test("leaving an update notice settles just that check, once", async () => {
  const { ui, sent, key, buttons, submit, get } = loadBar();
  const notice = (id) =>
    ui("end", {
      kind: "notice",
      notice: {
        title: "New version",
        text: "Open the release page on GitHub?",
        updateRequest: id,
        left: { label: "Later", act: "dismiss" },
        right: { label: "View release", act: "update" },
      },
    });
  await notice(1);
  await ui("open", "main");
  await ui("open", "main");
  assert.deepEqual(sent.splice(0), [["next", "dismiss", 1]]);
  await notice(2);
  const stale = buttons()[1];
  await notice(3);
  stale.onclick({ isTrusted: true });
  buttons()[1].onclick({ isTrusted: false });
  assert.equal(get("sheet").hidden, false);
  buttons()[1].onclick({ isTrusted: true });
  assert.deepEqual(sent.splice(0), [
    ["next", "dismiss", 2],
    ["next", "update", 3],
  ]);
  await notice(4);
  key({ key: "Escape", preventDefault() {} });
  await notice(5);
  get("prompt").value = "sample";
  await submit();
  assert.deepEqual(sent, [
    ["next", "dismiss", 4],
    ["next", "dismiss", 5],
    ["command", "sample"],
  ]);
});

test("hiding a focused update notice acts as Later; a tray recheck shows a fresh offer", async () => {
  const view = loadBar();
  const opens = [],
    requests = [];
  let visible = true,
    focused = true,
    restored = 0;
  const bar = {
    isDestroyed: () => false,
    isVisible: () => visible,
    isFocused: () => focused,
    hide: () => {
      focused = visible = false;
    },
    showInactive: () => {
      visible = true;
    },
  };
  const context = vm.createContext({
    Updates: require("../app/updates").Updates,
    app: { getVersion: () => "1.0.0" },
    tr: (s, v) => translate("en", s, v),
    shell: { openExternal: (url) => opens.push(url) },
    bar,
    mac: true,
    guard: { signal: {} },
    setup: null,
    lastApp: { restore: async () => restored++ },
    updateSequence: 0,
    confirmUpdate: null,
    open: () => {
      focused = visible = true;
    },
    show: ({ listen }) => {
      assert.equal(listen, false);
      focused = visible = true;
    },
    end: (kind, notice) => view.ui("end", { kind, notice }),
    refreshSettings() {},
    stop: () => view.ui("reset"),
    ui: view.ui,
  });
  // Run only the real update wiring and shortcut in Node, never the desktop bootstrap.
  const main = fs.readFileSync(require.resolve("../app/main"), "utf8");
  const code = (pattern) => vm.runInContext(main.match(pattern)[0], context);
  code(/^const updates = [\s\S]*?^}\);/m);
  const updates = vm.runInContext("updates", context);
  Object.assign(updates, {
    platform: "darwin",
    arch: "arm64",
    request: (url) => {
      requests.push(url);
      return Response.json([
        {
          tag_name: "v2.0.0",
          assets: [
            { name: "Parachute-2.0.0-mac-arm64.dmg", state: "uploaded" },
          ],
        },
      ]);
    },
  });
  code(/^function hideBar\([\s\S]*?^}/m);
  code(/^function checkForUpdates\([\s\S]*?^}/m);
  code(/^function choose\([\s\S]*?^}/m);
  code(/const toggle = \(\) => \{[\s\S]*?\n    };/);
  const toggle = vm.runInContext("toggle", context);
  const first = context.choose("updates");
  await new Promise(setImmediate);
  const old = view.buttons()[1];
  focused = false;
  const capture = new (require("../app/visibility").Visibility)(bar);
  assert.ok(capture.park());
  capture.restore();
  toggle(); // A shortcut from another app brings the bar forward instead of hiding it.
  assert.ok(visible && focused && !view.get("sheet").hidden);
  assert.equal(restored, 0);
  toggle();
  assert.equal(visible, false);
  assert.equal(restored, 1);
  assert.equal(view.get("sheet").hidden, true);
  await first;
  const again = context.choose("updates");
  await new Promise(setImmediate);
  assert.equal(requests.length, 2);
  await view.ui("dismissUpdate", 1); // A late dismissal cannot close the new notice.
  assert.ok(visible && focused && !view.get("sheet").hidden);
  old.onclick({ isTrusted: true });
  assert.ok(!view.sent.some((message) => message[1] === "update"));
  assert.deepEqual(opens, []);
  view.buttons()[1].onclick({ isTrusted: true });
  const [, action, id] = view.sent.at(-1);
  assert.deepEqual([action, id], ["update", 2]);
  context.confirmUpdate(action === "update");
  await again;
  assert.deepEqual(opens, [
    "https://github.com/stefanoromang/parachute/releases/latest",
  ]);
  context.hideBar(false); // --stop must not switch foreground apps on a Mac.
  assert.equal(restored, 1);
});

test("spoken words show in the bar and never land in the typed draft", async () => {
  const { get, sent, ui, submit } = loadBar();
  await submit();
  assert.equal(get("wave").hidden, false);
  assert.equal(get("stop").hidden, false);
  await ui("partial", "open calculator");
  assert.equal(get("words").textContent, "open calculator");
  assert.equal(get("prompt").value, "");
  await submit();
  assert.deepEqual(sent, [["stop"]]);
  await ui("reset");
  assert.equal(get("words").hidden, true);
  assert.equal(get("prompt").hidden, false);
});

test("a typed draft survives a voice session and submits as typed", async () => {
  const { get, sent, ui, submit } = loadBar();
  await submit();
  get("prompt").value = "my draft";
  await ui("partial", "click save");
  assert.equal(get("words").textContent, "click save");
  // A preview can turn out to be nothing.
  await ui("partial", "");
  assert.equal(get("words").hidden, true);
  await ui("reset");
  assert.equal(get("prompt").value, "my draft");
  await submit();
  assert.deepEqual(sent, [["command", "my draft"]]);
  assert.equal(get("prompt").value, "");
});

test("the bar waits while a question is open, whatever else arrives", async () => {
  const { get, ui, sent } = loadBar();
  await ui("busy", true);
  await ui("status", "Clicking");
  await ui("review", true);
  await ui("status", "Typing");
  assert.equal(get("words").textContent, "Waiting for you");
  assert.equal(get("stop").hidden, false);
  await ui("review", false);
  await ui("status", "Typing");
  assert.equal(get("words").textContent, "Typing");
  await ui("busy", false);
  assert.equal(get("prompt").hidden, false);
  // Nothing the bar can send answers the question.
  assert.deepEqual(sent, []);
});

test("a message names its way out and the bar only reports which button it was", async () => {
  const { get, ui, sent, buttons, text } = loadBar();
  await ui("end", {
    kind: "notice",
    offerId: 42,
    notice: {
      title: "Not sent",
      text: "Everything is still as it was.",
      left: { label: "Discard", act: "dismiss" },
      right: { label: "Try again", act: "carry" },
    },
  });
  assert.equal(get("sheet").hidden, false);
  assert.match(text("sheet"), /Not sent.*DiscardTry again/);
  buttons()[1].onclick();
  assert.equal(get("sheet").hidden, true);
  assert.deepEqual(sent, [["next", "carry", 42]]);
});

test("a reply is shown as text, with only bold, lists and web addresses formatted", async () => {
  const { get, ui } = loadBar();
  await ui("end", {
    kind: "reply",
    text: "**Over** by 142\n- <img src=x onerror=alert(1)>\n- https://example.com/a.\nhttp://example.com",
  });
  const [reply] = get("sheet").children;
  const [first, list, last] = reply.children;
  assert.equal(first.children[0].localName, "b");
  assert.equal(list.localName, "ul");
  assert.deepEqual(
    [...list.children[0].children],
    ["<img src=x onerror=alert(1)>"],
  );
  assert.equal(list.children[1].children[0].localName, "a");
  assert.equal(list.children[1].children[1], ".");
  assert.deepEqual([...last.children], ["http://example.com"]);
});

test("typing pause task after takeover submits to the bar; the parked result keeps Stop available", async () => {
  const { get, ui, type, submit, sent } = loadBar({ prefs: { voice: false } });
  await ui("end", {
    kind: "paused",
    text: "Paused. You took over.",
    offerId: 73,
  });
  type("pause task");
  await submit();
  assert.deepEqual(sent.splice(0), [["command", "pause task"]]);
  await ui("reset");
  await ui("end", { kind: "reply", text: "Task paused.", canStop: true });
  assert.equal(get("stop").hidden, false);
  get("stop").onclick();
  assert.deepEqual(sent, [["stop"]]);
  assert.equal(get("sheet").hidden, true);
});

test("steps in a reply keep their numbers across blank lines and bullets", async () => {
  const { get, ui } = loadBar();
  for (const [text, expected] of [
    ["1. Open\n\n2. Choose\n\n3. Save", ["ol 1", "ol 2", "ol 3"]],
    ["1. Open\n   - Dock\n2. Choose\n3. Save", ["ol 1", "ul", "ol 2"]],
    ["24. Dezember ist ein Donnerstag.", ["ol 24"]],
    ["2026. That was the year.", ["p"]],
  ]) {
    await ui("end", { kind: "reply", text });
    const [reply] = get("sheet").children;
    assert.deepEqual(
      [...reply.children].map(({ localName, start }) =>
        [localName, start].filter(Boolean).join(" "),
      ),
      expected,
    );
  }
});

test("a screen reader hears a reply without its marks, and its name", async () => {
  const { get, ui, text } = loadBar();
  await ui("end", {
    kind: "reply",
    text: "## Today\n\n**Three** things are open, 2 ** 3 and #4.\n\n1. First\n2. **Second**",
  });
  assert.equal(
    text("live"),
    "Today\n\nThree things are open, 2 ** 3 and #4.\n\n1. First\n2. Second",
  );
  const [reply] = get("sheet").children;
  assert.equal(reply.role, "region");
  assert.equal(reply["aria-label"], "Answer");
});

test("obsolete download messages never replace what the bar is showing", async () => {
  const { ui, text } = loadBar();
  await ui("end", { kind: "reply", text: "Here it is" });
  for (const percent of [0, 80])
    await ui("update", { title: "Old download", text: "", percent });
  assert.equal(text("sheet"), "Here it is");
});

test("old daily and restart offers cannot reappear in the idle bar", async () => {
  const { get, ui, sent } = loadBar({ prefs: {} });
  for (const data of [
    { title: "Daily updates", seen: "daily:on" },
    {
      title: "Restart to update",
      close: "update:later",
      right: { label: "Restart", act: "update:restart" },
    },
  ]) {
    await ui("offer", data);
    assert.equal(get("sheet").hidden, true);
    assert.deepEqual(sent, []);
  }
  await ui("offer", { title: "Parachute asks less now", seen: "asks:seen" });
  assert.equal(get("sheet").hidden, false);
  assert.deepEqual(sent, [["next", "asks:seen"]]);
});

test("voice stops if a microphone opens but never delivers audio", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const permission = Promise.withResolvers();
  const requested = Promise.withResolvers();
  let stopped = 0;
  const track = { stop: () => stopped++ };
  const { submit, sent, ui, get } = loadBar({
    getUserMedia: () => {
      requested.resolve();
      return permission.promise;
    },
  });
  const opening = submit();
  await requested.promise;
  t.mock.timers.tick(10000);
  assert.equal(get("stop").hidden, false);
  assert.deepEqual(sent, []);
  permission.resolve({
    getTracks: () => [track],
    getAudioTracks: () => [track],
  });
  await opening;
  t.mock.timers.tick(5000);
  assert.deepEqual(sent, [["stop", "microphone"]]);
  await ui("reset");
  assert.equal(stopped, 1);
});

test("silent PCM keeps voice active until the audio stream stalls", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { submit, processors, sent, ui } = loadBar({
    invoke: async () => ({ rate: 16000, capture: false }),
  });
  await submit();
  const data = new ArrayBuffer(640);
  t.mock.timers.tick(4000);
  processors[0].port.onmessage({ data });
  t.mock.timers.tick(4999);
  assert.deepEqual(sent, [["audio", data]]);
  t.mock.timers.tick(1);
  assert.deepEqual(sent, [
    ["audio", data],
    ["stop", "microphone"],
  ]);
  await ui("reset");
  t.mock.timers.tick(10000);
  assert.equal(sent.length, 2);
});

test("only the current worklet can report audio or stop a restarted session", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { submit, processors, sent, ui } = loadBar();
  await submit();
  t.mock.timers.tick(3000);
  await ui("reset");
  await submit();
  const data = new ArrayBuffer(960);
  processors[0].onprocessorerror?.();
  processors[0].port.onmessage({ data });
  t.mock.timers.tick(2000);
  processors[1].port.onmessage({ data });
  assert.deepEqual(sent, [["audio", data]]);
  processors[1].onprocessorerror?.();
  processors[1].port.onmessage({ data });
  await ui("reset");
  assert.deepEqual(sent, [
    ["audio", data],
    ["stop", "microphone"],
  ]);
});

test("voice reports a lost track or mismatched PCM without forwarding it", async () => {
  for (const reason of ["ended", "wrongRate"]) {
    const track = { stop() {} };
    const { submit, processors, sent, ui } = loadBar({
      getUserMedia: async () => ({
        getTracks: () => [track],
        getAudioTracks: () => [track],
      }),
    });
    await submit();
    if (reason === "ended") track.onended();
    else processors[0].port.onmessage({ data: new ArrayBuffer(640) });
    await ui("reset");
    assert.deepEqual(sent, [["stop", "microphone"]]);
  }
});

test("only the current voice startup error reaches the bar after reset", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  for (const [next, shown] of [
    ["none", true],
    ["retry", false],
    ["typed", false],
    ["working", false],
  ]) {
    let starts = 0;
    const { get, sent, submit, ui } = loadBar({
      invoke: async (name) => {
        if (name !== "voice") return {};
        if (++starts === 1) throw Error("Failed to start");
        return { rate: 24000, capture: false };
      },
    });
    await submit();
    assert.deepEqual(sent, [["stop"]]);
    await ui("reset");
    if (next === "retry") await submit();
    if (next === "typed") {
      get("prompt").value = "List workflows";
      await submit();
    }
    if (next === "working") await ui("status", "Thinking");
    t.mock.timers.tick(60);
    assert.equal(get("sheet").dataset.kind === "notice", shown, next);
    await ui("reset");
  }
});

test("a microphone that can't be used gets words that help, once on opening", async () => {
  let refused = true;
  const track = { stop() {}, readyState: "live" };
  const { get, sent, submit, ui } = loadBar({
    prefs: {
      onboarded: true,
      configured: true,
      autoListen: true,
      permissions: { mic: "test" },
    },
    getUserMedia: async () => {
      if (refused)
        throw new DOMException("Requested device not found", "NotFoundError");
      return { getTracks: () => [track], getAudioTracks: () => [track] };
    },
  });
  const opened = async () => {
    sent.length = 0;
    await ui("opened");
    await new Promise(setImmediate);
    const stopped = sent.filter(([name]) => name === "stop");
    await ui("reset");
    // The browser's own words never show.
    assert.equal(get("sheet").hidden, true);
    return stopped;
  };
  // The main process knows what to say about "microphone".
  assert.deepEqual(await opened(), [["stop", "microphone"]]);
  assert.deepEqual(await opened(), [["stop"]]);
  // Somebody who asks to speak hears about it every time.
  sent.length = 0;
  await submit();
  assert.deepEqual(sent, [["stop", "microphone"]]);
  await ui("reset");
  // After it worked, a new problem is news again.
  refused = false;
  assert.deepEqual(await opened(), []);
  refused = true;
  assert.deepEqual(await opened(), [["stop", "microphone"]]);
});

test("the bar keeps setup's trial number with the microphone request", async () => {
  const requests = [];
  const { ui } = loadBar({
    invoke: async (name, ...args) => {
      if (name === "voice") requests.push(args);
    },
  });
  await ui("listen", 42);
  assert.deepEqual(requests, [[false, 42]]);
});

test("only a fresh press on the voice retry sheet echoes its ID all the way to microphone startup", async () => {
  const calls = [];
  const { ui, buttons, sent, submit, get } = loadBar({
    invoke: async (name, ...args) => {
      if (name === "voice") calls.push(args);
    },
  });
  const offer = {
    kind: "notice",
    offerId: 83,
    notice: {
      title: "Voice couldn’t start",
      left: { label: "Type instead", act: "dismiss" },
      right: { label: "Try again", act: "listen" },
    },
  };
  await ui("end", offer);
  const retired = buttons()[1];
  retired.onclick({ isTrusted: false });
  assert.deepEqual(sent, []);
  get("stop").onclick();
  retired.onclick({ isTrusted: true });
  assert.deepEqual(sent.splice(0), [["stop"]]);
  await ui("end", { ...offer, offerId: 84 });
  buttons()[1].onclick({ isTrusted: true });
  assert.deepEqual(sent.splice(0), [["next", "listen", 84]]);
  assert.deepEqual(calls, []);
  await ui("listen", { retry: 84 });
  assert.deepEqual(calls, [[false, undefined, 84]]);
  await ui("reset");
  await submit();
  assert.deepEqual(
    calls[1],
    [false, undefined],
    "a deliberate fresh microphone press has no retry token",
  );
});

for (const phase of ["connecting", "listening"])
  test("releasing the display keeps voice " + phase, async (t) => {
    const connecting = Promise.withResolvers();
    const track = { stop: t.mock.fn() };
    const screen = { stop: t.mock.fn() };
    const { sent, ui, submit, processors } = loadBar({
      invoke: (name) =>
        name === "voice" ? connecting.promise : Promise.resolve({}),
      getUserMedia: async () => ({
        getAudioTracks: () => [track],
        getTracks: () => [track],
      }),
      getDisplayMedia: async () => ({
        getVideoTracks: () => [screen],
        getTracks: () => [screen],
      }),
    });
    t.after(() => ui("reset"));
    const start = submit();
    if (phase === "connecting") await ui("release");
    connecting.resolve({ rate: 24000, capture: true });
    await start;
    if (phase === "listening") await ui("release");
    assert.equal(processors.length, 1);
    assert.equal(track.stop.mock.callCount(), 0);
    assert.equal(screen.stop.mock.callCount(), phase === "listening" ? 1 : 0);
    const data = new ArrayBuffer(960);
    processors[0].port.onmessage({ data });
    track.onended();
    assert.deepEqual(sent, [
      ["audio", data],
      ["stop", "microphone"],
    ]);
    assert.equal(track.stop.mock.callCount(), 1);
    assert.equal(screen.stop.mock.callCount(), 1);
  });

function screenStream(name) {
  const track = {
    stops: 0,
    stop() {
      this.stops++;
    },
  };
  return {
    name,
    track,
    getTracks: () => [track],
    getVideoTracks: () => [track],
  };
}

// A new JPEG can still contain an earlier video presentation.
async function movingMonitor(t, { surface = "monitor", advance = 20 } = {}) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const stream = screenStream("scroll");
  Object.assign(stream.track, {
    readyState: "live",
    getSettings: () => ({ displaySurface: surface }),
  });
  let count = 1,
    callback;
  const video = {
    async play() {},
    getVideoPlaybackQuality: () => ({ totalVideoFrames: count }),
    requestVideoFrameCallback(fn) {
      callback = fn;
      return 1;
    },
    cancelVideoFrameCallback() {
      callback = null;
    },
  };
  const { ui, sent } = loadBar({
    video,
    platform: "win32",
    getDisplayMedia: async () => stream,
  });
  const frame = (id, arg = "request") =>
    ui("media", { id, kind: "frame", arg });
  await frame(1, "listening");
  t.mock.timers.tick(1000);
  count += advance;
  await frame(2, "listening");
  assert.deepEqual(sent.splice(0), [
    ["result", 1, "scroll"],
    ["result", 2, "scroll"],
  ]);
  return {
    frame,
    ui,
    sent,
    stream,
    video,
    get callback() {
      return callback;
    },
  };
}

test("the first Live request after a scroll can see a badge behind a queued frame", async (t) => {
  const monitor = await movingMonitor(t);
  const { frame, ui, sent, stream } = monitor;
  await ui("cancel"); // Speech onset keeps the live share.
  const read = frame(3);
  await new Promise(setImmediate);
  assert.deepEqual(sent, []);
  monitor.callback(); // The first presentation still shows the scroll.
  assert.deepEqual(sent, []);
  stream.name = "badge";
  monitor.callback();
  await read;
  assert.deepEqual(sent.pop(), ["result", 3, "badge"]);
  assert.equal(monitor.callback, null);
  await frame(4);
  assert.deepEqual(sent.pop(), ["result", 4, "badge"]);
});

test("a retired video callback cannot block a post-scroll reply", async (t) => {
  const monitor = await movingMonitor(t);
  monitor.video.cancelVideoFrameCallback = () => {
    throw Error("Callback already gone");
  };
  const read = monitor.frame(3);
  await new Promise(setImmediate);
  t.mock.timers.tick(120);
  await read;
  assert.deepEqual(monitor.sent, [["result", 3, "scroll"]]);
  monitor.callback();
  assert.equal(monitor.sent.length, 1);
});

test("a window-only request rejects a monitor before joining a post-scroll wait", async (t) => {
  const monitor = await movingMonitor(t);
  const pending = monitor.frame(3);
  await new Promise(setImmediate);
  const late = monitor.callback;
  assert.equal(typeof late, "function");
  const restricted = monitor.ui("media", {
    id: 4,
    kind: "frame",
    arg: "request",
    windowOnly: true,
  });
  await new Promise(setImmediate);
  assert.equal(monitor.callback, null);
  late();
  await Promise.all([pending, restricted]);
  assert.equal(monitor.stream.track.stops, 1);
  assert.equal(monitor.sent.length, 2);
  const [old, current] = monitor.sent.sort((a, b) => a[1] - b[1]);
  assert.deepEqual(old, ["result", 3, null, "Cancelled"]);
  assert.deepEqual(current.slice(0, 3), ["result", 4, null]);
  assert.match(current[3], /use this window/);
});

test("a still monitor with no more presentations draws at 120 ms", async (t) => {
  const monitor = await movingMonitor(t);
  const { frame, sent, stream } = monitor;
  const read = frame(3);
  await new Promise(setImmediate);
  t.mock.timers.tick(119);
  assert.deepEqual(sent, []);
  stream.name = "settled";
  t.mock.timers.tick(1);
  await read;
  assert.deepEqual(sent, [["result", 3, "settled"]]);
  assert.equal(monitor.callback, null);
});

for (const action of ["cancel", "release", "reset", "replace", "mute"]) {
  test(action + " prevents delivery during a post-scroll wait", async (t) => {
    const monitor = await movingMonitor(t);
    const { frame, ui, sent, stream } = monitor;
    const reads = [frame(3), frame(4)];
    await new Promise(setImmediate);
    const late = monitor.callback;
    if (action === "replace")
      stream.getVideoTracks = () => [{ ...stream.track }];
    else if (action === "mute") stream.track.muted = true;
    else await ui(action);
    t.mock.timers.tick(120);
    await Promise.all(reads);
    late();
    assert.deepEqual(
      sent,
      [3, 4].map((id) => ["result", id, null, "Cancelled"]),
    );
    assert.equal(monitor.callback, null);
  });
}

for (const [label, options, prepare] of [
  ["quiet capture", { advance: 1 }],
  ["window capture", { surface: "window" }],
  ["expired hint", {}, (h, t) => t.mock.timers.tick(1501)],
  [
    "missing callbacks",
    {},
    (h) => {
      h.video.requestVideoFrameCallback = undefined;
    },
  ],
  ["ordinary capture", {}, (h) => h.frame(3, "ordinary")],
]) {
  test(label + " does not wait for a presentation", async (t) => {
    const h = await movingMonitor(t, options);
    await prepare?.(h, t);
    await h.frame(4);
    assert.deepEqual(h.sent.pop(), ["result", 4, "scroll"]);
    assert.equal(h.callback, undefined);
  });
}

test("a new frame never waits for a cancelled screen open", async () => {
  for (const reject of [true, false]) {
    const pending = Promise.withResolvers();
    const late = screenStream("late");
    const next = screenStream("next");
    let calls = 0;
    const { ui, sent } = loadBar({
      getDisplayMedia: async () => (++calls === 1 ? pending.promise : next),
    });
    const first = ui("media", { id: 1, kind: "frame" });
    await ui("cancel");
    const second = ui("media", { id: 2, kind: "frame" });
    assert.equal(calls, 2);
    await second;
    if (reject) pending.reject(Error("Failed to open"));
    else pending.resolve(late);
    await first;
    assert.equal(late.track.stops, reject ? 0 : 1);
    await ui("cancel");
    await ui("media", { id: 3, kind: "frame" });
    assert.equal(calls, 2);
    assert.deepEqual(sent, [
      ["result", 2, "next"],
      ["result", 1, null, "Cancelled"],
      ["result", 3, "next"],
    ]);
    assert.equal(next.track.stops, 0);
    await ui("reset");
    assert.equal(next.track.stops, 1);
  }
});

// Chromium keeps to a limit by dropping frames, even the last one before the
// screen goes still. The picture then showed the bar and the old window until
// something else moved, such as a blinking cursor.
test("the screen is shared without a frame limit, so its last change always arrives", async () => {
  let asked;
  const { ui } = loadBar({
    async getDisplayMedia(options) {
      asked = options;
      return screenStream("screen");
    },
  });
  await ui("media", { id: 1, kind: "frame" });
  assert.equal(asked.video, true);
  assert.equal(asked.audio, false);
});

test("Stop releases a late screen stream shared by two pending frames", async () => {
  const pending = Promise.withResolvers();
  const late = screenStream("late");
  let calls = 0;
  const { ui, sent } = loadBar({
    getDisplayMedia() {
      calls++;
      return pending.promise;
    },
  });
  const first = ui("media", { id: 1, kind: "frame" });
  const second = ui("media", { id: 2, kind: "frame" });
  await ui("reset");
  pending.resolve(late);
  await Promise.all([first, second]);
  assert.equal(calls, 1);
  assert.equal(late.track.stops, 1);
  assert.deepEqual(sent, [
    ["result", 1, null, "Cancelled"],
    ["result", 2, null, "Cancelled"],
  ]);
});

test("late playback cannot use or close a replacement screen", async () => {
  for (const event of ["cancel", "release", "reset"]) {
    const playing = Promise.withResolvers();
    const started = Promise.withResolvers();
    const old = screenStream("old");
    const next = screenStream("next");
    let calls = 0;
    const { ui, sent } = loadBar({
      getDisplayMedia: async () => (++calls === 1 ? old : next),
      play(screen) {
        if (screen === old) {
          started.resolve();
          return playing.promise;
        }
      },
    });
    const first = ui("media", { id: 1, kind: "frame" });
    await started.promise;
    await ui(event);
    assert.equal(old.track.stops, 1);
    await ui("media", { id: 2, kind: "frame" });
    if (event === "release") playing.reject(Error("Playback failed"));
    else playing.resolve();
    await first;
    old.track.onended();
    await ui("media", { id: 3, kind: "frame" });
    assert.equal(calls, 2);
    assert.deepEqual(sent[0], ["result", 2, "next"]);
    assert.equal(sent[1][2], null);
    assert.deepEqual(sent[2], ["result", 3, "next"]);
    assert.equal(next.track.stops, 0);
    await ui("reset");
    assert.equal(next.track.stops, 1);
  }
});

test("a Windows capture failure suggests a setting without retrying or showing driver details", async () => {
  const guidance =
    "Parachute couldn’t see the screen. Check screen capture in Windows Settings.";
  const generic = "Parachute couldn’t see the screen.";
  for (const [platform, name, message] of [
    ["win32", "NotReadableError", guidance],
    ["win32", "NotAllowedError", generic],
    ["darwin", "NotReadableError", generic],
    ["linux", "NotReadableError", generic],
  ]) {
    let opens = 0;
    const { ui, sent } = loadBar({
      platform,
      async getDisplayMedia() {
        opens++;
        throw new DOMException("Private driver details", name);
      },
    });
    await ui("media", { id: 1, kind: "frame" });
    assert.equal(opens, 1);
    assert.deepEqual(sent, [["result", 1, null, message]]);
  }
  for (const locale of ["ko", "zh-Hans", "zh-Hant"])
    assert.notEqual(translate(locale, guidance), guidance);
});

test("failed opens and playback release their own tracks before a retry", async () => {
  const failed = screenStream("failed");
  const next = screenStream("next");
  let calls = 0;
  const { ui, sent } = loadBar({
    async getDisplayMedia() {
      if (++calls === 1) throw Error("Could not start video source");
      return calls === 2 ? failed : next;
    },
    play(screen) {
      if (screen === failed) throw Error("Playback failed");
    },
  });
  await ui("media", { id: 1, kind: "frame" });
  await ui("media", { id: 2, kind: "frame" });
  assert.equal(failed.track.stops, 1);
  await ui("media", { id: 3, kind: "frame" });
  assert.deepEqual(sent, [
    ["result", 1, null, "Parachute couldn’t see the screen."],
    ["result", 2, null, "Playback failed"],
    ["result", 3, "next"],
  ]);
  await ui("reset");
  assert.equal(next.track.stops, 1);
  assert.equal(failed.track.stops, 1);
});

test("a cancelled screen open during voice startup leaves the microphone on", async (t) => {
  const opening = Promise.withResolvers();
  const pending = Promise.withResolvers();
  const next = screenStream("next");
  let calls = 0;
  const { ui, submit, processors, sent } = loadBar({
    invoke: async () => ({ rate: 24000, capture: true }),
    async getDisplayMedia() {
      opening.resolve();
      return ++calls === 1 ? pending.promise : next;
    },
  });
  t.after(() => ui("reset"));
  const start = submit();
  await opening.promise;
  await ui("cancel");
  const second = ui("media", { id: 2, kind: "frame" });
  pending.reject(Error("Cancelled"));
  await Promise.all([start, second]);
  const data = new ArrayBuffer(960);
  processors[0].port.onmessage({ data });
  assert.deepEqual(sent, [
    ["result", 2, "next"],
    ["audio", data],
  ]);
});

test("voice keeps listening when Windows refuses live video of the screen", async (t) => {
  const { submit, sent, ui, processors } = loadBar({
    platform: "win32",
    invoke: async () => ({ rate: 24000, capture: true }),
    async getDisplayMedia() {
      throw Object.assign(Error("no source"), { name: "NotReadableError" });
    },
  });
  t.after(() => ui("reset"));
  await submit();
  const data = new ArrayBuffer(960);
  processors[0].port.onmessage({ data });
  assert.deepEqual(sent, [["audio", data]]);
  // The first request that needs the screen hears about it.
  await ui("media", { id: 1, kind: "frame" });
  assert.match(sent[1][3], /Check screen capture in Windows Settings/);
});

test("voice startup still stops when its current screen fails to play", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const failed = screenStream("failed");
  const { submit, sent, ui } = loadBar({
    invoke: async () => ({ rate: 24000, capture: true }),
    getDisplayMedia: async () => failed,
    play() {
      throw Error("Playback failed");
    },
  });
  await submit();
  assert.deepEqual(sent, [["stop"]]);
  assert.equal(failed.track.stops, 1);
  await ui("reset");
  assert.equal(failed.track.stops, 1);
});

test("a second press while voice connects opens no extra microphone", async () => {
  const connecting = Promise.withResolvers();
  let opened = 0;
  let stopped = 0;
  const { sent, ui, submit } = loadBar({
    invoke: (name) =>
      name === "voice" ? connecting.promise : Promise.resolve({}),
    getUserMedia: async () => {
      opened++;
      const track = { stop: () => stopped++ };
      return { getAudioTracks: () => [track], getTracks: () => [track] };
    },
  });
  const first = submit();
  const second = submit();
  connecting.resolve({ rate: 24000, capture: false });
  await Promise.all([first, second]);
  assert.equal(opened, 1);
  assert.deepEqual(sent, []);
  await ui("reset");
  assert.equal(stopped, 1);
});

test("opening Settings ends the microphone and screen sharing", async (t) => {
  const track = { stop: t.mock.fn() };
  const screen = { stop: t.mock.fn() };
  const { sent, ui, get, submit } = loadBar({
    settings: true,
    invoke: async (name) =>
      name === "voice" ? { rate: 24000, capture: true } : new Promise(() => {}),
    getUserMedia: async () => ({
      getAudioTracks: () => [track],
      getTracks: () => [track],
    }),
    getDisplayMedia: async () => ({
      getVideoTracks: () => [screen],
      getTracks: () => [screen],
    }),
  });
  t.after(() => ui("reset"));
  // Without a microphone in use, there's nothing to stop.
  get("gear").onclick();
  assert.equal(get("settings").hidden, false);
  assert.deepEqual(sent, []);
  get("settings").hidden = true;
  await submit();
  await ui("end", { kind: "missed", text: "Didn’t catch that" });
  assert.equal(get("gear").hidden, false);
  get("gear").onclick();
  assert.equal(get("settings").hidden, false);
  assert.deepEqual(sent, [["stop"]]);
  assert.equal(track.stop.mock.callCount(), 1);
  assert.equal(screen.stop.mock.callCount(), 1);
});

test("opening Settings while voice connects never opens the microphone", async () => {
  const connecting = Promise.withResolvers();
  let microphones = 0;
  const { sent, get, submit } = loadBar({
    settings: true,
    invoke: (name) =>
      name === "voice" ? connecting.promise : new Promise(() => {}),
    getUserMedia: async () => {
      microphones++;
      throw Error("Opened behind Settings");
    },
  });
  const start = submit();
  get("gear").onclick();
  connecting.resolve({ rate: 24000, capture: true });
  await start;
  assert.equal(microphones, 0);
  assert.equal(get("settings").hidden, false);
  assert.equal(get("wave").hidden, true);
  assert.deepEqual(sent, [["stop"]]);
});

test("Carry on with no transcript resumes the same live microphone", async (t) => {
  const track = { stop: t.mock.fn() };
  const start = t.mock.fn(async () => ({
    rate: 24000,
    capture: false,
    voiceSession: 4,
  }));
  const { submit, ui, get, sent, processors } = loadBar({
    invoke: start,
    getUserMedia: async () => ({
      getAudioTracks: () => [track],
      getTracks: () => [track],
    }),
  });
  t.after(() => ui("reset"));
  await submit();
  await ui("end", {
    kind: "paused",
    text: "Paused. You took over.",
    offerId: 17,
  });
  assert.equal(get("carry").hidden, false);
  get("carry").onclick();
  assert.deepEqual(sent.splice(0), [["next", "carry", 17]]);
  await ui("continueListening", 3);
  assert.equal(
    get("carry").hidden,
    false,
    "a previous mic cannot continue this one",
  );
  await ui("continueListening", 4);
  assert.equal(get("carry").hidden, true);
  assert.equal(get("wave").hidden, false);
  assert.equal(get("stop").hidden, false);
  assert.equal(get("live").textContent, "Listening");
  await ui("partial", "scroll");
  await ui("continueListening", 4);
  assert.equal(get("words").textContent, "scroll");
  assert.equal(start.mock.callCount(), 1);
  assert.equal(processors.length, 1);
  assert.equal(track.stop.mock.callCount(), 0);
  const data = new ArrayBuffer(960);
  processors[0].port.onmessage({ data });
  get("stop").onclick();
  await ui("reset");
  await ui("continueListening", 4);
  assert.equal(
    start.mock.callCount(),
    1,
    "a late UI transition cannot reopen the mic",
  );
  processors[0].port.onmessage({ data });
  assert.deepEqual(sent, [["audio", data], ["stop"]]);
  assert.equal(track.stop.mock.callCount(), 1);
});

test("the bar takes a new request after someone took over", async () => {
  const pause = async () => {
    const bar = loadBar();
    await bar.ui("end", { kind: "paused", text: "Paused. You took over." });
    assert.equal(bar.get("carry").hidden, false);
    assert.equal(bar.get("bar").classList.contains("unseen"), true);
    return bar;
  };
  // Opening it again.
  const opened = await pause();
  await opened.ui("opened");
  assert.equal(opened.get("carry").hidden, true);
  assert.equal(opened.get("bar").classList.contains("unseen"), false);
  // Typing. The first letter counts, and nothing has to be stopped.
  const typed = await pause();
  typed.key({ key: "h", target: {}, preventDefault() {} });
  assert.equal(typed.get("bar").classList.contains("unseen"), false);
  assert.equal(typed.get("prompt").value, "h");
  assert.deepEqual(typed.sent, []);
  // With the microphone still on, typing turns it off, as it does while
  // Parachute listens.
  const heard = loadBar();
  await heard.submit();
  await heard.ui("end", { kind: "paused", text: "Paused. You took over." });
  assert.equal(heard.get("carry").hidden, false);
  heard.sent.length = 0;
  heard.key({ key: "h", target: {}, preventDefault() {} });
  assert.equal(heard.get("prompt").value, "h");
  assert.deepEqual(heard.sent, [["stop"]]);
});

test("typed takeover keeps Stop after busy clears; stopping removes Carry without submitting a draft", async () => {
  for (const escape of [false, true]) {
    const { ui, get, sent, key, text, type, submit } = loadBar({
      prefs: { voice: false },
    });
    await ui("busy", true);
    await ui("end", { kind: "paused", text: "Paused. You took over." });
    await ui("busy", false);
    assert.equal(
      get("stop").hidden,
      false,
      "paused with no mic and no busy flag",
    );
    assert.equal(get("carry").hidden, false);
    assert.match(text("live"), /Carry on.*Stop/);
    assert.doesNotMatch(text("live"), /say .*Stop/i);
    if (escape)
      key({ target: get("prompt"), key: "Escape", preventDefault() {} });
    else get("stop").onclick();
    get("carry").onclick(); // A delayed activation cannot revive the old pause.
    await ui("reset");
    assert.equal(get("carry").hidden, true);
    assert.equal(get("stop").hidden, true);
    assert.deepEqual(sent, [["stop"]]);
    type("A new request");
    await submit();
    assert.deepEqual(sent, [["stop"], ["command", "A new request"]]);
  }
});

test("Stop clears a retryable sheet, including its old keyboard and button handlers", async () => {
  for (const act of ["carry", "retry"]) {
    const { ui, get, sent, buttons, submit } = loadBar({
      prefs: { voice: false },
    });
    await ui("end", {
      kind: "notice",
      notice: {
        title: "Paused",
        text: "Check the window.",
        left: { label: act === "carry" ? "Stop" : "OK", act: "dismiss" },
        right: { label: act === "carry" ? "Carry on" : "Try again", act },
      },
    });
    const [left, right] = buttons();
    assert.equal(get("stop").hidden, false);
    if (act === "carry") left.onclick();
    else {
      get("prompt").value = "Not submitted";
      get("prompt").oninput();
      assert.equal(get("go").hidden, false, "a new draft must still have Send");
      assert.equal(get("stop").hidden, false);
      get("stop").onclick();
      assert.equal(get("prompt").value, "Not submitted");
      get("prompt").value = "";
    }
    assert.equal(get("sheet").hidden, true);
    right.onclick();
    await submit();
    assert.deepEqual(sent, [["stop"]]);
  }
});

// An input method such as Korean only works in a field that has the keyboard.
// Without one, the first key arrives as a Latin letter.
test("the field has the keyboard before the first key, also while it can't be seen", async (t) => {
  const { get, ui, sent, submit, type, active } = loadBar();
  t.after(() => ui("reset"));
  const field = get("prompt");
  const ready = () => ({
    keyboard: !field.hidden && active() === field,
    seen: !get("bar").classList.contains("unseen"),
  });
  // Pressing the microphone hides it, and with it the keyboard's place.
  get("go").focus();
  await submit();
  assert.equal(get("go").hidden, true);
  assert.deepEqual(ready(), { keyboard: true, seen: false });
  sent.length = 0;
  type("ㅇ");
  assert.equal(get("wave").hidden, true);
  assert.deepEqual(ready(), { keyboard: true, seen: true });
  assert.equal(field.value, "ㅇ");
  assert.deepEqual(sent, [["stop"], ["warm"]]);
  type("안");
  assert.deepEqual(sent, [["stop"], ["warm"], ["warm"]]);

  // Words that were heard are a request. A key can't change them.
  field.value = "";
  await submit();
  await ui("partial", "open");
  assert.equal(field.hidden, true);
  await ui("reset");

  // After a pause it's the same, and there's nothing to stop.
  await ui("end", { kind: "paused", text: "Paused. You took over." });
  assert.deepEqual(ready(), { keyboard: true, seen: false });
  sent.length = 0;
  type("に");
  assert.equal(get("carry").hidden, true);
  assert.deepEqual(ready(), { keyboard: true, seen: true });
  assert.deepEqual(sent, [["warm"]]);

  // When the work is over, the next request can be typed right away, also
  // while the bar still says so.
  field.value = "";
  await ui("status", "Working…");
  await ui("end", { kind: "done", text: "Done" });
  assert.deepEqual(ready(), { keyboard: true, seen: false });
  sent.length = 0;
  type("n");
  assert.equal(get("mark").hidden, true);
  assert.deepEqual(ready(), { keyboard: true, seen: true });
  assert.deepEqual(sent, [["warm"]]);
  field.value = "";
  await ui("status", "Working…");
  assert.equal(field.hidden, true);
  get("stop").focus();
  await ui("end", {
    kind: "notice",
    notice: { title: "Paused", text: "", right: { label: "OK", act: "" } },
  });
  assert.equal(get("stop").hidden, true);
  assert.deepEqual(ready(), { keyboard: true, seen: true });
  // Later it only gets the keyboard from a click or a key.
  get("gear").focus();
  await ui("busy", false);
  assert.equal(active(), get("gear"));
});

test("the field doesn't take the keyboard from a button or submit while it can't be seen", async (t) => {
  const { get, ui, sent, submit, key, active } = loadBar();
  t.after(() => ui("reset"));
  await ui("end", { kind: "paused", text: "Paused. You took over." });
  get("carry").focus();
  await ui("busy", false);
  assert.equal(active(), get("carry"));
  // Someone who just spoke and presses Enter doesn't lose their words.
  await ui("reset");
  await submit();
  sent.length = 0;
  const preventDefault = t.mock.fn();
  key({ target: get("prompt"), key: "Enter", preventDefault });
  assert.equal(preventDefault.mock.callCount(), 1);
  // Settings can open from the menu meanwhile. What someone writes there, such
  // as a key, stays there.
  get("settings").hidden = false;
  await ui("end", { kind: "paused", text: "Paused. You took over." });
  assert.equal(get("prompt").hidden, true);
  key({ target: {}, key: "s", preventDefault: assert.fail });
  assert.equal(get("prompt").value, "");
  get("settings").hidden = true;
  await ui("end", { kind: "paused", text: "Paused. You took over." });
  // A letter goes into the field by itself.
  key({ target: get("prompt"), key: "h", preventDefault: assert.fail });
  assert.equal(get("prompt").value, "");
  assert.deepEqual(sent, []);
});

// With Ctrl+Space, that's two keys to go on after any pause.
test("Enter in the empty bar carries on after a pause", async (t) => {
  const bar = loadBar();
  const { get, ui, sent, submit } = bar;
  t.after(() => ui("reset"));
  const enter = async (repeat = false) => {
    let prevented = false;
    bar.key({
      target: get("prompt"),
      key: "Enter",
      repeat,
      preventDefault: () => (prevented = true),
    });
    if (!prevented) await submit();
  };
  const card = (act) => ({
    kind: "notice",
    offerId: 43,
    notice: {
      title: "Paused",
      text: "A key is still held down.",
      left: { label: "Stop", act: "dismiss" },
      right: { label: "Carry on", act },
    },
  });
  for (const pause of [
    { kind: "paused", text: "Paused. You took over.", offerId: 42 },
    card("carry"),
  ]) {
    await ui("end", pause);
    // The Enter that sent the request can still be down.
    await enter(true);
    assert.deepEqual(sent, []);
    await enter();
    assert.deepEqual(sent.splice(0), [["next", "carry", pause.offerId]]);
    // One press goes on once.
    assert.equal(get("sheet").hidden, true);
    await ui("status", "Working…");
    await enter();
    assert.deepEqual(sent, []);

    // What someone wrote is a new request.
    await ui("end", pause);
    bar.type("open notes");
    sent.length = 0;
    await enter();
    assert.deepEqual(sent.splice(0), [["command", "open notes"]]);
  }
  // It chooses nothing else, and nothing after the card was closed.
  await ui("end", card("retry"));
  await enter();
  await ui("reset");
  await ui("end", card("carry"));
  get("prompt").focus();
  bar.key({ target: get("prompt"), key: "Escape", preventDefault() {} });
  sent.length = 0;
  await enter();
  assert.ok(!sent.some(([name]) => name === "next"));
});

test("one-window requests discard a screen track or an unidentifiable stream before drawing", async () => {
  for (const kind of ["window", "monitor", "browser", undefined]) {
    const stream = screenStream("private pixels");
    if (kind) stream.track.getSettings = () => ({ displaySurface: kind });
    const { ui, sent } = loadBar({ getDisplayMedia: async () => stream });
    await ui("media", { id: 12, kind: "frame", windowOnly: true });
    if (kind === "window") {
      assert.deepEqual(sent, [["result", 12, "private pixels"]]);
      assert.equal(stream.track.stops, 0);
    } else {
      assert.equal(sent[0][2], null);
      assert.match(sent[0][3], /use this window/);
      assert.equal(stream.track.stops, 1);
    }
    await ui("reset");
    assert.equal(stream.track.stops, 1);
  }
});

test("pointing at the bar shows Settings without moving the microphone", async () => {
  const { get, ui } = loadBar();
  const bar = get("bar");
  await ui("reset");
  assert.equal(bar.style.width, "240px");
  assert.equal(bar.classList.contains("wide"), false);
  // The bar grows from its center, so any change in width would move the
  // microphone at its right edge away from the pointer.
  bar.onmouseenter();
  assert.equal(bar.classList.contains("wide"), true);
  assert.equal(bar.style.width, "240px");
  bar.onmouseleave();
  assert.equal(bar.classList.contains("wide"), false);
  assert.equal(bar.style.width, "240px");
  // The keyboard reveals it the same way.
  get("gear").onfocus();
  assert.equal(bar.classList.contains("wide"), true);
  assert.equal(bar.style.width, "240px");
  get("gear").onblur();
  // Typing still makes room for the words.
  get("prompt").value = "scroll down";
  get("prompt").oninput();
  assert.equal(bar.style.width, "320px");
});
