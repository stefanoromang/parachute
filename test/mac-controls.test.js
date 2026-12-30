const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { compileFunction } = require("node:vm");
const { createAdapter } = require("../app/controls/mac");
const { Access } = require("../app/controls/platform");
const { Guard } = require("../app/controls/guard");
const { controlMap, hints, pressable } = require("../app/controls/map");
const { workflow } = require("../app/workflows");

// Synthetic Core Foundation and AX objects only. Never query the desktop.
function fixture(t, { numbers = true } = {}) {
  const point = (x, y) => ({ kind: 1, pair: [x, y] });
  const size = (w, h) => ({ kind: 2, pair: [w, h] });
  const pid = process.pid + 1;
  const win = {
    pid,
    AXRole: "AXWindow",
    AXElementBusy: false,
    AXTitle: "private window",
    AXPosition: point(-800, 0),
    AXSize: size(800, 600),
    AXChildren: [],
  };
  const app = { pid, AXFrontmost: true, AXHidden: false, AXFocusedWindow: win };
  const desktop = { AXFocusedApplication: app };
  const state = {
    trusted: true,
    app,
    win,
    desktop,
    performed: [],
    patience: new Map(),
    reads: [],
    hits: [],
  };
  function add(overrides = {}) {
    const el = {
      pid,
      AXRole: "AXButton",
      AXTitle: "Save",
      AXWindow: win,
      AXEnabled: true,
      AXElementBusy: false,
      AXPosition: point(-750 + 100 * win.AXChildren.length, 75.5),
      AXSize: size(80, 30),
      actions: ["AXPress"],
      ...overrides,
    };
    win.AXChildren.push(el);
    return el;
  }
  const button = add();
  const refs = new Map();
  function retain(ref) {
    refs.set(ref, (refs.get(ref) || 0) + 1);
    return ref;
  }
  function put(out, value) {
    if (value == null) return -25205;
    out[0] = retain(value);
    return 0;
  }
  const api = {
    AXUIElementCreateApplication: (owner) =>
      owner === pid ? retain(app) : null,
    CFGetTypeID: (ref) =>
      Array.isArray(ref) ? "array" : ref.kind ? "value" : typeof ref,
    AXUIElementGetTypeID: () => "object",
    CFArrayGetTypeID: () => "array",
    CFBooleanGetTypeID: () => "boolean",
    CFNumberGetTypeID: () => "number",
    CFNumberGetValue(ref, _, out) {
      out[0] = ref;
      return true;
    },
    CFStringGetTypeID: () => "string",
    AXValueGetTypeID: () => "value",
    CFBooleanGetValue: (flag) => flag.valueOf(),
    CFStringCreateWithCString: (_, name) => retain(name),
    CFStringGetLength: (text) => text.length,
    CFStringGetCString: (text, buf) => buf.write(text) > 0,
    CFArrayCreate: (_, keys) => retain(keys),
    CFArrayGetCount: (list) => list.length,
    CFArrayGetValueAtIndex: (list, i) => list[i],
    CFEqual: (a, b) => a === b,
    CFRetain: retain,
    CFRelease(ref) {
      const n = refs.get(ref);
      if (n === 1) refs.delete(ref);
      else refs.set(ref, n - 1);
    },
    AXValueGetValue(ref, kind, out) {
      if (ref.kind !== kind) return false;
      out.set(ref.pair);
      return true;
    },
    AXIsProcessTrusted: () => state.trusted,
    AXUIElementCreateSystemWide: () => retain(desktop),
    AXUIElementSetMessagingTimeout(el, seconds) {
      // Only a press may take longer than reading does.
      const most = el.AXRole === "AXButton" ? 0.25 : 0.04;
      if (el === desktop || seconds > most) return 1;
      state.patience.set(el, seconds);
      return 0;
    },
    AXUIElementGetPid(el, out) {
      out[0] = el.pid;
      return 0;
    },
    AXUIElementCopyAttributeValue(el, key, out) {
      state.onFocus?.();
      if (el === desktop && state.silent) return -25204;
      return put(out, el[key]);
    },
    AXUIElementCopyMultipleAttributeValues(el, keys, _, out) {
      state.reads.push({ el, keys });
      const { readError } = el;
      if (readError) return readError;
      return put(
        out,
        keys.map((key) => el[key]),
      );
    },
    AXUIElementCopyAttributeValues(el, key, start, limit, out) {
      return put(out, el[key]?.slice(start, start + limit));
    },
    AXUIElementGetAttributeValueCount(el, key, out) {
      if (!Array.isArray(el[key])) return -25205;
      out[0] = el.childCount ?? el[key].length;
      return 0;
    },
    AXUIElementCopyElementAtPosition(from, x, y, out) {
      // Asked for the whole desktop, macOS can land on Parachute's own windows and
      // run AppKit on this worker, which can end Parachute.
      assert.equal(from.pid, pid);
      state.hits.push([x, y]);
      if (x === -400 && y === 300) return put(out, state.middle);
      return put(
        out,
        state.overlay ||
          win.AXChildren.find((el) => {
            const [left, top] = el.AXPosition.pair,
              [width, height] = el.AXSize.pair;
            return left + width / 2 === x && top + height / 2 === y;
          }),
      );
    },
    AXUIElementCopyActionNames: (el, out) => put(out, el.actions),
    AXUIElementPerformAction(el, name) {
      state.performed.push([el, name]);
      // How many seconds the app takes to answer.
      if (state.takes > state.patience.get(el)) return -25204;
      return state.result || 0;
    },
  };
  const adapter = createAdapter({
    func(proto) {
      if (!numbers && proto.includes("CFNumber"))
        assert.fail("Unexpected numeric lookup");
      return api[proto.match(/(\w+)\(/)[1]];
    },
  });
  t.after(() => {
    adapter.dispose();
    assert.equal(refs.size, 0, "all copied and retained references released");
  });
  return Object.assign(state, adapter, { button, add, refs });
}

function target(ax) {
  const { window, controls } = ax.snapshot();
  return { window, control: controls[0] };
}

test("macOS returns stable opaque IDs and absolute logical coordinates", (t) => {
  const ax = fixture(t);
  const first = target(ax);
  assert.deepEqual(target(ax), first);
  assert.deepEqual(first.control, {
    id: first.control.id,
    role: "button",
    name: "Save",
    x: -750,
    y: 75.5,
    width: 80,
    height: 30,
  });
  assert.doesNotMatch(JSON.stringify(first), /private window/);
  assert.deepEqual(ax.hits[0], [-710, 90.5]);
  assert.equal(ax.matches(first), true);
  assert.deepEqual(ax.performed, []);
  assert.equal(ax.press(first), true);
  assert.deepEqual(ax.performed, [[ax.button, "AXPress"]]);
  assert.equal(ax.press(first), false);
  assert.deepEqual(target(ax), first);
  ax.dispose();
  assert.equal(ax.press(first), false);
});

test("a visible Mac button on another screen stays bound to its window without focus", (t) => {
  const ax = fixture(t);
  const at = { x: -400, y: 300 };
  ax.app.AXFrontmost = false;
  ax.desktop.AXFocusedApplication = { pid: process.pid + 2 };
  ax.middle = { pid: ax.app.pid, AXWindow: ax.win };
  const { pid: owner } = ax.app;
  assert.equal(ax.snapshot(), null);
  for (const other of [undefined, null, 0, process.pid, owner + 1])
    assert.equal(ax.snapshot({ at, owner: other }), null);
  const found = ax.snapshot({ at, owner });
  assert.ok(found);
  assert.equal(found.owner, owner);
  const control = found.controls[0];
  const request = { window: found.window, control, at, owner };
  assert.equal(ax.matches(request), true);
  assert.equal(ax.press({ ...request, at: undefined }), false);
  assert.equal(ax.press({ ...request, owner: process.pid }), false);
  for (const [object, key, changed] of [
    [ax, "middle", { ...ax.middle, AXWindow: { ...ax.win } }],
    [ax.win, "AXMinimized", true],
    [ax.app, "AXHidden", true],
    [ax.app, "AXFrontmost", true],
    [ax, "overlay", { ...ax.button }],
    [ax.button, "AXTitle", "Send"],
  ]) {
    const old = object[key];
    object[key] = changed;
    // Only the button is another one, so it can be looked for again.
    const gone = object === ax.button || key === "overlay";
    assert.equal(ax.press(request), gone ? "changed" : false, key);
    object[key] = old;
  }
  assert.equal(ax.press({ ...request, signal: { aborted: true } }), false);
  assert.equal(ax.press(request), true);
  assert.equal(ax.press(request), false);
  assert.deepEqual(ax.performed, [[ax.button, "AXPress"]]);
});

test("a sheet that asks something has the keyboard and names its buttons", (t) => {
  // These mock AX calls reply immediately; a runner pause isn't a partial tree.
  t.mock.method(performance, "now", () => 0);
  const ax = fixture(t);
  const sheet = {
    pid: ax.app.pid,
    AXRole: "AXSheet",
    AXPosition: { kind: 1, pair: [-700, 100] },
    AXSize: { kind: 2, pair: [390, 218] },
    AXChildren: [],
  };
  const inSheet = { AXWindow: undefined, AXTopLevelUIElement: sheet };
  const save = ax.add({
    ...inSheet,
    AXPosition: { kind: 1, pair: [-600, 270] },
  });
  const field = ax.add({
    ...inSheet,
    AXRole: "AXTextField",
    AXPosition: { kind: 1, pair: [-600, 120] },
  });
  // The button behind it belongs to the window, so it isn't listed.
  sheet.AXChildren.push(save, field, ax.button);
  ax.app.AXFocusedWindow = sheet;
  ax.app.AXFocusedUIElement = field;
  const at = ax.focus();
  assert.deepEqual(at.frame, { x: -700, y: 100, width: 390, height: 218 });
  assert.equal(at.field.y, 120);
  // One window only never takes a sheet for the window.
  assert.equal(at.sheet, true);
  const { window, controls } = ax.snapshot();
  assert.deepEqual(
    controls.map((c) => [c.name, c.x, c.y]),
    [["Save", -600, 270]],
  );
  const request = { window, control: controls[0] };
  // Once the sheet closes, its button is gone with it.
  ax.app.AXFocusedWindow = ax.win;
  assert.equal(ax.press(request), false);
  ax.app.AXFocusedWindow = sheet;
  assert.equal(ax.press(request), true);
  assert.deepEqual(ax.performed, [[save, "AXPress"]]);
});

test("a Mac button that only listens to the mouse is confirmed, never pressed", (t) => {
  const ax = fixture(t);
  ax.button.actions = ["AXShowMenu"];
  const request = target(ax);
  assert.equal(request.control.pointer, true);
  assert.equal(ax.matches(request), true);
  assert.equal(ax.press(request), false);
  ax.button.actions = ["AXPress"];
  assert.equal(ax.matches(request), false);
  assert.deepEqual(ax.performed, []);
  // It has no ref where only a press would do, and the pointer clicks it.
  const [item] = controlMap(
    { window: request.window, controls: [request.control] },
    { x: -800, y: 0, width: 800, height: 600 },
  );
  assert.equal(pressable(item), false);
  assert.match(hints([item]), /"button","Save"/);
  assert.equal(hints([item], undefined, { buttonsOnly: true }), "");
});

test("a Mac app that is busy for a moment is asked again, only until it is pressed", async (t) => {
  const waits = [];
  const { ax, access, jobs, windows } = screenOf(t, {
    delay: (ms) => waits.push(ms),
  });
  const { window, controls } = await access.run("snapshot");
  const target = { window, control: controls[0] };
  // How many of the next questions about the button stay without an answer.
  let missed = 0;
  Object.defineProperty(ax.button, "readError", {
    get: () => (missed-- > 0 ? -25204 : 0),
  });
  for (const [misses, answer] of [
    [2, true],
    [9, false],
  ]) {
    missed = misses;
    jobs.length = 0;
    waits.length = 0;
    assert.equal(await access.run("matches", target), answer);
    assert.equal(jobs.length, answer ? 3 : 4);
    assert.deepEqual(waits, answer ? [40, 40] : [40, 40, 40]);
  }
  // A button that did change isn't asked about twice.
  missed = 0;
  jobs.length = 0;
  ax.button.AXTitle = "Send";
  assert.equal(await access.run("matches", target), false);
  assert.equal(jobs.length, 1);
  ax.button.AXTitle = "Save";
  // Something comes over it before the next try.
  missed = 1;
  jobs.length = 0;
  const cover = { pid: ax.app.pid + 1, x: -800, y: 0, width: 800, height: 600 };
  ax.after = () => windows.unshift(cover);
  assert.equal(await access.run("press", target), false);
  assert.equal(jobs.length, 1);
  assert.deepEqual(ax.performed, []);
  windows.shift();
  ax.after = null;
  missed = 1;
  ax.takes = 2;
  assert.equal(await access.run("press", target), "sent");
  assert.equal(await access.run("press", target), false);
  assert.equal(ax.performed.length, 1);
});

test("a conditioned Mac press does not retry below the workflow fence or forward the flag", async (t) => {
  const waits = [];
  const { ax, access, jobs } = screenOf(t, {
    delay(ms) {
      waits.push(ms);
    },
  });
  const { window, controls } = await access.run("snapshot");
  const target = { window, control: controls[0] };
  const workerTargets = [];
  const press = ax.press;
  ax.press = (target) => {
    workerTargets.push(target);
    return press(target);
  };
  let late = true;
  Object.defineProperty(ax.button, "readError", {
    get() {
      if (!late) return 0;
      late = false;
      return -25204;
    },
  });
  jobs.length = 0;
  assert.equal(
    await access.run("press", { ...target, conditioned: true }),
    false,
  );
  assert.deepEqual(jobs, ["press"]);
  assert.deepEqual(waits, []);
  assert.deepEqual(ax.performed, []);
  assert(!Object.hasOwn(workerTargets[0], "conditioned"));
  late = true;
  jobs.length = 0;
  assert.equal(await access.run("press", target), true);
  assert.deepEqual(jobs, ["press", "press"]);
  assert.deepEqual(waits, [40]);
  assert.deepEqual(ax.performed, [[ax.button, "AXPress"]]);
});

test(
  "Stop while a busy Mac button is waiting cannot press it in a new request",
  { timeout: 2000 },
  async (t) => {
    const waiting = Promise.withResolvers();
    const retry = Promise.withResolvers();
    const { ax, access, jobs } = screenOf(t, {
      delay(ms) {
        assert.equal(ms, 40);
        waiting.resolve();
        return retry.promise;
      },
    });
    t.after(() => retry.resolve());
    const { window, controls } = await access.run("snapshot");
    const target = { window, control: controls[0] };
    let missed = true;
    Object.defineProperty(ax.button, "readError", {
      get: () => {
        if (!missed) return 0;
        missed = false;
        return -25204;
      },
    });

    jobs.length = 0;
    const pending = access.run("press", target);
    await waiting.promise;
    assert.deepEqual(jobs, ["press"]);
    access.close();

    // A new observation can create a fresh worker before the old wait ends.
    const fresh = await access.run("snapshot");
    retry.resolve();
    assert.equal(await pending, null);
    assert.deepEqual(jobs, ["press", "snapshot"]);
    assert.deepEqual(ax.performed, []);
    assert.equal(
      await access.run("press", {
        window: fresh.window,
        control: fresh.controls[0],
      }),
      true,
    );
    assert.deepEqual(ax.performed, [[ax.button, "AXPress"]]);
  },
);

test("macOS names the window buttons, which have no title of their own", (t) => {
  const ax = fixture(t);
  for (const AXSubrole of [
    "AXCloseButton",
    "AXMinimizeButton",
    "AXZoomButton",
    "AXFullScreenButton",
    "AXSortButton",
  ])
    ax.add({ AXTitle: undefined, AXSubrole });
  assert.deepEqual(
    ax.snapshot().controls.map((c) => c.name),
    ["Save", "Close", "Minimize", "Zoom", "Full screen"],
  );
});

test("macOS omits sensitive labels, fields, hidden and off-window controls", (t) => {
  const ax = fixture(t);
  const field = ax.add({
    AXRole: "AXTextField",
    AXValue: "private",
    AXChildren: [ax.button],
  });
  ax.add({ AXHidden: true });
  ax.add({ AXEnabled: false });
  ax.add({ AXTitle: "sk-private" });
  ax.add({ AXTitle: "Bearer abc" });
  ax.add({ AXWindow: { ...ax.win } });
  ax.add({ AXTitle: "Off screen", AXPosition: { kind: 1, pair: [1000, 0] } });
  assert.deepEqual(
    ax.snapshot().controls.map((c) => c.name),
    ["Save"],
  );
  for (const { el, keys } of ax.reads) {
    assert.ok(!keys.includes("AXValue"));
    if (el === field || el === ax.win) assert.ok(!keys.includes("AXTitle"));
  }
});

test("macOS rejects stale data, other windows, overlays and unsupported actions", (t) => {
  const ax = fixture(t);
  const request = target(ax);
  for (const key of Object.keys(request.control)) {
    const control = { ...request.control, [key]: "changed" };
    assert.equal(ax.press({ ...request, control }), false);
  }
  for (const [obj, key, value] of [
    [ax, "trusted", false],
    [ax.app, "pid", process.pid],
    [ax.app, "AXFrontmost", false],
    [ax.app, "AXHidden", true],
    [ax.app, "AXFocusedWindow", { ...ax.win }],
    [ax.win, "AXMinimized", true],
    [ax.button, "AXTitle", "Send"],
    [ax.button, "AXHidden", true],
    [ax.button, "AXEnabled", false],
    [ax.button, "AXRole", "AXLink"],
    [ax.button, "actions", []],
    [ax.button.AXPosition.pair, 0, -749],
    [ax.button.AXSize.pair, 1, 31],
    [ax, "overlay", { ...ax.button }],
  ]) {
    const old = obj[key];
    obj[key] = value;
    assert.equal(ax.matches(request), false, key);
    const gone = ![ax.app, ax.win].includes(obj) && key !== "trusted";
    assert.equal(ax.press(request), gone ? "changed" : false, key);
    obj[key] = old;
  }
  assert.deepEqual(ax.performed, []);
});

test("Mac buttons and boolean checkboxes work without numeric lookups", (t) => {
  const ax = fixture(t, { numbers: false });
  ax.add({ AXRole: "AXCheckBox", AXValue: false });
  const { window, controls } = ax.snapshot();
  assert.equal(controls[0].role, "button");
  assert.equal(controls[1].state, false);
  assert.equal(ax.matches({ window, control: controls[1] }), true);
});

test("Mac state checks stay on the same control and read only boolean choices", (t) => {
  const ax = fixture(t);
  const box = ax.add({ AXRole: "AXCheckBox", AXValue: 0 });
  ax.add({ AXRole: "AXRadioButton", AXValue: 1 });
  ax.add({ AXRole: "AXTab", AXSelected: true });
  ax.add({ AXRole: "AXMenuItem", AXExpanded: false });
  ax.add({ AXRole: "AXCheckBox", AXValue: 2 });
  ax.add({ AXRole: "AXSwitch", AXValue: "private" });
  const { window, controls } = ax.snapshot();
  assert.deepEqual(
    controls.map((c) => c.state),
    [undefined, false, true, true, false, undefined, undefined],
  );
  assert.doesNotMatch(JSON.stringify(controls), /private/);
  const original = { window, control: controls[1] };
  const checked = { window, control: { ...controls[1], state: true } };
  assert.equal(ax.matches(original), true);
  assert.equal(ax.matches(checked), false);
  box.AXValue = 1;
  assert.equal(ax.matches(original), false);
  assert.equal(ax.matches(checked), true);
  ax.win.AXChildren[1] = { ...box };
  assert.equal(ax.matches(checked), false);
  assert.deepEqual(ax.performed, []);
});

test("macOS distinguishes replacement controls and invalidates failed observations", (t) => {
  const ax = fixture(t);
  const first = target(ax);
  ax.win.AXChildren[0] = { ...ax.button };
  assert.equal(ax.press(first), "changed");
  const next = target(ax);
  assert.equal(next.window, first.window);
  assert.notEqual(next.control.id, first.control.id);
  assert.equal(ax.press(first), false);
  assert.equal(ax.matches(next), true);
  ax.trusted = false;
  assert.equal(ax.snapshot(), null);
  ax.trusted = true;
  assert.equal(ax.press(next), false);
  assert.deepEqual(ax.performed, []);
});

test("macOS accepts a caption only as a direct child of its control", (t) => {
  const ax = fixture(t);
  const request = target(ax);
  ax.overlay = { pid: ax.app.pid, AXRole: "AXStaticText", AXParent: ax.button };
  assert.equal(ax.matches(request), true);
  ax.overlay.AXRole = "AXLink";
  assert.equal(ax.matches(request), false);
  ax.overlay.AXRole = "AXImage";
  ax.overlay.AXParent = { ...ax.button };
  assert.equal(ax.matches(request), false);
  assert.deepEqual(ax.performed, []);
});

test("macOS stops after cancellation or lost focus at the last check, never retries a timeout", (t) => {
  const ax = fixture(t);
  const request = target(ax);
  const signal = { aborted: false };
  let n = 0;
  ax.onFocus = () => {
    if (++n === 2) signal.aborted = true;
  };
  assert.equal(ax.press({ ...request, signal }), false);
  n = 0;
  ax.onFocus = () => {
    if (++n === 2) ax.app.AXFrontmost = false;
  };
  assert.equal(ax.press(request), false);
  assert.deepEqual(ax.performed, []);
  ax.app.AXFrontmost = true;
  ax.result = -25206;
  assert.equal(ax.press(request), false);
  assert.equal(ax.press(request), false);
  assert.equal(ax.performed.length, 1);
});

test("a Mac button gets time to answer, and a late one was still pressed", (t) => {
  // It answers once it has shown the press, or once what it opened has closed.
  for (const [takes, answer] of [
    [0.115, true],
    [2, "sent"],
  ]) {
    const ax = fixture(t);
    ax.takes = takes;
    const request = target(ax);
    assert.equal(ax.press(request), answer);
    assert.equal(ax.press(request), false);
    assert.equal(ax.performed.length, 1);
  }
});

test("macOS limits traversal and never presses non-buttons", (t) => {
  const ax = fixture(t);
  ax.button.AXRole = "AXLink";
  for (let i = 0; i < 400; i++) ax.add({ AXRole: "AXStaticText" });
  const request = target(ax);
  assert.equal(request.control.role, "link");
  assert.equal(
    ax.reads.filter(({ keys }) => keys.includes("AXSubrole")).length,
    256,
  );
  assert.equal(ax.matches(request), true);
  assert.equal(ax.press(request), false);
  assert.deepEqual(ax.performed, []);
});

test("pointing by name looks past the first 64 Mac controls and needs a complete search", async (t) => {
  const ax = fixture(t);
  const marks = [];
  const guard = new Guard({
    access: new Access(ax),
    bounds: () => ({ x: -800, y: 0, width: 800, height: 600 }),
    showLabel: (mark) => marks.push(mark),
  });
  // A grid of distinct, visible buttons. Save is first and last.
  ax.win.AXChildren.length = 0;
  for (let i = 0; i < 65; i++) {
    ax.add({
      AXTitle: i === 0 || i === 64 ? "Save" : "Item " + i,
      AXPosition: {
        kind: 1,
        pair: [-790 + (i % 8) * 98, 10 + Math.floor(i / 8) * 50],
      },
    });
  }
  assert.equal(ax.snapshot().controls.length, 64);
  assert.equal(await guard.point("point to Save"), false);
  assert.deepEqual(marks, []);
  ax.win.AXChildren[0].AXTitle = "Close";
  assert.equal(await guard.point("point to Save"), true);
  assert.equal(marks.length, 1);
  assert.equal(marks[0].y, 708);
  // Even if the only label we saw was Save, the last node was never visited.
  while (ax.win.AXChildren.length < 257) ax.add({ AXRole: "AXStaticText" });
  assert.equal(await guard.point("point to Save"), false);
  assert.equal(marks.length, 1);
  assert.deepEqual(ax.performed, []);
});

test("a missing or timed-out Mac element cannot make another result unique", (t) => {
  for (const readError of [-25202, -25204]) {
    const ax = fixture(t);
    ax.add({ readError });
    assert.equal(ax.snapshot().controls.length, 1);
    assert.equal(ax.snapshot({ named: true }), null);
  }
});

test("macOS says which control gets the keys, without its name or text", (t) => {
  const ax = fixture(t);
  const field = ax.add({
    AXRole: "AXTextField",
    AXTitle: "private label",
    AXValue: "private words",
  });
  ax.app.AXFocusedUIElement = field;
  const first = ax.focus();
  assert.deepEqual(first, {
    window: first.window,
    frame: { x: -800, y: 0, width: 800, height: 600 },
    field: { id: first.field.id, x: -650, y: 75.5, width: 80, height: 30 },
  });
  assert.doesNotMatch(JSON.stringify(first), /private/);
  for (const { keys } of ax.reads)
    for (const key of ["AXValue", "AXTitle", "AXDescription"])
      assert(!keys.includes(key));
  // Looking at the buttons in between changes nothing.
  ax.snapshot();
  assert.deepEqual(ax.focus(), first);
  field.AXPosition.pair[1] += 40;
  assert.equal(ax.focus().field.id, first.field.id);
  assert.equal(ax.focus().field.y, 115.5);
  // Another control, or the same place in another window, gets another ID.
  ax.app.AXFocusedUIElement = { ...field };
  const next = ax.focus();
  assert.equal(next.window, first.window);
  assert.notEqual(next.field.id, first.field.id);
  // Going back to the first one is noticed, also after one missing answer.
  ax.app.AXFocusedUIElement = field;
  assert.equal(ax.focus().field.id, first.field.id);
  const { AXSize } = field;
  delete field.AXSize;
  assert.equal(ax.focus().field, null);
  field.AXSize = AXSize;
  assert.equal(ax.focus().field.id, first.field.id);
  ax.app.AXFocusedWindow = { ...ax.win };
  assert.notEqual(ax.focus().window, first.window);
});

test("macOS never guesses which control gets the keys", (t) => {
  const ax = fixture(t);
  for (const el of [
    undefined,
    ax.win,
    ax.app,
    { ...ax.button, pid: process.pid },
    { ...ax.button, AXSize: undefined },
  ]) {
    ax.app.AXFocusedUIElement = el;
    const { window, frame, field } = ax.focus();
    assert(window && frame);
    assert.equal(field, null);
  }
  ax.app.AXFocusedUIElement = ax.button;
  // The focus moved to another app while it was being read.
  let n = 0;
  ax.onFocus = () => {
    if (++n === 3) ax.app.AXFrontmost = false;
  };
  assert.equal(ax.focus(), null);
  assert.equal(ax.focus(), null);
  ax.app.AXFrontmost = true;
  ax.onFocus = null;
  assert.equal(ax.focus({ signal: { aborted: true } }), null);
  ax.trusted = false;
  assert.equal(ax.focus(), null);
});

// macOS can't say which app has the keyboard if it's Google Chrome or made with
// Electron, such as Slack or VS Code, and at first not for Safari. The app can.
test("an app that macOS doesn't name is asked itself, if it's the one in front", (t) => {
  const ax = fixture(t);
  ax.app.AXFocusedUIElement = ax.add({ AXRole: "AXTextArea" });
  const { focus, snapshot } = ax;
  const known = focus();
  const { pid: front } = ax.app;
  ax.silent = true;
  for (const options of [undefined, { front: null }, { front: 0 }]) {
    assert.equal(focus(options), null);
    assert.equal(snapshot(options), null);
  }
  assert.deepEqual(focus({ front }), known);
  // Also where every match of a name counts.
  assert.equal(snapshot({ front, named: true }).controls.length, 1);
  const { window, controls } = snapshot({ front });
  assert.deepEqual(
    controls.map((c) => c.name),
    ["Save"],
  );
  const request = { window, control: controls[0], front };
  assert.equal(ax.matches(request), true);
  // Neither Parachute's own windows nor another app.
  for (const other of [process.pid, front + 1])
    assert.equal(focus({ front: other }), null);
  assert.deepEqual(focus({ front }), known);
  // Somebody went on to another app since then.
  ax.app.AXFrontmost = false;
  assert.equal(focus({ front }), null);
  assert.equal(ax.press(request), false);
  assert.deepEqual(ax.performed, []);
  ax.app.AXFrontmost = true;
  assert.equal(ax.press(request), true);
  // What macOS says counts more, such as for a panel over that app.
  ax.silent = false;
  ax.desktop.AXFocusedApplication = { ...ax.app, AXFrontmost: false };
  assert.equal(focus({ front }), null);
});

// The real lifecycle of the worker, without starting one.
function loadAccess(
  Worker,
  ownersAt,
  { delay, front = () => null, windowID = () => null } = {},
) {
  const load = (name) => {
    if (name === "node:worker_threads") return { Worker };
    if (name === "node:timers/promises")
      return { setTimeout: delay ?? require(name).setTimeout };
    if (name === "./front") return { frontApp: front };
    assert.equal(name, "./window-mac");
    return Object.assign(windowID, { ownersAt });
  };
  load.resolve = () => "synthetic";
  const filename = require.resolve("../app/controls/platform");
  return compileFunction(
    readFileSync(filename, "utf8") +
      "\nreturn module.exports.platformAccess();",
    ["require", "process", "module"],
    { filename },
  )(load, { platform: "darwin", pid: process.pid }, {});
}
// Everything a Mac shows, front to back. The worker is the real one, with a
// synthetic app behind it.
function screenOf(t, options) {
  const ax = fixture(t);
  const jobs = [];
  class Worker extends EventEmitter {
    postMessage({ method, target }) {
      if (method === "close") {
        ax.dispose();
        return queueMicrotask(() => this.emit("exit", 0));
      }
      jobs.push(method);
      const answer = ax[method](target);
      ax.after?.();
      queueMicrotask(() => this.emit("message", answer));
    }
  }
  const windows = [{ pid: ax.app.pid, x: -800, y: 0, width: 800, height: 600 }];
  const access = loadAccess(
    Worker,
    (points) => {
      if (!windows.length) throw Error("No answer");
      return points.map(
        ({ x, y }) =>
          windows.find(
            (w) =>
              x >= w.x && x < w.x + w.width && y >= w.y && y < w.y + w.height,
          )?.pid ?? null,
      );
    },
    {
      front: () => ({ pid: ax.app.pid }),
      windowID: (owner, frame) =>
        windows.filter(
          (w) =>
            w.pid === owner &&
            Object.keys(frame).every((k) => w[k] === frame[k]),
        ).length === 1
          ? "17"
          : null,
      ...options,
    },
  );
  t.after(() => access.close());
  return { ax, access, jobs, windows };
}
const names = (snapshot) => snapshot.controls.map((c) => c.name);

test("a workflow's final Mac recheck catches the original AX object returning under a different title", async (t) => {
  const { ax, access, jobs } = screenOf(t);
  const guard = new Guard({
    access,
    bounds: () => ({ x: -800, y: 0, width: 800, height: 600 }),
    read: async () => "fixture",
    clicks: () => 0,
    strokes: () => 0,
  });
  ax.win.AXMinimized = false;
  ax.button.AXChildren = [];
  ax.after = () => {
    if (jobs.at(-1) === "matches") ax.win.AXChildren = [];
  };
  const directory = mkdtempSync(join(tmpdir(), "parachute-ax-wait-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  await workflow('save workflow watch ["wait gone Save","press tab"]', {
    directory,
  });
  let rechecked = false;
  await assert.rejects(
    workflow("run workflow watch", {
      directory,
      guard,
      async run(steps, resolve) {
        const check = async () => {};
        await resolve(steps[0], check); // Verified present, then verified absent.
        await resolve(steps[1], check); // Still absent before the simulated approval.
        ax.button.AXTitle = "Renamed";
        ax.win.AXChildren = [ax.button]; // Same AX reference, not a replacement.
        rechecked = true;
        await guard.observation.beforeInput(); // No input driver in this fixture.
      },
    }),
    /workflow target changed/i,
  );
  assert(rechecked);
  assert.deepEqual(ax.performed, []);
  guard.reset(false, { keepWarm: true });
  assert.equal(ax.refs.size, 0);
});

test("wait gone and a Mac checkbox share one verified identity, not a state inferred from the strict walk", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "parachute-ax-checked-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  await workflow(
    'save workflow review ["wait gone Loading","expect checked Preview","click Preview"]',
    { directory },
  );
  await workflow('save workflow toggle ["wait gone Loading","click Preview"]', {
    directory,
  });
  for (const scenario of [
    "checked",
    "toggle",
    "wrong",
    "missing",
    "replacement",
    "between reads",
    "reappeared",
    "reappeared between reads",
    "moved window",
    "ignored",
  ]) {
    const { ax, access, jobs } = screenOf(t);
    ax.win.AXMinimized = false;
    Object.assign(ax.button, { AXTitle: "Loading", AXChildren: [] });
    const box = ax.add({
      AXRole: "AXCheckBox",
      AXTitle: "Preview",
      AXChildren: [],
      AXValue: scenario === "missing" ? undefined : scenario !== "wrong",
    });
    let gone = false,
      clicks = 0,
      afterGone = 0,
      injected = false;
    ax.after = () => {
      if (!gone && jobs.at(-1) === "matches") {
        gone = true;
        ax.win.AXChildren = [box];
      } else if (
        gone &&
        jobs.at(-1) === "snapshot" &&
        ++afterGone === 2 &&
        scenario === "reappeared between reads"
      ) {
        ax.win.AXChildren = [ax.button, box];
      } else if (
        gone &&
        !injected &&
        jobs.at(-1) === "snapshot" &&
        ax.reads.some(({ el, keys }) => el === box && keys.includes("AXValue"))
      ) {
        injected = true;
        if (scenario === "between reads") ax.win.AXChildren = [{ ...box }];
        if (scenario === "reappeared") ax.win.AXChildren = [ax.button, box];
        if (scenario === "reappeared between reads") ax.win.AXChildren = [box];
        if (scenario === "moved window")
          ax.win.AXSize = { kind: 2, pair: [799, 600] };
      }
    };
    const guard = new Guard({
      access,
      bounds: () => ({ x: -800, y: 0, width: 800, height: 600 }),
      read: async () => (clicks ? "changed picture" : "before"),
      patchMatches: (a, b) => a === b,
      delay: async () => {},
      clicks: () => 0,
      strokes: () => 0,
      approve: async () => {
        if (scenario === "replacement") ax.win.AXChildren = [{ ...box }];
        return true;
      },
    });
    const run = workflow(
      "run workflow " +
        (["toggle", "ignored"].includes(scenario) ? "toggle" : "review"),
      {
        directory,
        guard,
        async run(steps, resolve) {
          const check = async () => {};
          for (const step of steps) {
            const action = await resolve(step, check);
            if (!action) continue;
            const before = await guard.before(action, check, {
              requireReview: true,
            });
            await guard.observation.beforeInput();
            await guard.recheck(before, action);
            assert.equal(
              before.target.control.state,
              true,
              "click keeps the actual positive state",
            );
            clicks++;
            if (scenario !== "ignored") box.AXValue = false;
            await guard.after(action, null, {
              target: before.target,
              arrived: true,
            });
          }
        },
      },
    );
    if (!["checked", "toggle", "ignored"].includes(scenario)) {
      await assert.rejects(
        run,
        /matching control|target changed|window changed|all controls/,
      );
      assert.equal(clicks, 0);
    } else {
      assert.equal(
        await run,
        scenario === "ignored"
          ? "Couldn’t confirm the result. Workflow paused."
          : "Workflow complete",
      );
      assert.equal(clicks, 1);
    }
    guard.reset();
  }
});

