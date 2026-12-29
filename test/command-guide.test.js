const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const { translate } = require("../app/i18n");
const { languageCatalog } = require("../app/languages");
const { local } = require("../app/commands");
const { scopedBatch } = require("../app/window-only");

// Run the Settings renderer and its actual button builders. Only the DOM and
// the boundaries to the bar, Electron and browser services are stand-ins.
function guide(saved = {}) {
  const prefs = {
    platform: "darwin",
    locale: "en",
    language: "auto",
    languages: languageCatalog(),
    permissions: {},
    shortcutKeys: [],
    reviewMode: "matters",
    ...saved,
  };
  const effects = [];
  const uiEvents = [];
  const frames = [];
  const effect = (name) => () => effects.push(name);
  let focused = true;
  const document = { hasFocus: () => focused };
  const window = new EventTarget();
  const panelEvents = new Map();
  function element(tag) {
    return {
      tag,
      children: [],
      value: "",
      scrollTop: 0,
      attributes: new Map(),
      classList: { toggle() {}, remove() {} },
      append(...nodes) {
        for (const node of nodes)
          if (typeof node === "object") node.parent = this;
        this.children.push(...nodes);
      },
      replaceChildren(...nodes) {
        this.children = [];
        this.append(...nodes);
      },
      after(node) {
        node.parent = this.parent;
        this.parent.children.splice(
          this.parent.children.indexOf(this) + 1,
          0,
          node,
        );
      },
      remove() {
        if (!this.parent) return;
        this.parent.children.splice(this.parent.children.indexOf(this), 1);
        this.parent = null;
      },
      closest(selector) {
        assert.equal(selector, "[hidden]");
        return this.hidden ? this : this.parent?.closest(selector);
      },
      set textContent(value) {
        this.children = [value];
      },
      get textContent() {
        return this.children.map((n) => n.textContent ?? n).join("");
      },
      setAttribute(k, v) {
        this.attributes.set(k, String(v));
        if (k === "hidden") this.hidden = true;
      },
      getAttribute(k) {
        return this.attributes.get(k) ?? null;
      },
      removeAttribute(k) {
        this.attributes.delete(k);
      },
      querySelectorAll(selector) {
        return this.children.flatMap((n) => {
          if (typeof n !== "object") return [];
          const match = selector.split(/,\s*/).some((s) => {
            const attr = /^\[([\w-]+)(?:="?([^"\]]+)"?)?\]$/.exec(s);
            if (attr)
              return attr[2] === undefined
                ? n.attributes.has(attr[1])
                : n.getAttribute(attr[1]) === attr[2];
            const [tag, cls] = s.split(".");
            return (
              (!tag || tag === n.tag) &&
              (!cls || n.className?.split(" ").includes(cls))
            );
          });
          return [...(match ? [n] : []), ...n.querySelectorAll(selector)];
        });
      },
      querySelector(selector) {
        return this.querySelectorAll(selector)[0];
      },
      contains(node) {
        return node === this || (!!node?.parent && this.contains(node.parent));
      },
      getBoundingClientRect: () =>
        tag === "section" ? { top: 0, bottom: 160 } : { top: 80, bottom: 118 },
      focus() {
        document.activeElement = this;
      },
      scrollIntoView(options) {
        this.scrolled = options.block;
      },
      click() {
        if (!this.disabled) return this.onclick?.();
      },
      addEventListener() {},
    };
  }
  document.createElement = element;
  document.createElementNS = (_, tag) => element(tag);
  const root = element("section");
  const modeLabel = element("small");
  const input = element("input");
  input.value = "unfinished request";
  const gear = element("button");
  const context = vm.createContext({
    prefs,
    document,
    input,
    panel: Object.assign(element("main"), {
      addEventListener: (name, fn) => panelEvents.set(name, fn),
    }),
    $: (id) =>
      ({ settings: root, gear, "control-mode": modeLabel })[id] ||
      root.querySelector(`[id="${id}"]`),
    window,
    requestAnimationFrame: (fn) => frames.push(fn),
    sky: {
      on(name, fn) {
        if (name === "ui") uiEvents.push(fn);
      },
      invoke(name) {
        effects.push(name);
        return new Promise(() => {});
      },
      send: (name) => effects.push(name),
    },
    navigator: {
      clipboard: { write: effect("clipboard"), writeText: effect("clipboard") },
      mediaDevices: {
        getUserMedia: effect("microphone"),
        getDisplayMedia: effect("screen"),
      },
    },
    fetch: effect("network"),
    tr: (text, values) => translate(prefs.locale, text, values),
    refresh() {},
    stopListening() {},
    closeSheet() {},
    fail: assert.fail,
  });
  for (const file of ["ui", "settings"])
    vm.runInContext(
      readFileSync(require.resolve("../app/" + file), "utf8"),
      context,
    );
  const open = (name = "main") => context.openSettings(name);
  const button = (name) =>
    root
      .querySelectorAll("button")
      .find(
        (n) =>
          !n.closest("[hidden]") &&
          (n.textContent.includes(name) ||
            n.getAttribute("aria-label") === name),
      );
  const search = (query) => {
    const field = root.querySelector("input.find");
    assert.ok(field, "The guide has a search field");
    field.focus();
    field.value = query;
    field.oninput();
    return field;
  };
  const preview = (name) => {
    const row = button(name);
    assert.ok(row, "Preview button for " + name);
    assert.equal(row.type, "button", "Enter or Space previews, never submits");
    row.focus();
    row.click();
    assert.equal(row.getAttribute("aria-expanded"), "true");
    const note = root.querySelector(
      `[id="${row.getAttribute("aria-controls")}"]`,
    );
    assert.ok(
      note && !note.hidden,
      "The selected effect is visible beside the phrase",
    );
    return note.textContent;
  };
  assert.deepEqual(effects, ["settings"], "Only the initial Settings read");
  effects.length = 0;
  return {
    open,
    root,
    button,
    search,
    preview,
    document,
    prefs,
    context,
    effects,
    barEvent: (name, target) => panelEvents.get(name)?.({ type: name, target }),
    paint: () => frames.splice(0).forEach((fn) => fn()),
    focusWindow(next) {
      focused = next;
      window.dispatchEvent(new Event(next ? "focus" : "blur"));
    },
    emitUi: (...args) => uiEvents.forEach((fn) => fn(...args)),
    input,
  };
}

