const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { translate } = require("../app/i18n");
const { validate } = require("../app/commands");
const tr = (text, values) => translate("en", text, values);

// The real question with a pretend window, clock and shortcut.
function ask(options, proposal = {}, registration = true) {
  const ipcMain = new EventEmitter();
  const state = {
    now: 1000,
    pages: 0,
    presses: 0,
    registrations: 0,
    releases: 0,
  };
  class BrowserWindow extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), {
      mainFrame: {},
      setWindowOpenHandler() {},
      send: (name, data) => {
        if (name === "page") state.pages++;
        else if (name === "proposal") state.words = data;
      },
    });
    constructor(opts) {
      super();
      state.ownedAtConstruction = state.reviewing();
      if (options?.failConstruction) throw Error("Window creation failed");
      state.panel = this;
      this.focusable = opts.focusable;
    }
    isDestroyed = () => !!this.gone;
    destroy = () => (this.gone = true);
    getBounds = () => ({});
    setBounds() {
      if (options?.failPaint) throw Error("Window layout failed");
    }
    showInactive() {
      state.shown = "inactive";
    }
    // Linux determines focusability when the window is created.
    setFocusable() {}
    show() {
      state.shown = "active";
      this.focus();
    }
    focus() {
      state.focused = this.focusable;
    }
    isFocused() {
      return state.focused === true;
    }
    setContentProtection() {
      if (options?.failSetup) throw Error("Window setup failed");
    }
    loadFile = async () => {};
  }
  const area = { x: 0, y: 0, width: 1440, height: 900 };
  const electron = {
    BrowserWindow,
    ipcMain,
    globalShortcut: {
      register: (_, pressed) => {
        state.registrations++;
        if (registration) {
          state.press = pressed;
          if (options?.earlyShortcut) pressed();
        }
        return registration;
      },
      unregister() {
        state.releases++;
      },
    },
    screen: { getPrimaryDisplay: () => ({ workArea: area }) },
  };
  const filename = require.resolve("../app/controls/review");
  const load = createRequire(filename);
  const module = { exports: {} };
  compileFunction(
    readFileSync(filename, "utf8"),
    ["require", "module", "__dirname", "performance", "process"],
    { filename },
  )(
    (name) =>
      name === "electron"
        ? electron
        : name === "../visibility"
          ? { everywhere() {}, onTop() {} }
          : load(name),
    module,
    "",
    { now: () => state.now },
    { platform: "linux" },
  );
  const { signal } = new AbortController();
  const step = { action: "type", text: "A long text. ".repeat(200) };
  state.answer = "open";
  state.reviewing = module.exports.reviewing;
  module.exports
    .approve({ step, signal, kind: "send", ...proposal }, tr, {
      onShortcut: () => state.presses++,
      ...options,
    })
    .then(
      (allowed) => (state.answer = allowed),
      (error) => (state.answer = error.message),
    );
  if (!state.panel) return state;
  const { webContents } = state.panel;
  const event = { sender: webContents, senderFrame: webContents.mainFrame };
  state.tell = (name, ...args) => ipcMain.emit(name, event, ...args);
  state.other = (name, ...args) =>
    ipcMain.emit(name, { ...event, senderFrame: {} }, ...args);
  state.paint = () => state.tell("parachute:painted", 300);
  if (!options?.manualPaint) queueMicrotask(state.paint);
  state.after = async (ms) => {
    await Promise.resolve();
    state.now += ms;
    state.press();
    await new Promise(setImmediate);
    return state.answer;
  };
  return state;
}

