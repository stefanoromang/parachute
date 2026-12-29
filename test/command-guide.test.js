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
  const effect = (name) => () => effects.push(name);
  const document = {};
  function element(tag) {
    return {
      tag,
      children: [],
      value: "",
      scrollTop: 0,
      attributes: new Map(),
      classList: { toggle() {} },
      append(...nodes) {
        for (const node of nodes)
          if (typeof node === "object") node.parent = this;
        this.children.push(...nodes);
      },
      replaceChildren(...nodes) {
        this.children = [];
        this.append(...nodes);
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
      getBoundingClientRect: () =>
        tag === "section" ? { top: 0, bottom: 160 } : { top: 80, bottom: 118 },
      focus() {
        document.activeElement = this;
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
  const input = element("input");
  input.value = "unfinished request";
  const gear = element("button");
  const context = vm.createContext({
    prefs,
    document,
    input,
    panel: element("main"),
    $: (id) => ({ settings: root, gear })[id],
    window: { addEventListener() {} },
    sky: {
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
    input,
  };
}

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