test("an open Instructions editor follows a remembered line but never replaces an unsaved draft", async () => {
  const { context, root, prefs, open, button } = guide({
    preferences: "Original",
  });
  open("instructions");
  const area = root.querySelector("textarea");
  context.applyPrefs({ ...prefs, preferences: "Original\nApproved" });
  assert.equal(area.value, "Original\nApproved");
  area.value = "My edit";
  context.applyPrefs({ ...prefs, preferences: "Original\nApproved\nLater" });
  assert.equal(area.value, "My edit");
  const writes = [];
  context.sky.invoke = (...args) => {
    writes.push(args);
    return new Promise(() => {});
  };
  await button("Save").onclick({ isTrusted: false });
  assert.deepEqual(writes, []);
  button("Save").onclick({ isTrusted: true });
  assert.deepEqual(writes, [
    ["set", "preferences", "My edit", "Original\nApproved"],
  ]);
});

test("main Settings opens the guide; Back returns to the row that opened it", () => {
  const { open, root, button, document, context } = guide();
  for (const parent of ["main", "more"]) {
    open(parent);
    root.scrollTop = 32;
    const route = button("What you can say");
    assert.ok(route, "Guide reachable from " + parent);
    route.click();
    const steps = root.querySelectorAll("ol")[0]?.querySelectorAll("li") || [];
    assert.equal(steps.length, 3);
    assert.match(steps[0].textContent, /Your AI/);
    assert.match(steps[1].textContent, /typ.*microphone/i);
    assert.match(steps[2].textContent, /Allow.*Stop/i);
    const field = root.querySelector("input.find");
    assert.equal(
      document.activeElement,
      field,
      "Opening the guide focuses search",
    );
    field.value = "clipboard";
    field.oninput();
    if (parent === "main") button("Back").click();
    else context.settingsBack(); // Escape uses the same route as Back.
    assert.equal(document.activeElement, button("What you can say"));
    assert.equal(root.scrollTop, 32);
    document.activeElement.click();
    assert.equal(
      root.querySelector("input.find").value,
      "",
      "A new visit starts unfiltered",
    );
  }
});

test("the control selector waits for main to accept a mode, and keeps the draft and keyboard focus", async () => {
  const { open, root, input, context, document, prefs } = guide();
  const calls = [];
  const decision = Promise.withResolvers();
  context.sky.invoke = (...args) => (calls.push(args), decision.promise);
  open();
  const selector = () => root.querySelector("select");
  const field = selector();
  assert.ok(field, "Settings has a native mode selector");
  assert.equal(
    root.querySelector(`[for="${field.getAttribute("id")}"]`).textContent,
    "Control mode",
  );
  assert.deepEqual(
    field.children.map((n) => [n.getAttribute("value"), n.textContent]),
    [
      ["drive", "Drive"],
      ["guide", "Guide"],
      ["dry-run", "Dry run"],
    ],
  );
  assert.equal(field.value, "drive");
  field.focus();
  field.value = "guide";
  const saving = field.onchange({ isTrusted: true });
  assert.deepEqual(calls, [["set", "controlMode", "guide"]]);
  assert.equal(
    selector().value,
    "drive",
    "unconfirmed Guide is not protection",
  );
  decision.resolve({ ...prefs, controlMode: "guide" });
  await saving;
  assert.equal(document.activeElement, selector());
  assert.equal(selector().value, "guide");
  const detail = () =>
    root.querySelector(`[id="${selector().getAttribute("aria-describedby")}"]`)
      .textContent;
  assert.match(detail(), /can’t click or type/i);
  context.sky.invoke = async () => {
    throw Error("That setting couldn’t be changed.");
  };
  selector().value = "dry-run";
  await selector().onchange({ isTrusted: true });
  assert.equal(selector().value, "guide");
  assert.ok(root.querySelector('[role="alert"]').textContent);
  context.applyPrefs({ ...prefs, controlMode: "dry-run" });
  assert.match(detail(), /waits.*Run/);
  assert.match(detail(), /sensitive.*approval/i);
  assert.equal(input.value, "unfinished request");
});