test("a Mac window or node must explicitly report not busy both during and after the strict walk", (t) => {
  const ax = fixture(t);
  ax.win.AXMinimized = false;
  ax.button.AXChildren = [];
  const strict = () => ax.snapshot({ named: true, strict: true });
  assert.equal(strict()?.complete, true);
  for (const el of [ax.win, ax.button]) {
    ax.win.AXChildren = el === ax.win ? [] : [ax.button];
    for (const value of [
      true,
      undefined,
      "false",
      { kind: 5, pair: [-25204] },
    ]) {
      el.AXElementBusy = value;
      assert.notEqual(strict()?.complete, true);
    }
    let reads = 0;
    Object.defineProperty(el, "AXElementBusy", {
      configurable: true,
      get: () => ++reads >= 2,
    });
    assert.notEqual(strict()?.complete, true);
    assert(reads >= 2);
    Object.defineProperty(el, "AXElementBusy", {
      configurable: true,
      writable: true,
      value: false,
    });
  }
  ax.button.AXElementBusy = true;
  assert.deepEqual(names(ax.snapshot({ named: true })), ["Save"]);
});

test("strict Mac titles are literal; normal named scans can still normalize them", (t) => {
  const ax = fixture(t);
  ax.win.AXMinimized = false;
  ax.button.AXChildren = [];
  ax.button.AXTitle = "Save now";
  const raw = ax.snapshot({ named: true, strict: true });
  ax.button.AXTitle = "Save  now";
  assert.equal(
    ax.matches({ window: raw.window, control: raw.controls[0] }),
    false,
  );
  for (const title of [
    "Save  now",
    " Save now",
    "Save now ",
    "Save\u00a0now",
  ]) {
    ax.button.AXTitle = title;
    assert.notEqual(
      ax.snapshot({ named: true, strict: true })?.complete,
      true,
      title,
    );
    assert.deepEqual(names(ax.snapshot({ named: true })), ["Save now"]);
  }
});

