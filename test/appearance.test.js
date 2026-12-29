const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { EventEmitter } = require("node:events");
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
});

test("only local app documents receive appearance, on first paint, changes and reload", () => {
  const { installAppearance } = require("../app/appearance");
  const dir = path.join(__dirname, "../app");
  const ipcMain = new EventEmitter();
  let registered,
    chosen = "dark",
    osDark = false;
  const session = { registerPreloadScript: (spec) => (registered = spec) };
  const windows = [];
  const changed = installAppearance(
    session,
    ipcMain,
    () => windows,
    () => chosen,
  );
  const file = (page) => pathToFileURL(path.resolve(dir, page)).href;
  const expected = [
    "bar",
    "setup",
    "coach",
    "helper",
    "menu",
    "overlay",
    "controls/review",
  ].map((name) => file(name + ".html"));
  assert.deepEqual([...registered.includeGlobs].sort(), expected.sort());
  const source = fs.readFileSync(registered.filePath, "utf8");
  const media = new EventTarget();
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
    const doc = { documentElement: { dataset: {} } };
    function load() {
      ipc.removeAllListeners();
      doc.documentElement = { dataset: {} };
      vm.runInNewContext(source, {
        require: () => ({ ipcRenderer: ipc }),
        process: { isMainFrame: true },
        document: doc,
        matchMedia: () => media,
      });
    }
    load();
    return {
      theme: () => doc.documentElement.dataset.theme,
      load,
      reads: () => reads,
    };
  }
  const app = expected.map((url) => window(url));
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
  const check = (theme) =>
    app.forEach((page) => assert.equal(page.theme(), theme));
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