for (const [id, name] of [
  ["anthropic", "Anthropic"],
  ["openrouter", "OpenRouter"],
])
  test(`${name} reconnect stays focusable through a refused check and never follows the user away`, async () => {
    const g = guide({
      locale: "ko",
      provider: "chatgpt",
      models: { [id]: "fixture" },
      credentials: {
        anthropic: { saved: true },
        openrouter: { env: "OPENROUTER_API_KEY" },
      },
    });
    const calls = [],
      refusal = "This key can’t use that model. Choose another one.";
    let check;
    g.context.sky.invoke = (...args) => {
      calls.push(args);
      return (check = Promise.withResolvers()).promise;
    };
    g.open("switch");
    const choice = g.button(name),
      elsewhere = g.button(id === "anthropic" ? "OpenRouter" : "Anthropic");
    const press = () => choice.onclick({ isTrusted: true, detail: 0 });
    choice.focus();
    const pending = press();
    assert.ok(
      !choice.disabled,
      "a pending button must keep its native tab stop",
    );
    assert.equal(choice.getAttribute("aria-busy"), "true");
    assert.equal(choice.getAttribute("aria-disabled"), "true");
    assert.ok(choice.textContent.includes(translate("ko", "Checking…")));
    g.context.applyPrefs({ ...g.prefs, sound: false });
    assert.equal(
      g.button(name),
      choice,
      "unrelated preferences must not recreate a pending row",
    );
    await press();
    assert.equal(calls.length, 1, "held Enter does not start a second check");
    check.reject(
      Error("Error invoking remote method 'connect': Error: " + refusal),
    );
    await pending;
    assert.equal(g.document.activeElement, choice);
    assert.equal(choice.getAttribute("aria-busy"), "false");
    assert.equal(choice.getAttribute("aria-disabled"), "false");
    const notice = g.root.querySelector('[role="alert"]');
    assert.equal(notice?.textContent, translate("ko", refusal));
    assert.ok(!notice.hidden);
    assert.equal(notice.scrolled, "nearest");
    assert.equal(
      g.root.children[g.root.children.indexOf(choice) + 1],
      notice,
      "the failure appears just after its choice",
    );
    assert.equal(
      choice.getAttribute("aria-describedby"),
      notice.getAttribute("id"),
    );
    assert.equal(g.context.prefs.provider, "chatgpt");
    await choice.onclick({ isTrusted: false });
    assert.equal(calls.length, 1, "programmatic clicks cannot check a key");
    const retry = press();
    assert.ok(
      !g.root.querySelector('[role="alert"]'),
      "retry clears the previous refusal",
    );
    g.root.getBoundingClientRect = () => ({ top: 0, bottom: 296 });
    // Inserting Anthropic’s alert pushes the next row down by 52 px; an earlier row doesn't move.
    elsewhere.getBoundingClientRect = () => {
      const shift =
        id === "anthropic" && g.root.querySelector('[role="alert"]') ? 52 : 0;
      return {
        top: 220 + shift - g.root.scrollTop,
        bottom: 276 + shift - g.root.scrollTop,
      };
    };
    elsewhere.scrollIntoView = ({ block, container }) => {
      assert.deepEqual([block, container], ["nearest", "nearest"]);
      assert.equal(id, "anthropic", "a visible row needs no scroll");
      g.root.scrollTop += elsewhere.getBoundingClientRect().bottom - 296;
    };
    elsewhere.focus();
    check.reject(Error(refusal));
    await retry;
    assert.equal(g.document.activeElement, elsewhere);
    assert.ok(
      elsewhere.getBoundingClientRect().bottom <= 296,
      "the whole focused row stays in the pane",
    );
    assert.equal(g.root.scrollTop, id === "anthropic" ? 32 : 0);
    assert.equal(
      g.root.querySelector('[role="alert"]').scrolled,
      undefined,
      "a late error must not scroll away from another focused choice",
    );
    const outside = press();
    g.input.focus();
    const scroll = g.root.scrollTop;
    check.reject(Error(refusal));
    await outside;
    assert.equal(g.document.activeElement, g.input);
    assert.equal(g.root.scrollTop, scroll);
    assert.equal(g.input.scrolled, undefined);
    assert.equal(g.root.querySelector('[role="alert"]').scrolled, undefined);
    const late = press();
    g.open("main");
    g.open("switch");
    const title = g.document.activeElement;
    check.reject(Error(refusal));
    await late;
    assert.equal(g.document.activeElement, title);
    assert.ok(
      !g.root.textContent.includes(translate("ko", refusal)),
      "the old visit does not write into a new page",
    );
  });

test("the existing command guide explains the active control mode without resetting search or running an example", () => {
  const { open, root, button, preview, prefs, context, effects, document } =
    guide({ controlMode: "guide" });
  open("commands");
  assert.match(preview("Type Hello"), /can’t click or type/i);
  assert.match(preview("Point to the Search button"), /Search button/);
  const field = root.querySelector("input.find");
  field.value = "clipboard";
  field.oninput();
  assert.match(preview("Take a screenshot"), /can’t click or type/i);
  field.value = "Type Hello";
  field.oninput();
  button("Type Hello").focus();
  for (const mode of ["dry-run", "drive"]) {
    context.applyPrefs({ ...prefs, controlMode: mode });
    const row = button("Type Hello");
    assert.equal(document.activeElement, row);
    assert.equal(field.value, "Type Hello");
    const note = root.querySelector(
      `[id="${row.getAttribute("aria-controls")}"]`,
    ).textContent;
    assert.match(note, mode === "dry-run" ? /waits.*Run/ : /focused field/);
  }
  assert.deepEqual(effects, []);
});