test("Dry run shows the entire literal and Run waits for the final page", async (t) => {
  const body = "q".repeat(4500);
  const tail = "<b>FINAL AMOUNT: 120</b>";
  const p = {
    step: { action: "preview" },
    batch: validate([
      { action: "move", x: 100, y: 600, text: "speculative model promise" },
      { action: "type", text: "A\u202eB\n" + body + "\t" + tail },
    ]),
  };
  const sheet = ask({}, p);
  t.after(() => sheet.tell("parachute:review", false));
  await new Promise(setImmediate);
  assert.equal(sheet.words.yes, "Run");
  assert.equal(sheet.words.no, "Cancel");
  assert.equal(sheet.words.spoken, false);
  assert.match(sheet.words.details, /1\..*10%.*60%/);
  assert.ok(sheet.words.details.endsWith("A[U+202E]B↵" + body + "⇥" + tail));
  assert.doesNotMatch(sheet.words.details, /speculative|\u202e/);
  assert.equal(await sheet.after(500), "open");
  assert.equal(sheet.pages, 1);
  sheet.other("parachute:read");
  sheet.tell("parachute:review", true);
  await new Promise(setImmediate);
  assert.equal(sheet.answer, "open");
  sheet.tell("parachute:read");
  sheet.other("parachute:review", true);
  await new Promise(setImmediate);
  assert.equal(sheet.answer, "open");
  assert.equal(await sheet.after(1500), true);
});

for (const globalKeys of [false, true])
  test(`a ${globalKeys ? "failed" : "disabled"} shortcut offers a focused keyboard review for a pinned target`, async (t) => {
    let target = "original";
    const seen = [];
    const s = ask(
      {
        globalKeys,
        manualPaint: true,
        bindFocus: async () => {
          const original = target;
          return async (returning) => {
            seen.push(returning);
            return target === original;
          };
        },
      },
      {},
      false,
    );
    t.after(() => s.tell("parachute:review", false));
    await new Promise(setImmediate);
    s.paint();
    await new Promise(setImmediate);
    assert.equal(s.shown, "active");
    assert.equal(s.panel.isFocused(), true);
    assert.equal(s.registrations, Number(globalKeys));
    assert.equal(s.words.localKeys, true);
    assert.match(s.words.how, /Tab.*Esc/);
    assert.doesNotMatch(s.words.how, /Shift|⌘/);
    s.now += 600;
    s.tell("parachute:review", true);
    assert.equal(s.answer, "open");
    s.tell("parachute:read");
    target = "replacement";
    s.tell("parachute:review", true);
    await new Promise(setImmediate);
    assert.notEqual(s.answer, true);
    assert.deepEqual(seen, [false, true]);
  });

test("registered shortcut reserves the review before window construction and never activates it", async (t) => {
  const s = ask({ manualPaint: true, earlyShortcut: true });
  t.after(() => s.tell("parachute:review", false));
  await new Promise(setImmediate);
  assert.equal(s.ownedAtConstruction, true);
  assert.equal(s.panel.focusable, false);
  assert.equal(s.presses, 0);
  s.tell("parachute:read");
  s.press();
  assert.equal(s.presses, 0);
  s.paint();
  assert.equal(s.shown, "inactive");
  assert.equal(s.panel.isFocused(), false);
  assert.equal(await s.after(500), true);
  assert.equal(s.releases, 1);
});

for (const where of ["failConstruction", "failSetup", "failPaint"])
  test(`a ${where} exception releases the shortcut and the review slot`, async (t) => {
    const s = ask({ [where]: true, manualPaint: true });
    t.after(() => s.tell?.("parachute:review", false));
    await new Promise(setImmediate);
    if (where === "failPaint") {
      s.paint();
      await new Promise(setImmediate);
    }
    assert.match(s.answer, /Window .* failed/);
    assert.equal(s.registrations, 1);
    assert.equal(s.releases, 1);
    assert.equal(s.reviewing(), false);
    if (s.panel) assert.equal(s.panel.isDestroyed(), true);
  });

test("no shortcut and no verifiable external target means no visible choice", async (t) => {
  const s = ask({
    globalKeys: false,
    manualPaint: true,
    bindFocus: async () => null,
  });
  t.after(() => s.tell("parachute:review", false));
  await new Promise(setImmediate);
  s.paint();
  await new Promise(setImmediate);
  assert.equal(s.shown, undefined);
  assert.notEqual(s.answer, "open");
  assert.notEqual(s.answer, true);
});