test("strict Mac observations and live matches never request AXValue or a field's content", (t) => {
  const ax = fixture(t);
  ax.win.AXMinimized = false;
  ax.button.AXChildren = [];
  ax.button.AXRole = "AXCheckBox";
  ax.button.AXValue = "private fixture";
  const strict = () => ax.snapshot({ named: true, strict: true });
  const view = strict();
  assert.equal(view?.complete, true);
  assert.equal(
    ax.matches({ window: view.window, control: view.controls[0] }),
    true,
  );
  assert(!ax.reads.some(({ keys }) => keys.includes("AXValue")));
  ax.button.AXRole = "AXTextField";
  ax.button.AXSubrole = "AXSecureTextField";
  ax.reads.length = 0;
  assert.equal(strict(), null);
  assert(
    !ax.reads.some(
      ({ el, keys }) =>
        el === ax.button &&
        keys.some((k) => ["AXValue", "AXTitle", "AXDescription"].includes(k)),
    ),
  );
  assert.equal(ax.refs.size, 0);
  // The existing positive named state scan is unchanged.
  ax.button.AXRole = "AXCheckBox";
  delete ax.button.AXSubrole;
  ax.button.AXValue = true;
  assert.equal(ax.snapshot({ named: true }).controls[0].state, true);
});

