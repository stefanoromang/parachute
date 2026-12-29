const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { EventEmitter, setMaxListeners } = require("node:events");
const vm = require("node:vm");
const { appearance, setOption } = require("../app/options");

test("a missing or invalid preference follows System; only an explicit valid choice is saved", () => {
  for (const value of [undefined, null, "auto", "Dark", [], {}, 1]) {
    assert.throws(() => setOption({}, "appearance", value));
    assert.equal(appearance(value), "system");
  }
  for (const value of ["light", "dark", "system"]) {
    const saved = setOption({ voice: false }, "appearance", value);
    const restored = JSON.parse(JSON.stringify(saved));
    assert.equal(appearance(restored.appearance), value);
    assert.equal(restored.voice, false);
  }
  assert.throws(() => setOption({}, ["appearance"], "light"));
  for (const sound of [true, false])
    assert.equal(setOption({}, "sound", sound).sound, sound);
  for (const sound of ["yes", 1, null])
    assert.throws(() => setOption({}, "sound", sound));
});

test("native hide cancels cues without showing a parked window; no cue is granted during media or capture", () => {
  const {
    permitAppearanceCue,
    watchAppearanceSound,
  } = require("../app/appearance");
  const app = new EventEmitter(),
    wc = new EventEmitter();
  let quiet = 0;
  const bar = Object.assign(new EventEmitter(), {
    webContents: wc,
    isVisible: () => true,
    isFocused: () => true,
    show: assert.fail,
  });
  const playing = watchAppearanceSound(app, bar, () => quiet++);
  const other = new EventEmitter();
  app.emit("web-contents-created", {}, other);
  other.emit("media-started-playing");
  other.emit("audio-state-changed", { audible: false });
  other.emit("audio-state-changed", { audible: true });
  bar.emit("hide");
  assert.equal(quiet, 3);
  wc.emit("media-started-playing"); // The cue itself is not other media.
  assert.equal(quiet, 3);
  assert.equal(playing(), true);
  other.emit("media-paused");
  other.emit("audio-state-changed", { audible: false });
  assert.equal(playing(), false);
  other.emit("media-started-playing");
  assert.equal(playing(), true);
  other.emit("destroyed");
  assert.equal(playing(), false);
  const idle = { bar, sound: true };
  assert.equal(permitAppearanceCue(idle), true);
  for (const blocked of [
    { sound: false },
    { voice: true },
    { busy: true },
    { browserOpen: true },
    { trial: true },
    { review: true },
    { waiting: true },
    { bar: { ...bar, isVisible: () => false } },
    { bar: { ...bar, isFocused: () => false } },
  ])
    assert.equal(permitAppearanceCue({ ...idle, ...blocked }), false);
});