test("Show numbers in Guide leaves the click to the person; an open preview follows the mode", () => {
  const {
    open,
    root,
    prefs,
    preview,
    search,
    button,
    context,
    effects,
    document,
  } = guide({ platform: "linux", controlMode: "guide" });
  open("commands");
  const field = search("Show numbers");
  const advice = preview("Show numbers");
  assert.match(advice, /click.*yourself/i);
  assert.doesNotMatch(advice, /approval/i);
  const item = button("Show numbers");
  const note = root.querySelector(
    `[id="${item.getAttribute("aria-controls")}"]`,
  );
  for (const controlMode of ["drive", "dry-run", "guide"]) {
    context.applyPrefs({ ...prefs, controlMode });
    assert.equal(document.activeElement, item);
    assert.equal(field.value, "Show numbers");
    assert.equal(item.getAttribute("aria-expanded"), "true");
    assert.match(note.textContent, /X11.*100%/);
    assert.equal(/approval/.test(note.textContent), controlMode !== "guide");
    assert.equal(
      /waits.*Run/.test(note.textContent),
      controlMode === "dry-run",
    );
  }
  assert.deepEqual(effects, []);
});

test("Pause motion is a named native switch next to Appearance and Sound and saves only its own choice", async () => {
  const { open, root, button, context, prefs, input } = guide();
  let writes = 0;
  context.sky.invoke = (channel, name, value) => {
    assert.deepEqual([channel, name], ["set", "pauseMotion"]);
    writes++;
    return Promise.resolve({ ...prefs, pauseMotion: value });
  };
  open();
  const toggle = () => button("Pause motion");
  assert.ok(toggle(), "Pause motion is visible in main Settings");
  const row = root.children.indexOf(toggle());
  assert.match(root.children[row - 1].textContent, /Appearance/);
  assert.match(root.children[row + 1].textContent, /Sound/);
  assert.equal(toggle().tag, "button"); // Enter and Space activate a native button.
  assert.equal(toggle().getAttribute("role"), "switch");
  assert.equal(toggle().getAttribute("aria-label"), "Pause motion");
  const note = root.querySelector(
    `[id="${toggle().getAttribute("aria-describedby")}"]`,
  );
  assert.match(note?.textContent ?? "", /computer’s motion setting/);
  assert.equal(toggle().getAttribute("aria-checked"), "false");
  for (const next of [true, false]) {
    toggle().focus();
    const pending = toggle().onclick({ isTrusted: true });
    assert.ok(
      !toggle().disabled,
      "disabling a focused button drops keyboard focus before the redraw",
    );
    await toggle().onclick({ isTrusted: true }); // Ignore repeats while saving.
    await pending;
    assert.equal(toggle().getAttribute("aria-checked"), String(next));
    assert.equal(input.value, "unfinished request");
    assert.equal(context.document.activeElement, toggle());
  }
  assert.equal(writes, 2);
  context.sky.invoke = () => Promise.reject(Error("Disk unavailable"));
  await assert.rejects(
    toggle().onclick({ isTrusted: true }),
    /Disk unavailable/,
  );
  assert.equal(toggle().getAttribute("aria-checked"), "false");
  assert.equal(
    root.querySelector("[role=alert]").textContent,
    "Disk unavailable",
  );
});

test("How to use opens as help from the last Settings row without executing the draft", async () => {
  const { open, root, button, context, input, effects } = guide();
  open();
  const help = button("How to use");
  assert.ok(help, "The main Settings page has How to use");
  assert.equal(root.querySelectorAll("button").at(-1), help);
  const calls = [];
  context.sky.invoke = async (...args) => {
    calls.push(args);
    return "commands";
  };
  await help.click();
  assert.deepEqual(calls, [["openSetup", "help"]]);
  assert.equal(
    context.document.activeElement,
    root.querySelector("input.find"),
  );
  assert.deepEqual(effects, []);
  assert.equal(input.value, "unfinished request");
});

for (const destination of ["commands", undefined]) {
  test(`Help ${destination ? "link" : "Escape"} survives late blur and a preferences redraw`, async () => {
    const g = guide();
    g.open();
    const closed = Promise.withResolvers();
    g.context.sky.invoke = (name) =>
      name === "openSetup" ? closed.promise : Promise.resolve(g.prefs);
    g.button("How to use").focus();
    const leaving = g.button("How to use").click();
    g.focusWindow(false);
    g.context.applyPrefs(g.prefs);
    closed.resolve(destination);
    await leaving;
    // The child can close before X11 returns focus to the parent document.
    g.focusWindow(false);
    g.focusWindow(true);
    await Promise.resolve();
    // A queued blur can also be delivered after Chromium already reports focus.
    g.context.window.dispatchEvent(new Event("blur"));
    assert.equal(g.root.hidden, false);
    const target = destination
      ? g.root.querySelector("input.find")
      : g.button("How to use");
    assert.ok(target);
    assert.equal(g.document.activeElement, target);
    assert.equal(g.input.value, "unfinished request");
    const visit = vm.runInContext("navigation", g.context);
    if (destination) target.value = "clipboard";
    // A native focus cycle can span multiple paints, more than once on X11.
    for (let i = 0; i < 2; i++) {
      g.focusWindow(false);
      g.paint();
      g.paint();
      assert.equal(
        g.root.hidden,
        true,
        "do not display Settings over another app",
      );
      g.context.applyPrefs({ ...g.prefs, slow: true });
      g.focusWindow(true);
      await Promise.resolve();
      assert.equal(g.root.hidden, false);
      assert.equal(vm.runInContext("navigation", g.context), visit);
      assert.equal(
        g.document.activeElement,
        destination ? target : g.button("How to use"),
      );
    }
    if (destination) assert.equal(target.value, "clipboard");
    g.barEvent("keydown", g.document.activeElement);
    g.focusWindow(false);
    g.paint();
    assert.equal(
      g.root.hidden,
      true,
      "the next genuine outside blur still dismisses Settings",
    );
    g.focusWindow(true);
    assert.equal(g.root.hidden, true, "a bar gesture ended this Help return");
  });
}