test("a strict Mac map can recheck a boolean only on an ordinarily observed stateful native control", (t) => {
  const ax = fixture(t);
  ax.win.AXMinimized = false;
  Object.assign(ax.button, {
    AXRole: "AXCheckBox",
    AXChildren: [],
    AXValue: false,
  });
  const values = () =>
    ax.reads.filter(({ keys }) => keys.includes("AXValue")).length;
  const strict = () => ax.snapshot({ named: true, strict: true });
  const ordinary = ax.snapshot({ named: true });
  const original = { window: ordinary.window, control: ordinary.controls[0] };
  assert.equal(original.control.state, false);
  ax.reads.length = 0;
  strict();
  const again = strict();
  assert.equal(again.complete, true);
  const plain = { window: again.window, control: again.controls[0] };
  assert.equal(plain.control.state, undefined);
  assert.equal(ax.matches(plain), true);
  assert.equal(values(), 0, "strict rows and plain matches stay value-free");
  assert.equal(
    ax.matches({ ...plain, control: { ...plain.control, state: true } }),
    false,
  );
  assert.equal(ax.matches(original), true);
  ax.button.AXValue = true;
  assert.equal(
    ax.matches({ ...plain, control: { ...plain.control, state: true } }),
    true,
    "a post-click expectation needs fresh evidence too",
  );
  for (const changed of [true, 2, undefined, "private fixture"]) {
    ax.button.AXValue = changed;
    assert.equal(
      ax.matches(original),
      false,
      "a missing or changed live value cannot satisfy false",
    );
  }
  ax.button.AXValue = false;
  ax.reads.length = 0;
  ax.button.AXRole = "AXRadioButton";
  assert.equal(ax.matches(original), false);
  ax.button.AXRole = "AXTextField";
  ax.button.AXSubrole = "AXSecureTextField";
  assert.equal(ax.matches(original), false);
  assert.equal(values(), 0, "role changes do not authorize any state read");
  ax.button.AXRole = "AXCheckBox";
  delete ax.button.AXSubrole;
  const hits = ax.hits.length;
  Object.defineProperty(ax.button, "AXRole", {
    configurable: true,
    get: () => (ax.hits.length === hits ? "AXCheckBox" : "AXTextField"),
  });
  assert.equal(
    ax.matches(original),
    false,
    "a role change during the native hit test cancels the read",
  );
  assert.equal(values(), 0);
  Object.defineProperty(ax.button, "AXRole", {
    configurable: true,
    writable: true,
    value: "AXCheckBox",
  });
  ax.win.AXChildren = [{ ...ax.button }];
  const replacement = strict().controls[0];
  assert.notEqual(replacement.id, original.control.id);
  assert.equal(
    ax.matches({
      window: plain.window,
      control: { ...replacement, state: false },
    }),
    false,
  );
  assert.equal(values(), 0);
  ax.win.AXChildren[0].AXValue = 2;
  assert.equal(ax.snapshot({ named: true }).controls[0].state, undefined);
  strict();
  ax.win.AXChildren[0].AXValue = true;
  ax.reads.length = 0;
  assert.equal(
    ax.matches({
      window: plain.window,
      control: { ...replacement, state: true },
    }),
    false,
  );
  assert.equal(
    values(),
    0,
    "an indeterminate ordinary observation does not establish eligibility",
  );
  assert.deepEqual(ax.performed, []);
});