test("only local app documents receive appearance and effective motion, on first paint, changes and reload", () => {
  const { installAppearance } = require("../app/appearance");
  const dir = path.join(__dirname, "../app");
  const ipcMain = new EventEmitter();
  let registered,
    chosen = "dark",
    osDark = false,
    pauseMotion = false;
  const session = { registerPreloadScript: (spec) => (registered = spec) };
  const windows = [];
  const changed = installAppearance(
    session,
    ipcMain,
    () => windows,
    () => ({ appearance: chosen, pauseMotion }),
  );
  const file = (page) => pathToFileURL(path.resolve(dir, page)).href;
  const expected = [
    "bar",
    "setup",
    "help",
    "coach",
    "helper",
    "menu",
    "overlay",
    "controls/review",
  ].map((name) => file(name + ".html"));
  const help = file("help.html");
  assert.deepEqual(
    [...registered.includeGlobs].sort(),
    [...expected, help + "#*"].sort(),
  );
  const source = fs.readFileSync(registered.filePath, "utf8");
  const media = new EventTarget();
  const reduce = Object.assign(new EventTarget(), { matches: false });
  setMaxListeners(0, media, reduce); // Each simulated window subscribes independently.
  Object.defineProperty(media, "matches", { get: () => osDark });
  function window(url, partition = session) {
    const ipc = new EventEmitter();
    const frame = { url };
    const wc = {
      session: partition,
      mainFrame: frame,
      getURL: () => url,
      send: (name, data) => ipc.emit(name, {}, data),
    };
    windows.push({ webContents: wc, isDestroyed: () => false });
    let reads = 0;
    ipc.sendSync = (channel) => {
      reads++;
      const event = { sender: wc, senderFrame: frame };
      ipcMain.emit(channel, event);
      return event.returnValue;
    };
    const doc = new EventTarget();
    function load() {
      ipc.removeAllListeners();
      doc.documentElement = { dataset: {} };
      vm.runInNewContext(source, {
        require: () => ({ ipcRenderer: ipc }),
        process: { isMainFrame: true },
        document: doc,
        Event,
        matchMedia: (query) => (query.includes("motion") ? reduce : media),
      });
    }
    load();
    return {
      theme: () => doc.documentElement.dataset.theme,
      motion: () => doc.documentElement.dataset.motion,
      load,
      reads: () => reads,
    };
  }
  const app = [...expected, help + "#story", help + "#notice"].map((url) =>
    window(url),
  );
  const external = {
    getURL: () => "https://example.test/",
    session: {},
    send: assert.fail,
  };
  windows.push({ webContents: external, isDestroyed: () => false });
  windows.push({
    webContents: {
      ...external,
      session,
      mainFrame: { url: file("not-an-app-page.html") },
      getURL: () => file("not-an-app-page.html"),
    },
    isDestroyed: () => false,
  });
  const allowed = windows[0].webContents;
  for (const [sender, senderFrame] of [
    [allowed, { url: allowed.mainFrame.url }],
    [{ ...allowed, session: {} }, allowed.mainFrame],
    [windows.at(-1).webContents, windows.at(-1).webContents.mainFrame],
    [external, { url: "https://example.test/" }],
  ]) {
    const event = { sender, senderFrame };
    ipcMain.emit("appearance:read", event);
    assert.equal(event.returnValue, null);
  }
  const check = (theme) =>
    app.forEach((page) => assert.equal(page.theme(), theme));
  const motion = (expected) =>
    app.forEach((page) => assert.equal(page.motion(), expected));
  motion("full");
  pauseMotion = true;
  changed();
  motion("reduced");
  app[1].load();
  motion("reduced");
  reduce.matches = true;
  reduce.dispatchEvent(new Event("change"));
  pauseMotion = false;
  changed();
  motion("reduced"); // Unpause never overrides the computer.
  app[2].load();
  motion("reduced");
  reduce.matches = false;
  reduce.dispatchEvent(new Event("change"));
  motion("full");
  pauseMotion = true;
  changed();
  for (const os of [true, false]) {
    reduce.matches = os;
    reduce.dispatchEvent(new Event("change"));
    motion("reduced"); // The OS can't clear the saved manual choice either.
  }
  check("dark");
  chosen = "system";
  changed();
  check("light");
  osDark = true;
  media.dispatchEvent(new Event("change"));
  check("dark");
  chosen = "light";
  changed();
  osDark = false;
  media.dispatchEvent(new Event("change"));
  osDark = true;
  media.dispatchEvent(new Event("change"));
  check("light");
  app[0].load();
  check("light");
  assert.equal(
    app[0].reads(),
    2,
    "reload reads current memory; OS changes never re-read settings",
  );
});

