const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

// Exercise the actual preload scripts with a recording IPC transport.
function load(file, electron, document) {
  const filename = join(__dirname, "../app", file);
  vm.runInNewContext(
    readFileSync(filename, "utf8"),
    {
      document,
      require(name) {
        assert.equal(name, "electron");
        return electron;
      },
    },
    { filename },
  );
}

function bar() {
  const exposed = {};
  const calls = [];
  const ipcRenderer = {
    on: (...args) => calls.push(["on", ...args]),
    send: (...args) => calls.push(["send", ...args]),
    invoke: (...args) => calls.push(["invoke", ...args]),
  };
  load("preload.js", {
    ipcRenderer,
    contextBridge: {
      exposeInMainWorld: (key, value) => (exposed[key] = value),
    },
  });
  assert.deepEqual(Object.keys(exposed), ["sky"]);
  assert.deepEqual(Object.keys(exposed.sky).sort(), ["invoke", "on", "send"]);
  return { sky: exposed.sky, calls };
}

test("the bar cannot impersonate the approval panel or change IPC direction", () => {
  const { sky, calls } = bar();
  for (const channel of [
    "parachute:review",
    "parachute:painted",
    "proposal",
    "binding",
    "unknown",
  ]) {
    sky.send(channel, true);
    sky.invoke(channel, true);
    sky.on(channel, () => {});
  }
  sky.send("save", {});
  sky.invoke("command", "label sample");
  sky.on("stop", () => {});
  assert.deepEqual(calls, []);

  sky.send("stop");
  sky.invoke("settings");
  assert.deepEqual(calls, [
    ["send", "stop"],
    ["invoke", "settings"],
  ]);
});

test("the bar receives UI data without the privileged Electron event", () => {
  const { sky, calls } = bar();
  let received;
  sky.on("ui", (...args) => (received = args));
  const [[method, channel, dispatch]] = calls;
  assert.deepEqual([method, channel], ["on", "ui"]);
  dispatch({ sender: {} }, "status", "Ready");
  assert.deepEqual(received, ["status", "Ready"]);
});

test("setup’s setting bridge accepts only its voice options, not instruction writes", () => {
  const calls = [];
  let sky;
  load("setup-preload.js", {
    contextBridge: { exposeInMainWorld: (_, api) => (sky = api) },
    ipcRenderer: { invoke: (...args) => calls.push(args) },
  });
  sky.invoke("set", "preferences", "Fixture", "");
  sky.invoke("set", "reviewMode", "never");
  sky.invoke("set", "voice", false);
  sky.invoke("set", "localVoice", true);
  assert.deepEqual(calls, [
    ["set", "voice", false],
    ["set", "localVoice", true],
  ]);
});

function review(decode, tall = 0, proposal = {}) {
  const sent = [];
  const handlers = {};
  const elements = { preview: { decode, naturalWidth: 240 } };
  let focused, keydown;
  load(
    "controls/review-preload.js",
    {
      ipcRenderer: {
        on: (name, handler) => (handlers[name] = handler),
        once: (name, handler) => (handlers[name] = handler),
        send: (...args) => sent.push(args),
      },
    },
    {
      documentElement: { classList: { add() {} } },
      get activeElement() {
        return elements[focused];
      },
      addEventListener(name, cb) {
        if (name === "keydown") keydown = cb;
      },
      getElementById: (id) =>
        (elements[id] ??= Object.assign(elements[id] ?? {}, {
          setAttribute() {},
          focus() {
            focused = id;
          },
          scrollHeight: id === "details" ? tall : 0,
          clientHeight: 0,
          scrollTop: 0,
        })),
      querySelector: () => ({ getBoundingClientRect: () => ({ height: 180 }) }),
    },
  );
  const ready = handlers.proposal(
    {},
    {
      picture: "sample",
      details: "<b>sample</b>",
      ...proposal,
    },
  );
  return {
    sent,
    elements,
    ready,
    page: () => handlers.page(),
    focused: () => focused,
    key: (e) => keydown?.({ ...e, preventDefault() {}, stopPropagation() {} }),
  };
}

test("a broken preview cancels the action without enabling approval", async () => {
  const { sent, elements, ready } = review(async () => {
    throw Error("unreadable sample");
  });
  await ready;
  assert.deepEqual(sent, [["parachute:review", false]]);
  assert.equal(elements.allow.onclick, undefined);
});

test("local keyboard review starts on Cancel, exposes the crop description, and Escape can only decline", async () => {
  const s = review(async () => {}, 0, {
    localKeys: true,
    alt: "Marked position: 25% across, 75% down.",
  });
  await s.ready;
  assert.equal(s.focused(), "cancel");
  assert.equal(
    s.elements.preview.alt,
    "Marked position: 25% across, 75% down.",
  );
  s.elements.allow.onclick({ isTrusted: false });
  s.key({ key: "Enter", isTrusted: true });
  assert.ok(!s.sent.some(([name]) => name === "parachute:review"));
  s.key({ key: "Escape", isTrusted: true });
  assert.deepEqual(s.sent.at(-1), ["parachute:review", false]);
});

test("approval waits for the preview and ignores synthetic clicks", async () => {
  const { promise, resolve } = Promise.withResolvers();
  const { sent, elements, ready } = review(() => promise);
  assert.deepEqual(sent, []);
  assert.equal(elements.allow.onclick, undefined);
  resolve();
  await ready;
  assert.equal(elements.details.textContent, "<b>sample</b>");
  elements.allow.onclick({ isTrusted: false });
  assert.deepEqual(sent, [["parachute:painted", 180], ["parachute:read"]]);
  elements.allow.onclick({ isTrusted: true });
  assert.deepEqual(sent.at(-1), ["parachute:review", true]);
});

test("the review preload renders the long Dry run literal as text; Run stays disabled until the end", async () => {
  const { question } = require("../app/controls/question");
  const text = "x".repeat(4500) + "<b>FINAL AMOUNT: 120</b>";
  const words = question(
    { step: { action: "preview" }, batch: [{ action: "type", text }] },
    (s) => s,
  );
  const { sent, elements, ready, page } = review(async () => {}, 900, {
    ...words,
    picture: undefined,
  });
  await ready;
  assert.ok(elements.details.textContent.endsWith(text));
  assert.equal(elements.allow.textContent, "Run");
  assert.notEqual(elements.allow.disabled, false);
  assert(!sent.some(([name]) => name === "parachute:read"));
  elements.details.clientHeight = 160;
  page();
  assert.equal(elements.details.scrollTop, 136);
  elements.details.onscroll();
  assert(!sent.some(([name]) => name === "parachute:read"));
  elements.details.scrollTop = 900;
  elements.details.onscroll();
  assert.equal(elements.allow.disabled, false);
  assert.deepEqual(sent.at(-1), ["parachute:read"]);
});