test("Mac strict identities stay in one window and fail closed rather than evicting a missing reference", (t) => {
  const ax = fixture(t);
  ax.win.AXMinimized = false;
  ax.button.AXChildren = [];
  const strict = () => ax.snapshot({ named: true, strict: true });
  const first = strict();
  ax.win.AXChildren = [];
  assert.equal(strict()?.complete, true);
  // A non-strict observation between checks must not erase the strict identity.
  ax.snapshot();
  ax.win.AXChildren = [ax.button];
  assert.equal(strict().controls[0].id, first.controls[0].id);
  const other = { ...ax.win };
  ax.app.AXFocusedWindow = ax.button.AXWindow = other;
  assert.equal(strict(), null);
  assert.equal(ax.refs.size, 0);
  ax.app.AXFocusedWindow = ax.button.AXWindow = ax.win;
  assert.notEqual(strict().controls[0].id, first.controls[0].id);
  let exhausted = false;
  for (let i = 0; i <= 256; i++) {
    ax.win.AXChildren = [{ ...ax.button }];
    if (strict()?.complete !== true) {
      exhausted = true;
      break;
    }
  }
  assert(exhausted, "distinct native refs across reads must be bounded");
  assert.equal(
    ax.refs.size,
    0,
    "budget failure releases the entire observation",
  );
});