test("both generated palettes keep action and badge labels readable, and Ready focus visible over clouds", () => {
  const design = require("../scripts/design");
  const tokens = JSON.parse(design.read("tokens.json"));
  const css = design.css(tokens);
  assert.match(css, /:root\[data-theme="light"\]/);
  const color = (name, mode) =>
    tokens.color[name][mode] ?? tokens.color[name].$value;
  const luminance = (hex) =>
    [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((y, c, i) => y + c * [0.2126, 0.7152, 0.0722][i], 0);
  for (const mode of ["$value", "light"]) {
    for (const [fg, bg, min] of [
      ["on-accent", "accent", 4.5],
      ["on-action", "action", 4.5],
      ["on-action", "action-hover", 4.5],
      ["on-status", "ok", 4.5],
      ["on-status", "warn", 4.5],
      ["on-light", "daylight", 3],
      ["focus", "surface-solid", 3],
      ["text", "well", 4.5],
      ["ok", "surface-solid", 4.5],
      ["warn", "surface-solid", 4.5],
      ...[
        "rim-pink",
        "brand-magenta",
        "rim-purple",
        "rim-indigo",
        "brand-blue",
      ].map((stop) => [stop, "surface-solid", 3]),
    ]) {
      const [lo, hi] = [
        luminance(color(fg, mode)),
        luminance(color(bg, mode)),
      ].sort((a, b) => a - b);
      assert.ok((hi + 0.05) / (lo + 0.05) >= min, `${mode}: ${fg} on ${bg}`);
    }
  }
  const app = (name) =>
    fs.readFileSync(path.join(design.root, "app", name), "utf8");
  assert.match(
    app("setup.css"),
    /\.bright :focus-visible\s*\{\s*outline-color: var\(--color-on-light\)/,
  );
  assert.match(
    app("label.css"),
    /\.number,\s*\.mark span\s*\{[^}]*color: var\(--color-on-accent\)/,
  );
});

test("the main Settings radio group saves by arrow key; sound never substitutes for the visual choice", async () => {
  const nodes = new Map();
  const calls = [],
    played = [],
    paused = [];
  const doc = Object.assign(new EventTarget(), {
    hidden: false,
    hasFocus: () => true,
  });
  const window = new EventTarget();
  const element = () => ({
    children: [],
    attributes: {},
    append(...nodes) {
      this.children.push(...nodes);
    },
    setAttribute(k, v) {
      this.attributes[k] = v;
    },
    getAttribute(k) {
      return this.attributes[k];
    },
    querySelector() {},
    focus() {
      doc.activeElement = this;
    },
    click() {
      return this.onclick();
    },
    addEventListener() {},
  });
  doc.createElement = doc.createElementNS = element;
  doc.querySelectorAll = () => [];
  const prefs = {
    permissions: {},
    shortcutKeys: [],
    platform: "linux",
    languages: [],
    appearance: "system",
    sound: true,
  };
  let reply, ui;
  const context = vm.createContext({
    window,
    document: doc,
    $: (id) => {
      if (!nodes.has(id)) nodes.set(id, element());
      return nodes.get(id);
    },
    panel: element(),
    prefs,
    input: {},
    tr: (s) => s,
    refresh() {},
    fail: assert.fail,
    sky: {
      invoke(name, ...args) {
        if (name === "settings") return new Promise(() => {});
        calls.push(args);
        return Promise.resolve(reply(args[1]));
      },
      on: (_, fn) => (ui = fn),
    },
    Audio: class {
      constructor(src) {
        this.src = src;
      }
      async play() {
        played.push(this.src);
      }
      pause() {
        paused.push(this.src);
      }
    },
    voice: false,
    starting: undefined,
    version: 0,
    busy: false,
    mode: "idle",
    stream: null,
    display: null,
    opening: null,
    recorder: null,
  });
  for (const file of ["ui", "settings"])
    vm.runInContext(
      fs.readFileSync(require.resolve("../app/" + file), "utf8"),
      context,
    );
  vm.runInContext(
    'page = "main"; applyPrefs = (next) => Object.assign(prefs, next)',
    context,
  );
  const group = () =>
    vm
      .runInContext("pages.main()", context)
      .flatMap((r) => r?.children?.flatMap((c) => c?.children ?? []) ?? [])
      .find((c) => c?.attributes?.["aria-label"] === "Appearance");
  const radios = group();
  assert.equal(radios.getAttribute("role"), "radiogroup");
  assert.deepEqual(
    Array.from(radios.children, (r) => [
      r.children[0],
      r.ariaChecked,
      r.tabIndex,
    ]),
    [
      ["Light", "false", -1],
      ["Dark", "false", -1],
      ["System", "true", 0],
    ],
  );
  assert.deepEqual(played, []);
  reply = (value) => ({ ...prefs, appearance: value, appearanceCue: value });
  radios.children[2].focus();
  radios.onkeydown({ key: "ArrowRight", preventDefault() {} });
  await new Promise(setImmediate);
  assert.deepEqual(calls, [["appearance", "light"]]);
  assert.equal(group().children[0].ariaChecked, "true");
  assert.deepEqual(played, ["brand/light-mode.mp3"]);
  ui("quietAppearance");
  assert.deepEqual(paused, played);
  // A pending save must not speak after the microphone or another window took over.
  const ready = Promise.withResolvers();
  reply = () => ready.promise;
  const stale = group().children[1].click();
  ui("quietAppearance");
  ready.resolve({ ...prefs, appearance: "dark", appearanceCue: "dark" });
  await stale;
  assert.equal(played.length, 1);
  prefs.appearance = "light";
  reply = (value) => ({ ...prefs, appearance: value, appearanceCue: value });
  await group().children[1].click();
  assert.deepEqual(played, ["brand/light-mode.mp3", "brand/dark-mode.mp3"]);
  const digest = (src) =>
    require("node:crypto")
      .createHash("sha256")
      .update(fs.readFileSync(path.join(__dirname, "../app", src)))
      .digest("hex");
  assert.deepEqual(
    played.map(digest),
    [
      "fdadf7211acc89391237c49eae01abcde7d04de6163fac4bf125efef8bc6729b",
      "e438199f78a57453c828e994d4762c71877761796e03ac18b9fe995a52124621",
    ],
    "official Light and Dark recordings, not synthesized substitutes",
  );
  doc.hidden = true;
  window.dispatchEvent(new Event("visibilitychange"));
  assert.deepEqual(paused, played);
  const count = played.length;
  const change = () =>
    group().children[prefs.appearance === "light" ? 1 : 0].click();
  await change();
  doc.hidden = false;
  doc.querySelectorAll = () => [{ paused: false, ended: false }];
  await change();
  doc.querySelectorAll = () => [];
  for (const [name, active] of [
    ["voice", true],
    ["starting", 0],
    ["busy", true],
    ["stream", {}],
    ["opening", {}],
    ["display", {}],
    ["recorder", { state: "recording" }],
  ]) {
    const before = context[name];
    context[name] = active;
    await change();
    context[name] = before;
  }
  prefs.sound = false;
  await change();
  prefs.sound = true;
  reply = (value) => ({ ...prefs, appearance: value }); // Native hide or media elsewhere withheld permission.
  await change();
  await group().children[2].click();
  assert.equal(played.length, count);
});