test("closing Settings or choosing another page wins over a late Help return", async () => {
  for (const next of ["close", "more"]) {
    const g = guide();
    g.open();
    const closed = Promise.withResolvers();
    g.context.sky.invoke = (name) =>
      name === "openSetup" ? closed.promise : Promise.resolve(g.prefs);
    const pending = g.button("How to use").click();
    g.focusWindow(false);
    if (next === "close") g.context.closeSettings();
    else g.button("More").click();
    closed.resolve("commands");
    await pending;
    g.focusWindow(true);
    assert.equal(g.root.hidden, next === "close");
    if (next === "more") assert.ok(g.button("Instructions"));
    assert.equal(g.root.querySelector("input.find"), undefined);
  }
});

test("typing in the bar while Help is open cancels its destination without changing pages", async () => {
  const g = guide();
  g.open();
  const closed = Promise.withResolvers();
  g.context.sky.invoke = () => closed.promise;
  const pending = g.button("How to use").click();
  g.input.focus();
  g.input.value = "new draft";
  g.barEvent("input", g.input);
  closed.resolve("commands");
  await pending;
  assert.equal(g.root.hidden, false);
  assert.equal(g.root.querySelector("input.find"), undefined);
  assert.equal(g.document.activeElement, g.input);
  assert.equal(g.input.value, "new draft");
});

test("a suspended Help return cannot undo an explicit bar action", async () => {
  for (const action of [
    "page",
    "close",
    "help",
    "outside pointer",
    "outside before focus",
    "typing",
    "gear",
  ]) {
    const g = guide();
    g.open();
    g.context.sky.invoke = (name) =>
      Promise.resolve(name === "openSetup" ? undefined : g.prefs);
    await g.button("How to use").click();
    g.focusWindow(false);
    g.paint();
    g.paint();
    assert.equal(g.root.hidden, true);
    if (action === "page") g.context.go("more");
    if (action === "close") {
      g.context.closeSettings();
      g.open();
    }
    if (action === "help") {
      g.focusWindow(true);
      await g.button("How to use").click();
    }
    if (action === "outside pointer") g.focusWindow(true);
    if (action.startsWith("outside")) g.barEvent("pointerdown", g.input);
    if (action === "typing") g.barEvent("input", g.input);
    if (action === "gear") {
      g.focusWindow(true);
      g.context.$("gear").onclick();
    }
    g.focusWindow(true);
    assert.equal(
      g.root.hidden,
      action.startsWith("outside") || ["typing", "gear"].includes(action),
    );
    if (action === "page") assert.ok(g.button("Instructions"));
  }
});

test("Settings → Activity opens without exporting, shows real outcomes, keeps Cancel, reports failures and restores focus", async () => {
  const g = guide({ sound: false });
  Object.assign(g.context, { setTimeout: () => 1, clearTimeout() {} });
  let rows = [],
    failRead = false,
    failSet = true,
    answer = "cancelled";
  const calls = [];
  g.context.sky.invoke = async (channel, op, value) => {
    calls.push([channel, op, value]);
    if (channel === "set") {
      if (failSet) throw Error("private path");
      return { ...g.prefs, activityHistory: value };
    }
    assert.equal(channel, "activity");
    if (op === "list") {
      if (failRead) throw Error("private path");
      return { rows, missed: false };
    }
    if (op === "clear" && answer === "cleared") rows = [];
    if (answer === "error") throw Error("private fixture");
    return { status: answer };
  };
  g.open();
  const origin = g.button("Activity");
  assert.ok(origin, "a real Settings entrypoint");
  origin.click();
  await new Promise(setImmediate);
  assert.match(g.root.textContent, /No saved activity/);
  assert.equal(
    g.button("Keep activity on this device").getAttribute("aria-checked"),
    "false",
  );
  await g.button("Keep activity on this device").onclick({ isTrusted: false });
  assert.ok(
    !calls.some(([op]) => op === "set"),
    "Opening the page or a script cannot opt in to history",
  );
  await g.button("Keep activity on this device").onclick({ isTrusted: true });
  assert.equal(
    g.button("Keep activity on this device").getAttribute("aria-checked"),
    "false",
  );
  assert.match(g.root.textContent, /Activity is unavailable/);
  assert.doesNotMatch(g.root.textContent, /private path/);
  failSet = false;
  await g.button("Keep activity on this device").onclick({ isTrusted: true });
  assert.ok(
    calls.some(
      ([name, key, on]) =>
        name === "set" && key === "activityHistory" && on === true,
    ),
  );
  assert.ok(!g.button("Export CSV"));
  for (const name of ["Export JSON", "Export Markdown"])
    assert.ok(!g.button(name));
  g.context.settingsBack();
  assert.equal(g.document.activeElement, g.button("Activity"));
  rows = [
    {
      timestamp: Date.now(),
      category: "Browser",
      action: "Click",
      outcome: "Declined",
      reviewed: true,
    },
  ];
  g.button("Activity").click();
  await new Promise(setImmediate);
  assert.match(g.root.textContent, /Declined/);
  assert.match(g.root.textContent, /Review shown/);
  assert.match(g.root.textContent, /original app/);
  const click = (name, trusted = true) =>
    g.button(name).onclick({ isTrusted: trusted });
  await click("Export CSV", false);
  assert.ok(!calls.some(([, op]) => op === "csv"));
  await click("Export CSV");
  assert.equal(calls.filter(([, op]) => op === "csv").length, 1);
  assert.match(g.root.textContent, /Cancelled/);
  await click("Clear activity");
  assert.match(g.root.textContent, /Declined/);
  answer = "saved";
  await click("Export PDF");
  assert.match(g.root.textContent, /Export saved/);
  for (const [name, op] of [
    ["Export JSON", "json"],
    ["Export Markdown", "md"],
  ]) {
    const button = g.button(name);
    assert.equal(button?.type, "button", name + " is keyboard accessible");
    button.focus();
    await click(name, false);
    assert.ok(!calls.some(([, sent]) => sent === op));
    answer = "error";
    await click(name);
    assert.equal(
      g.root.querySelector('[role="status"]').textContent,
      "Couldn’t save the export.",
    );
    answer = "saved";
    await click(name);
    assert.equal(calls.filter(([, sent]) => sent === op).length, 2);
    assert.equal(g.document.activeElement, button);
    assert.equal(
      g.root.querySelector('[role="status"]').textContent,
      "Export saved.",
    );
  }
  answer = "cleared";
  await click("Clear activity");
  assert.match(g.root.textContent, /No saved activity/);
  failRead = true;
  g.context.settingsBack();
  g.button("Activity").click();
  await new Promise(setImmediate);
  assert.match(g.root.textContent, /Activity is unavailable/);
  assert.doesNotMatch(g.root.textContent, /private path/);
  assert.ok(g.button("Clear activity"));
  for (const name of ["Export JSON", "Export Markdown"])
    assert.ok(!g.button(name));
  failRead = false;
  await click("Try again");
  assert.match(g.root.textContent, /No saved activity/);
});