test("a strict Mac read releases previously missing identities on cancellation or its native deadline", (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const ax = fixture(t);
  ax.win.AXMinimized = false;
  ax.button.AXChildren = [];
  const strict = (signal) => ax.snapshot({ named: true, strict: true, signal });
  for (const cancel of [true, false]) {
    ax.win.AXChildren = [ax.button];
    assert.equal(strict()?.complete, true);
    ax.win.AXChildren = [];
    assert.equal(strict()?.complete, true);
    assert(ax.refs.has(ax.button));
    const stop = new AbortController();
    ax.onFocus = () => (cancel ? stop.abort() : (now += 200));
    assert.equal(strict(stop.signal), null);
    assert.equal(ax.refs.size, 0);
    ax.onFocus = null;
  }
});

test("a strict Mac read accounts for every AX child, not just the visible list", async (t) => {
  const { ax, access } = screenOf(t);
  const strict = () => access.run("snapshot", { named: true, strict: true });
  const ordinary = await access.run("snapshot", { named: true });
  ax.win.AXMinimized = false;
  ax.win.AXVisibleChildren = [];
  ax.button.AXChildren = [];
  const first = await strict();
  assert.equal(first?.complete, true);
  assert.deepEqual(first.controls, ordinary.controls);
  assert.equal(first.window, ordinary.window);
  assert.deepEqual(first.frame, { x: -800, y: 0, width: 800, height: 600 });
  assert.equal(
    await access.run("matches", {
      window: first.window,
      control: first.controls[0],
    }),
    true,
  );
  const named = await access.run("snapshot", { named: true });
  assert.deepEqual(named.controls, []);
  assert.equal(named.complete, undefined);
  ax.win.AXChildren = [];
  const empty = await strict();
  assert.equal(empty?.complete, true);
  assert.equal(empty.window, first.window);
  assert.deepEqual(empty.controls, []);
  assert.deepEqual(ax.performed, []);
});