test("leaving the focused panel cancels instead of letting focus return with an outstanding grant", async (t) => {
  const s = ask({
    globalKeys: false,
    manualPaint: true,
    bindFocus: async () => () => true,
  });
  t.after(() => s.tell("parachute:review", false));
  await new Promise(setImmediate);
  s.paint();
  await new Promise(setImmediate);
  s.tell("parachute:read");
  s.panel.emit("blur");
  s.now += 500;
  s.tell("parachute:review", true);
  await new Promise(setImmediate);
  assert.equal(s.answer, false);
});

test("the focused review keeps its refusal deadline while the OS is returning focus", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const started = Promise.withResolvers(),
    later = Promise.withResolvers();
  const s = ask({
    globalKeys: false,
    manualPaint: true,
    bindFocus: async () => async (returning) => {
      if (!returning) return true;
      started.resolve();
      return later.promise;
    },
  });
  try {
    await new Promise(setImmediate);
    s.paint();
    await new Promise(setImmediate);
    s.tell("parachute:read");
    s.now += 500;
    s.tell("parachute:review", true);
    await started.promise;
    t.mock.timers.tick(24000);
    await new Promise(setImmediate);
    assert.equal(s.answer, false);
  } finally {
    later.resolve(true);
    s.tell("parachute:review", false);
  }
});

test("reaching the end after the Dry run deadline does not grant Run", async () => {
  const sheet = ask(
    {},
    {
      step: { action: "preview" },
      batch: [{ action: "type", text: "x".repeat(5000) }],
    },
  );
  await new Promise(setImmediate);
  sheet.tell("parachute:read");
  assert.equal(await sheet.after(25000), false);
});

test("the keys that allow an action turn the pages of a long text first", async () => {
  const question = ask();
  assert.equal(await question.after(500), "open");
  assert.equal(await question.after(1500), "open");
  assert.equal(question.pages, 2);
  question.tell("parachute:read");
  assert.equal(await question.after(1500), true);
  // Each press belongs to the question, not to the app below it.
  assert.equal(question.presses, 3);
});

test("batch labels ignore extraneous model metadata even when its keys resemble local routing fields", async () => {
  const s = ask(
    {},
    {
      step: { action: "preview" },
      batch: [
        {
          action: "click",
          x: 20,
          y: 30,
          text: "untrusted",
          workflowName: "untrusted",
          name: "untrusted",
          origin: "untrusted",
          condition: { value: "untrusted" },
        },
        {
          action: "browser click",
          origin: "https://sample.invalid",
          name: "Continue",
          text: "untrusted",
        },
      ],
    },
  );
  await new Promise(setImmediate);
  s.tell("parachute:read");
  await s.after(500);
  assert.match(s.words.details, /Click.*2%.*3%/);
  assert.doesNotMatch(s.words.details, /untrusted/);
});

test("keys that are held down never allow a text that nobody read", async () => {
  const question = ask();
  await question.after(500);
  question.tell("parachute:read");
  // The first repeat can take a second, and the others follow quickly.
  for (const ms of [990, 33, 33, 500, 33])
    assert.equal(await question.after(ms), "open");
  assert.equal(await question.after(1000), true);
});

test("a short text needs only one press", async () => {
  const question = ask();
  await new Promise(setImmediate);
  question.tell("parachute:read");
  assert.equal(await question.after(500), true);
  assert.equal(question.pages, 0);
});

test("remember takes consent only from the displayed review after its full text was read", async () => {
  const sheet = ask(
    { globalKeys: false, manualPaint: true, bindFocus: async () => () => true },
    { step: { action: "remember", text: "One test line" }, hand: true },
  );
  try {
    await new Promise(setImmediate);
    sheet.paint();
    await new Promise(setImmediate);
    assert.equal(sheet.words.spoken, false);
    sheet.now += 500;
    sheet.other("parachute:read");
    sheet.tell("parachute:review", true);
    sheet.tell("parachute:read");
    sheet.other("parachute:review", true);
    await new Promise(setImmediate);
    assert.equal(sheet.answer, "open");
    sheet.tell("parachute:review", true);
    sheet.tell("parachute:review", true);
    await new Promise(setImmediate);
    assert.equal(sheet.answer, true);
  } finally {
    sheet.tell("parachute:review", false);
  }
});