function activityReadFixture() {
  const g = guide({ sound: false });
  let response, timer;
  g.context.setTimeout = (fn) => (timer = fn);
  g.context.clearTimeout = () => (timer = null);
  g.context.sky.invoke = async (channel, op) => {
    assert.deepEqual([channel, op], ["activity", "list"]);
    if (!response) throw Error("private fixture");
    return response;
  };
  g.open("activity");
  return {
    ...g,
    list: (value) => (response = value),
    expire: () => timer(),
    status: () => g.root.querySelector('[role="status"]').textContent,
  };
}

test("Activity retry keeps keyboard focus and announces failure, empty recovery and populated recovery", async () => {
  for (const populated of [false, true]) {
    const g = activityReadFixture();
    await new Promise(setImmediate);
    const retry = () => g.button("Try again");
    retry().focus();
    await retry().click();
    assert.equal(
      g.document.activeElement === retry(),
      true,
      "another failure leaves focus on the visible retry",
    );
    assert.equal(g.status(), "Activity is unavailable.");
    g.list({
      rows: populated
        ? [
            {
              timestamp: Date.now(),
              category: "Desktop",
              action: "Scroll",
              outcome: "Sent",
              reviewed: false,
            },
          ]
        : [],
    });
    await retry().click();
    assert.equal(
      g.document.activeElement ===
        g.button(populated ? "Export CSV" : "Keep activity on this device"),
      true,
      "focus recovers to an available action",
    );
    assert.equal(
      g.status(),
      populated ? "Saved entries: 1" : "No saved activity.",
    );
    g.context.settingsBack();
  }
});

test("Activity refresh preserves the current action and an in-flight retry respects later navigation", async () => {
  const g = activityReadFixture();
  await new Promise(setImmediate);
  const retry = g.button("Try again");
  retry.focus();
  const read = Promise.withResolvers();
  g.list(read.promise);
  const retrying = retry.click();
  const back = g.button("Back");
  back.focus();
  const row = {
    timestamp: Date.now(),
    category: "Desktop",
    action: "Scroll",
    outcome: "Sent",
    reviewed: false,
  };
  read.resolve({ rows: [row] });
  await retrying;
  assert.equal(
    g.document.activeElement === back,
    true,
    "retry must not take focus after the person tabs away",
  );
  for (const name of ["Export JSON", "Export Markdown", "Export PDF"]) {
    g.button(name).focus();
    g.list({ rows: [row, row] });
    g.expire();
    await new Promise(setImmediate);
    assert.equal(
      g.document.activeElement,
      g.button(name),
      "idle refresh preserves the same visible control",
    );
  }
  assert.equal(g.status(), "Saved entries: 2");
  back.focus();
  g.list(null);
  g.expire();
  await new Promise(setImmediate);
  assert.equal(
    g.document.activeElement === back,
    true,
    "passive errors never move outside focus",
  );
  const late = Promise.withResolvers();
  g.list(late.promise);
  g.button("Try again").focus();
  const leaving = g.button("Try again").click();
  g.context.settingsBack();
  const opener = g.document.activeElement;
  late.resolve({ rows: [row] });
  await leaving;
  assert.equal(
    g.document.activeElement === opener,
    true,
    "a late reply cannot bring the Activity page back",
  );
});