test("a filtered, stale or partial Mac scan cannot certify absence", async (t) => {
  const { ax, access, windows } = screenOf(t);
  const strict = () => access.run("snapshot", { named: true, strict: true });
  ax.win.AXMinimized = false;
  ax.button.AXChildren = [];
  for (const change of [
    { AXHidden: true },
    { AXEnabled: false },
    { AXRole: undefined },
    { AXRole: "AXTextField" },
    { AXRole: "AXUnknown" },
    { AXRole: "AXGroup" },
    { AXTitle: "Password" },
    { AXTitle: undefined },
    { AXSize: undefined },
    { AXWindow: undefined },
    { AXChildren: undefined },
    { childCount: 1 },
    { AXSize: { kind: 2, pair: [2, 24] } },
    { AXHidden: { kind: 5, pair: [-25204] } },
    { pid: ax.app.pid + 2 },
    { readError: -25204 },
  ]) {
    ax.win.AXChildren = [{ ...ax.button, ...change }];
    assert.notEqual((await strict())?.complete, true);
  }
  ax.win.AXChildren = undefined;
  ax.win.AXVisibleChildren = [];
  assert.notEqual((await strict())?.complete, true);
  ax.win.AXChildren = Array(257).fill(ax.button);
  assert.notEqual((await strict())?.complete, true);
  ax.win.AXChildren = [ax.button];
  ax.overlay = { ...ax.button };
  assert.notEqual((await strict())?.complete, true);
  ax.overlay = null;
  ax.after = () =>
    windows.unshift({
      pid: process.pid,
      x: -760,
      y: 60,
      width: 60,
      height: 60,
    });
  assert.notEqual((await strict())?.complete, true);
  ax.after = null;
  windows.shift();
  assert.equal((await strict())?.complete, true);
  ax.win.AXChildren = [];
  windows.push({ ...windows[0] });
  assert.notEqual((await strict())?.complete, true);
  windows.pop();
  ax.app.AXFrontmost = false;
  ax.middle = { pid: ax.app.pid, AXWindow: ax.win };
  const at = { x: -400, y: 300 };
  assert.notEqual(
    (await access.run("snapshot", { named: true, strict: true, at }))?.complete,
    true,
  );
  assert.deepEqual(ax.performed, []);
});