test("only a deliberate activation can opt in to reading potentially private replies", async () => {
  const g = guide({ sound: true, hears: "here" });
  const writes = [];
  const saving = Promise.withResolvers();
  g.context.sky.invoke = async (...args) => {
    writes.push(args);
    await saving.promise;
    return { ...g.prefs, spokenAnswers: args[2] };
  };
  g.open("voice");
  const switchRow = () => g.button("Spoken answers");
  assert.equal(switchRow().getAttribute("aria-checked"), "false");
  await switchRow().onclick({ isTrusted: false });
  assert.deepEqual(writes, []);
  assert.equal(switchRow().getAttribute("aria-checked"), "false");
  switchRow().focus();
  const pending = switchRow().onclick({ isTrusted: true });
  assert.equal(switchRow().getAttribute("aria-disabled"), "true");
  await switchRow().onclick({ isTrusted: true });
  saving.resolve();
  await pending;
  assert.deepEqual(writes, [["set", "spokenAnswers", true]]);
  assert.equal(switchRow().getAttribute("aria-checked"), "true");
  assert.equal(g.document.activeElement, switchRow());
});

test("the two download recordings follow only their active, authorized export, and obey mute", async () => {
  const g = guide({ sound: true });
  const played = [];
  g.document.hasFocus = () => true;
  g.document.querySelectorAll = () => [];
  Object.assign(g.context, {
    setTimeout,
    clearTimeout,
    voice: false,
    busy: false,
    mode: "idle",
    starting: undefined,
    version: 0,
    stream: null,
    opening: null,
    display: null,
    recorder: null,
    Audio: class {
      constructor(src) {
        this.src = src;
      }
      async play() {
        played.push(this.src);
      }
      pause() {}
    },
  });
  let cue = true;
  g.context.sky.invoke = async (channel, op) => {
    if (op === "list")
      return {
        rows: [
          {
            timestamp: Date.now(),
            category: "Desktop",
            action: "Scroll",
            outcome: "Sent",
            reviewed: false,
          },
        ],
      };
    g.emitUi("activityExport", { format: op, cue });
    if (op === "csv" || op === "pdf")
      assert.equal(
        g.root.querySelector('[role="status"]').textContent,
        op === "csv" ? "Downloading Data File" : "Downloading Data in PDF",
      );
    return { status: "saved" };
  };
  g.open();
  g.button("Activity").click();
  await new Promise(setImmediate);
  g.emitUi("activityExport", { format: "pdf", cue: true });
  assert.deepEqual(played, []);
  for (const format of ["csv", "pdf"])
    await g
      .button("Export " + format.toUpperCase())
      .onclick({ isTrusted: true });
  assert.deepEqual(played, [
    "brand/download-csv.mp3",
    "brand/download-pdf.mp3",
  ]);
  for (const src of played)
    assert.ok(readFileSync(require.resolve("../app/" + src)).length > 0);
  cue = false;
  await g.button("Export PDF").onclick({ isTrusted: true });
  cue = true;
  g.prefs.sound = false;
  await g.button("Export CSV").onclick({ isTrusted: true });
  g.prefs.sound = true;
  for (const format of ["JSON", "Markdown"])
    await g.button("Export " + format).onclick({ isTrusted: true });
  assert.equal(played.length, 2);
  g.context.settingsBack();
});

test("search matches phrases and their effects; clearing an empty result restores focus and examples", () => {
  const {
    open,
    root,
    search,
    preview,
    document,
    button,
    prefs,
    context,
    effects,
    input,
  } = guide();
  open("commands");
  const field = search("  CLIPBOARD   screenshot  ");
  assert.ok(!button("Scroll down"));
  assert.match(
    preview("Take a screenshot"),
    /replaces.*clipboard|clipboard.*replac/i,
  );
  const selection = document.activeElement;
  root.scrollTop = 61;
  context.applyPrefs({ ...prefs, slow: true });
  assert.equal(
    root.querySelector("input.find").value,
    "  CLIPBOARD   screenshot  ",
  );
  assert.equal(document.activeElement, selection);
  assert.equal(selection.getAttribute("aria-expanded"), "true");
  assert.equal(root.scrollTop, 61);
  selection.click();
  assert.equal(selection.getAttribute("aria-expanded"), "false");
  assert.equal(
    root.querySelector(`[id="${selection.getAttribute("aria-controls")}"]`)
      .hidden,
    true,
  );
  search("no such example");
  const status = root.querySelector('[role="status"]');
  assert.ok(status && !status.hidden);
  assert.match(status.textContent, /no .*match/i);
  assert.ok(!button("Take a screenshot"));
  context.applyPrefs(prefs);
  assert.equal(document.activeElement, field);
  button("Clear search").click();
  assert.equal(field.value, "");
  assert.equal(document.activeElement, field);
  assert.ok(button("Scroll down"));
  assert.equal(input.value, "unfinished request");
  assert.deepEqual(effects, []);
});

for (const platform of ["darwin", "win32", "linux"])
  test(
    platform +
      ": previews describe the actual shortcut, browser and recording destination",
    () => {
      const { open, preview, button, effects } = guide({ platform });
      open("commands");
      const mac = platform === "darwin";
      const chord = mac ? "Press Command A" : "Press Ctrl A";
      assert.ok(!button(mac ? "Press Ctrl A" : "Press Command A"));
      assert.match(preview(chord), /select all/i);
      assert.deepEqual(local(chord, "en", platform), {
        action: "press",
        text: mac ? "primary+a" : "ctrl+a",
      });
      assert.match(preview("Open browser"), mac ? /Safari/ : /Google/);
      assert.match(preview("Record 10"), mac ? /Movies/ : /Videos/);
      const numbering = preview("Show numbers");
      assert.match(numbering, /approval/i);
      if (platform === "linux") assert.match(numbering, /X11.*100%/);
      assert.match(preview("Point to the Search button"), /AI.*screenshot/i);
      assert.match(preview("Type Hello"), /type.*English/i);
      assert.deepEqual(effects, []);
    },
  );

test("translated quick phrases are searchable, keep their meaning and never become translated English-only commands", () => {
  const { open, search, preview, button, effects } = guide({ language: "es" });
  open("commands");
  for (const [phrase, query, expected, meaning] of [
    [
      "Desplázate hacia abajo",
      "desplazate abajo",
      { action: "scroll", dy: 600 },
      /down.*pointer/i,
    ],
    [
      "Desplázate hacia arriba",
      "arriba",
      { action: "scroll", dy: -600 },
      /up.*pointer/i,
    ],
    [
      "Abre la calculadora",
      "calculator",
      { action: "open", text: "calculator" },
      /calculator/i,
    ],
    [
      "Abre el navegador",
      "navegador",
      { action: "open", text: "browser" },
      /Safari/,
    ],
  ]) {
    search(query);
    assert.match(preview(phrase), meaning);
    assert.deepEqual(local(phrase, "es"), expected);
  }
  search("type hello");
  assert.ok(button("Type Hello"));
  assert.deepEqual(effects, []);
});

test("the UI language translates the search and its empty state, not command keywords", () => {
  for (const [locale, phrase, script] of [
    ["ko", "아래로 스크롤", /[가-힣]/],
    ["zh-Hans", "向下滚动", /\p{Script=Han}/u],
    ["zh-Hant", "向下捲動", /\p{Script=Han}/u],
  ]) {
    const { open, root, search, preview } = guide({ locale });
    open("commands");
    assert.match(root.querySelector("label").textContent, script);
    assert.equal(
      root.querySelector("label").getAttribute("for"),
      root.querySelector("input.find").getAttribute("id"),
    );
    assert.match(
      preview(phrase),
      script,
      "Automatic offers local phrases in the UI language",
    );
    assert.match(preview("Type Hello"), script);
    search("xxxx");
    assert.match(root.querySelector('[role="status"]').textContent, script);
  }
});

test("One window only labels every blocked example, including translated quick phrases", () => {
  for (const platform of ["darwin", "win32", "linux"]) {
    const { open, button, preview, search, root, effects } = guide({
      platform,
      language: "es",
      oneWindow: true,
    });
    open("commands");
    for (const phrase of [
      "Take a screenshot",
      "Record 10",
      "Desplázate hacia abajo",
      "Desplázate hacia arriba",
      "Abre la calculadora",
      "Abre el navegador",
      platform === "darwin" ? "Press Command A" : "Press Ctrl A",
    ]) {
      // Use the production parser and pure guard; neither executes the step.
      assert.throws(
        () => scopedBatch([local(phrase, "es", platform)]),
        /One window only/,
      );
      assert.match(
        button(phrase).textContent,
        /unavailable in one window only/i,
        phrase,
      );
      assert.match(preview(phrase), /one window only/i, phrase);
    }
    assert.match(preview("Type Hello"), /focused field/);
    assert.match(preview("Show numbers"), /approval/);
    assert.match(preview("Point to the Search button"), /AI.*screenshot/);
    const voiceStep = root.querySelectorAll("li")[1].textContent;
    assert.match(voiceStep, /use this window/i);
    assert.doesNotMatch(voiceStep, /microphone/);
    search("unavailable");
    assert.equal(
      root.querySelectorAll(".guide-example").filter((n) => !n.hidden).length,
      7,
    );
    search("clipboard");
    assert.ok(button("Take a screenshot"));
    assert.deepEqual(effects, []);
  }
});

test("a scope change updates an open preview and its filter without losing the draft or focus", () => {
  const {
    open,
    search,
    preview,
    button,
    input,
    document,
    prefs,
    context,
    root,
    effects,
  } = guide({ oneWindow: false });
  open("commands");
  const field = search("  clipboard  ");
  assert.match(preview("Take a screenshot"), /replaces.*clipboard/i);
  root.scrollTop = 42;
  for (const oneWindow of [true, false]) {
    context.applyPrefs({ ...prefs, oneWindow });
    const row = button("Take a screenshot");
    assert.equal(root.querySelector("input.find"), field);
    assert.equal(field.value, "  clipboard  ");
    assert.equal(document.activeElement, row);
    assert.equal(row.getAttribute("aria-expanded"), "true");
    const note = root.querySelector(
      `[id="${row.getAttribute("aria-controls")}"]`,
    );
    assert.ok(!note.hidden);
    assert.match(
      note.textContent,
      oneWindow ? /one window only/i : /replaces.*clipboard/i,
    );
    assert.equal(/unavailable/i.test(row.textContent), oneWindow);
    assert.equal(root.scrollTop, 42);
  }
  search("unavailable");
  assert.match(
    root.querySelector('[role="status"]').textContent,
    /no matches/i,
  );
  context.applyPrefs({ ...prefs, oneWindow: true });
  assert.equal(document.activeElement, field);
  preview("Record 10");
  context.applyPrefs(prefs);
  assert.equal(field.value, "unavailable");
  assert.equal(
    document.activeElement,
    field,
    "A filtered-out row gives focus back to search",
  );
  assert.match(
    root.querySelector('[role="status"]').textContent,
    /no matches/i,
  );
  assert.equal(input.value, "unfinished request");
  assert.deepEqual(effects, []);
});