test("Parachute tells its Mac worker which app is in front", async (t) => {
  let app;
  const { ax, access } = screenOf(t, { front: () => app });
  ax.silent = true;
  assert.equal(await access.run("snapshot"), null);
  assert.equal(await access.focus(), null);
  app = { id: "chat", pid: ax.app.pid };
  assert.equal((await access.focus()).frame.x, -800);
  const { window, controls } = await access.run("snapshot");
  const target = { window, control: controls[0] };
  assert.equal(await access.run("matches", target), true);
  // The person went to another app, and macOS knows it before that app does.
  app = { id: "mail", pid: ax.app.pid + 1 };
  assert.equal(await access.run("press", target), false);
  app = { id: "chat", pid: ax.app.pid };
  assert.equal(await access.run("press", target), true);
});

test("a window that appears over a Mac button during a scan leaves only that button out", async (t) => {
  const { ax, access, jobs, windows } = screenOf(t);
  ax.add({ AXTitle: "Open" });
  const all = await access.run("snapshot");
  assert.deepEqual(names(all), ["Save", "Open"]);
  const target = { window: all.window, control: all.controls[0] };
  assert.equal(await access.run("matches", target), true);
  for (const pid of [process.pid, ax.app.pid + 1]) {
    // Such as Parachute's own bar, or a message from another app.
    const cover = { pid, x: -760, y: 60, width: 60, height: 60 };
    ax.after = () => windows.unshift(cover);
    assert.deepEqual(names(await access.run("snapshot")), ["Open"]);
    windows.shift();
    assert.equal(await access.run("matches", target), false);
    ax.after = null;
    // It's there already, so the button isn't asked for anything.
    jobs.length = 0;
    assert.equal(await access.run("press", target), false);
    assert.deepEqual(jobs, []);
    windows.shift();
  }
  assert.deepEqual(ax.performed, []);
  assert.equal(await access.run("press", target), true);
  assert.deepEqual(ax.performed, [[ax.button, "AXPress"]]);
});

test("a Mac window in the background has to be on top at the chosen point", async (t) => {
  const { ax, access, jobs, windows } = screenOf(t);
  const at = { x: -400, y: 300 };
  ax.app.AXFrontmost = false;
  ax.middle = { pid: ax.app.pid, AXWindow: ax.win };
  const { window, controls } = await access.run("snapshot", { at });
  const target = { at, window, control: controls[0] };
  for (const pid of [process.pid, ax.app.pid + 1]) {
    windows.unshift({ pid, ...at, width: 10, height: 10 });
    jobs.length = 0;
    assert.equal(await access.run("matches", target), false);
    assert.equal(await access.run("press", target), false);
    assert.deepEqual(jobs, []);
    assert.equal(await access.run("snapshot", { at }), null);
    windows.shift();
    // It can also come while the worker looks.
    ax.after = () => windows.unshift({ pid, ...at, width: 10, height: 10 });
    assert.equal(await access.run("snapshot", { at }), null);
    ax.after = null;
    windows.shift();
  }
  assert.deepEqual(ax.performed, []);
});

test("a Mac that doesn't say what is on top makes the old target unusable", async (t) => {
  const { ax, access, windows } = screenOf(t);
  const { window, controls } = await access.run("snapshot");
  const target = { window, control: controls[0] };
  const [front] = windows.splice(0);
  assert.equal(await access.run("matches", target), null);
  assert.equal(await access.run("snapshot"), null);
  windows.push(front);
  assert.equal(await access.run("press", target), null);
  assert.deepEqual(ax.performed, []);
});

// The first start after the Mac did took longer than an answer may, so the box
// with the keyboard stayed unknown and the first request paused.
test("a Mac worker starts early, keeps nothing and is asked again after a slow start", async (t) => {
  const bounds = { x: 0, y: 0, width: 1200, height: 800 };
  const workers = [];
  class Worker extends EventEmitter {
    jobs = [];
    constructor() {
      super();
      workers.push(this);
    }
    postMessage({ method }) {
      this.jobs.push(method);
      if (method === "close") return queueMicrotask(() => this.emit("exit", 0));
      if (this.answers) queueMicrotask(() => this.emit("message", focus));
    }
    terminate() {}
  }
  const focus = { window: "editor", frame: { ...bounds }, field: null };
  const access = loadAccess(Worker);
  t.after(() => access.close());
  // Opening the bar starts both. That asks nothing and reads nothing.
  const { signal } = new AbortController();
  const warmed = access.warm(signal);
  assert.equal(workers.length, 2);
  workers.forEach((worker) => worker.emit("online"));
  assert.equal(await warmed, true);
  assert.equal(access.warm(signal), undefined);
  // The request that starts now keeps them. Stop doesn't.
  access.close({ keepWarm: true });
  assert.deepEqual(
    workers.map(({ jobs }) => jobs),
    [[], []],
  );
  workers[1].answers = true;
  assert.deepEqual(await access.focus(), focus);
  // Once asked, it holds references, so it ends with its request.
  access.close({ keepWarm: true });
  assert.deepEqual(workers[1].jobs, ["focus", "close"]);
  access.close();
  assert.deepEqual(workers[0].jobs, ["close"]);

  // Without an answer in time, the next one is asked once it runs.
  const guard = new Guard({
    access,
    bounds: () => bounds,
    // Nobody clicked or pressed anything meanwhile.
    clicks: () => 0,
    strokes: () => 0,
  });
  const pending = guard.focusedIn();
  await new Promise((resolve) => setTimeout(resolve, 700));
  assert.equal(workers.length, 5);
  assert.deepEqual(workers[2].jobs, ["focus", "close"]);
  const [, , , , next] = workers;
  next.answers = true;
  next.emit("online");
  assert.equal((await pending).window, "editor");
});
