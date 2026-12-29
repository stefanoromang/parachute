const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { compileFunction, runInNewContext } = require("node:vm");
const { EventEmitter } = require("node:events");
const { codexModels, credentials, modelSettings } = require("../app/providers");

// Run the real connection and settings handlers with a fake key store, disk
// and provider. Each key check completes when the test chooses.
function session(initial = {}, env = {}, file) {
  const handlers = {};
  const checks = [];
  const catalogs = [];
  const writes = [];
  const installs = [];
  const clients = [];
  const opened = [];
  const barContents = { mainFrame: {}, send() {} };
  const codex = { works: true, outdated: false };
  const ipcMain = new EventEmitter();
  ipcMain.handle = (name, fn) => (handlers[name] = fn);
  const mocks = {
    electron: {
      app: {
        commandLine: { appendSwitch() {} },
        requestSingleInstanceLock: () => false,
        quit() {},
        on() {},
      },
      ipcMain,
      screen: {
        getPrimaryDisplay: () => ({
          workArea: { x: 0, y: 0, width: 1000, height: 800 },
        }),
      },
      globalShortcut: { unregister() {}, isRegistered: () => false },
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (text) => Buffer.from(text),
        decryptString: (data) => data.toString(),
      },
    },
    "./native": {},
    "./presence": {},
    "./controls/review": { reviewing: () => false },
    "./codex": {
      Server: class {
        account() {
          return true;
        }
        request(method) {
          assert.equal(method, "model/list");
          const catalog = Promise.withResolvers();
          catalogs.push(catalog);
          return catalog.promise;
        }
        close() {}
      },
      Subscription: class {
        constructor(_, callbacks) {
          clients.push(callbacks);
        }
        close() {}
      },
      inspect: async () => codex,
    },
    "./connector": {
      async installConnector({ progress }) {
        installs.push(1);
        progress(150e6, 150e6);
        if (codex.download) throw codex.download;
      },
    },
    "./updates": { Updates: class {} },
    "./controls/platform": { platformAccess: () => ({ close() {} }) },
    "./connections": {
      ...require("../app/connections"),
      inspectServer(...args) {
        const check = Promise.withResolvers();
        check.args = args;
        checks.push(check);
        return check.promise;
      },
      checkKey(...args) {
        const check = Promise.withResolvers();
        check.args = args;
        checks.push(check);
        return check.promise;
      },
    },
    "./save-file": file
      ? require("../app/save-file")
      : { saveFile: (_, data) => writes.push(JSON.parse(data)) },
  };
  const filename = require.resolve("../app/main");
  const load = createRequire(filename);
  const setupPath = require.resolve("../app/setup-window");
  mocks["./setup-window"] = runInNewContext(
    readFileSync(setupPath, "utf8") + "\nmodule.exports",
    {
      module: { exports: {} },
      process: { platform: "win32" },
      clearInterval,
      clearTimeout,
      require: (id) => (id === "electron" ? mocks.electron : load(id)),
    },
  );
  const boot = compileFunction(
    readFileSync(filename, "utf8") +
      `\nconfigPath = file;
      config = { provider: "chatgpt", ...initial };
      setup = new Setup({ remember });
      bar = { webContents: barContents, isDestroyed: () => false,
        isVisible: () => barContents.visible !== false, isFocused: () => barContents.focused !== false };
      settings = () => ({
        provider: provider(),
        configured: configured(),
        model: config.models?.[provider()],
        ...chatHearing(),
      });
      return { setup, settings };`,
    ["require", "process", "initial", "file", "barContents"],
    { filename },
  );
  const { setup, settings } = boot(
    (name) => mocks[name] ?? load(name),
    { platform: "win32", env: { ...env }, argv: [] },
    initial,
    file,
    barContents,
  );
  setup.create = () =>
    Object.assign(new EventEmitter(), {
      webContents: Object.assign(new EventEmitter(), {
        mainFrame: {},
        send() {},
      }),
      isDestroyed: () => false,
      isMinimized: () => false,
      show() {},
      focus() {},
      close() {}, // The native close event may still be pending.
    });
  const open = setup.open.bind(setup);
  setup.open = (step) => {
    opened.push(step);
    return open(step);
  };
  const setupEvent = () => {
    if (!setup.active) setup.open();
    const sender = setup.window.webContents;
    return { sender, senderFrame: sender.mainFrame };
  };
  const invoke = (name, ...args) =>
    handlers[name](
      { sender: barContents, senderFrame: barContents.mainFrame },
      ...args,
    );
  const connect = (model) =>
    invoke("connect", {
      connection: "openai",
      model,
      key: "synthetic-" + model,
    });
  const warm = () => ipcMain.emit("warm", {});
  const command = (text) =>
    ipcMain.listeners("command")[0](
      { sender: barContents, senderFrame: barContents.mainFrame },
      text,
    );
  return {
    barContents,
    opened,
    fromSetup: (name, ...args) => handlers[name](setupEvent(), ...args),
    invokeAs: (event, name, ...args) => handlers[name](event, ...args),
    setup,
    navigate: (step, event = setupEvent()) =>
      ipcMain.emit("setup:step", event, step),
    closeSetup: () => ipcMain.emit("setup:close", setupEvent()),
    checks,
    writes,
    invoke,
    connect,
    command,
    catalogs,
    codex,
    installs,
    clients,
    settings,
    warm,
  };
}

test("More models checks just the chosen local model before switching", async () => {
  const root = "http://localhost:1234/v1";
  const { invoke, writes, checks } = session({
    provider: "custom",
    customBaseUrl: root,
    models: { custom: "current" },
  });
  const choose = (model) => invoke("connect", { connection: "custom", model });
  const rejected = choose("text-only");
  assert.equal(checks.length, 1);
  assert.equal(checks[0].args[0], root);
  assert.equal(checks[0].args[3], "text-only");
  checks[0].resolve({ models: [{ id: "text-only", sees: null }] });
  await assert.rejects(rejected, /see pictures/);
  assert.equal(writes.length, 0);

  const first = choose("slow");
  const second = choose("chosen");
  checks[2].resolve({ models: [{ id: "chosen", sees: true }] });
  assert.equal((await second).model, "chosen");
  checks[1].resolve({ models: [{ id: "slow", sees: true }] });
  assert.equal(await first, null);
  assert.deepEqual(
    writes.map((w) => w.models.custom),
    ["chosen"],
  );
});

test("More models verifies a different CollectivIQ model before replacing the current one", async () => {
  const root = require("../app/ai").collectivIQGateway;
  const { invoke, writes, checks } = session({
    provider: "custom",
    customBaseUrl: root,
    models: { custom: "working" },
    customSecret: Buffer.from(root + "\nsynthetic-key").toString("base64"),
  });
  const choose = () =>
    invoke("connect", { connection: "custom", model: "listed" });
  const first = choose();
  assert.equal(checks.length, 1);
  assert.deepEqual(checks[0].args.slice(0, 2), [root, "synthetic-key"]);
  assert.equal(checks[0].args[3], "listed");
  checks[0].resolve({ models: [{ id: "listed", sees: null }] });
  await assert.rejects(first, /see pictures/);
  assert.equal(writes.length, 0);
  const retry = choose();
  checks[1].resolve({ models: [{ id: "listed", sees: true }] });
  assert.equal((await retry).model, "listed");
  assert.deepEqual(
    writes.map((cfg) => cfg.models.custom),
    ["listed"],
  );
});

test("a ChatGPT model change requires a current, available vision model", async () => {
  const { invoke, writes, catalogs } = session({
    provider: "chatgpt",
    models: { chatgpt: "current" },
  });
  const choose = (model) => invoke("connect", { connection: "chatgpt", model });
  const data = [
    { model: "hidden", hidden: true, inputModalities: ["image"] },
    { model: "text", inputModalities: ["text"] },
    { model: "available", inputModalities: ["image"] },
  ];
  for (const id of ["missing", "hidden", "text"]) {
    const pending = choose(id);
    await Promise.resolve();
    catalogs.shift()?.resolve({ data });
    await assert.rejects(pending, /available ChatGPT vision model/);
    assert.equal(writes.length, 0);
  }
  const pending = choose("available");
  await Promise.resolve();
  catalogs.shift().resolve({ data });
  assert.equal((await pending).model, "available");
  const late = choose("current");
  await Promise.resolve();
  await invoke("connect", { connection: "here", model: "qwen3-vl-2b" });
  catalogs
    .shift()
    .resolve({ data: [{ model: "current", inputModalities: ["image"] }] });
  assert.equal(await late, null);
  assert.deepEqual(
    writes.map((w) => w.provider),
    ["chatgpt", "here"],
  );
});

test("Settings knows whether the chosen ChatGPT model can hear", async () => {
  const data = [
    { model: "sees", inputModalities: ["image"] },
    { model: "hears", inputModalities: ["image", "audio"] },
  ];
  const { invoke, catalogs, settings, clients, warm } = session({
    models: { chatgpt: "sees" },
  });
  const known = ({ deaf, hearers }) => [deaf, [...hearers]];
  assert.deepEqual(known(settings()), [null, []], "nobody asked yet");
  // The connector tells when it starts, without another question.
  warm();
  clients[0].selected("sees", codexModels(data));
  assert.deepEqual(known(settings()), [true, ["hears"]]);
  const choose = async (model) => {
    const pending = invoke("connect", { connection: "chatgpt", model });
    await Promise.resolve();
    catalogs.shift().resolve({ data });
    return pending;
  };
  assert.deepEqual(known(await choose("hears")), [false, ["hears"]]);
  assert.deepEqual(known(await choose("sees")), [true, ["hears"]]);
  // With text from this computer, or another AI, it makes no difference.
  await invoke("set", "localVoice", true);
  assert.equal(settings().deaf, false);
  await invoke("set", "localVoice", false);
  assert.equal(settings().deaf, true);
  await invoke("connect", { connection: "here", model: "qwen3-vl-2b" });
  assert.equal(settings().deaf, false);
});

test("a model that an old Codex doesn't know says how to get it", async () => {
  const { invoke, writes, catalogs, codex } = session({
    models: { chatgpt: "gpt-5.5" },
  });
  codex.outdated = true;
  const pending = invoke("connect", {
    connection: "chatgpt",
    model: "gpt-6.1-terra",
  });
  await Promise.resolve();
  const data = [{ model: "gpt-5.5", inputModalities: ["image"] }];
  catalogs.shift().resolve({ data });
  await assert.rejects(
    pending,
    /needs a newer ChatGPT connector\. Press Switch/,
  );
  assert.equal(writes.length, 0);
});

test("setup replaces a missing, broken or old Codex and keeps a current one", async () => {
  const { invoke, codex, installs } = session();
  await invoke("connector");
  assert.equal(installs.length, 0);
  codex.outdated = true;
  await invoke("connector");
  assert.equal(installs.length, 1);
  // Without the download, an older Codex may still have a model that works.
  codex.download = Object.assign(Error("offline"), { kind: "offline" });
  await invoke("connector");
  assert.equal(installs.length, 2);
  Object.assign(codex, { works: false, outdated: false });
  await assert.rejects(invoke("connector"), /couldn’t be downloaded/);
  codex.download.kind = "certificate";
  await assert.rejects(invoke("connector"), /server’s certificate/);
  codex.download.kind = "space";
  await assert.rejects(invoke("connector"), /enough free space/);
  delete codex.download;
  await invoke("connector");
  assert.equal(installs.length, 6);
});

test("a partial settings write or failed replacement preserves the saved preferences", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parachute-preferences-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "preferences.json");
  const initial = { shortcut: "Control+Space", reviewMode: "all" };
  const original = JSON.stringify(initial);
  fs.writeFileSync(file, original, { mode: 0o600 });
  let failure = "write";
  const { writeFileSync, fsyncSync, renameSync } = fs;
  t.mock.method(fs, "writeFileSync", (target, data, options) => {
    if (failure === "write") {
      writeFileSync(target, data.slice(0, 4), options);
      throw Error("Disk full");
    }
    writeFileSync(target, data, options);
  });
  t.mock.method(fs, "fsyncSync", (fd) => {
    if (failure === "flush") throw Error("Disk full");
    fsyncSync(fd);
  });
  t.mock.method(fs, "renameSync", (from, to) => {
    if (failure === "rename") throw Error("File in use");
    renameSync(from, to);
  });
  const { invoke } = session(initial, {}, file);
  for (failure of ["write", "flush", "rename"]) {
    await assert.rejects(
      async () => invoke("set", "reviewMode", "matters"),
      /Disk full|File in use/,
    );
    assert.equal(readFileSync(file, "utf8"), original);
    assert.deepEqual(fs.readdirSync(dir), ["preferences.json"]);
  }
  failure = "";
  await invoke("set", "voice", false);
  const saved = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(saved.reviewMode, "all");
  assert.equal(saved.shortcut, initial.shortcut);
  assert.equal(saved.voice, false);
  if (process.platform !== "win32")
    assert.equal(fs.statSync(file).mode & 0o077, 0);
  assert.deepEqual(fs.readdirSync(dir), ["preferences.json"]);
  assert.equal(fs.fsyncSync.mock.callCount(), 3);
});

for (const [name, id, variable, key, model] of [
  [
    "OpenRouter",
    "openrouter",
    "OPENROUTER_API_KEY",
    "sk-or-synthetic",
    "test/vision",
  ],
  [
    "Anthropic",
    "anthropic",
    "ANTHROPIC_API_KEY",
    "sk-ant-api03-fixture",
    "claude-fixture",
  ],
])
  test(`Switch AI can check an inactive ${name} environment key without exposing it`, async () => {
    const env = { [variable]: key };
    const initial = {
      provider: "chatgpt",
      models: { [id]: model },
    };
    const { checks, writes, invoke } = session(initial, env);
    const payloads = [];
    const panel = { addEventListener() {}, querySelector() {}, append() {} };
    const ui = {
      panel,
      window: panel,
      $: () => panel,
      fail: assert.fail,
      h: () => ({ remove() {} }),
      tip() {},
      reason: (e) => e.message,
      tr: (s, args) => s.replace("{variable}", args?.variable),
      opens: (title, detail, onclick) => ({
        title,
        detail,
        onclick,
        setAttribute(key, value) {
          this[key] = value;
        },
        getAttribute(key) {
          return this[key];
        },
        after() {},
        removeAttribute(key) {
          delete this[key];
        },
      }),
      document: {},
      prefs: {
        ...initial,
        models: modelSettings(initial, env),
        credentials: credentials(initial, {}),
      },
      sky: {
        invoke(name, payload) {
          if (name === "settings") return new Promise(() => {});
          payloads.push(JSON.parse(JSON.stringify(payload)));
          return invoke(name, payload);
        },
      },
    };
    const row = runInNewContext(
      readFileSync(require.resolve("../app/settings"), "utf8") +
        `\npage = "switch";
      applyPrefs = (saved) => Object.assign(prefs, saved);
      go = (next) => page = next;
       () => pages.switch().find((entry) => entry?.title === ${JSON.stringify(name)});`,
      ui,
    );
    assert.equal(row(), undefined);
    ui.prefs.credentials = credentials(initial, env);
    const choice = row();
    assert.equal(choice?.detail, "Key from " + variable);
    assert.equal(checks.length, 0);
    const failed = choice.onclick({ isTrusted: true });
    assert.equal(choice["aria-disabled"], "true");
    assert.ok(
      !choice.disabled,
      "a pending reconnect remains keyboard focusable",
    );
    assert.deepEqual(payloads, [{ connection: id, model }]);
    assert.deepEqual(checks[0].args, [id, model, key]);
    checks[0].reject(Error("Refused"));
    await failed;
    assert.equal(choice["aria-disabled"], "false");
    assert.deepEqual(writes, []);
    assert.equal(ui.prefs.provider, "chatgpt");
    const accepted = choice.onclick({ isTrusted: true });
    checks[1].resolve();
    await accepted;
    assert.equal(writes[0].provider, id);
    assert.equal(
      writes[0][id === "openrouter" ? "routerSecret" : "anthropicSecret"],
      undefined,
    );
    assert.equal(JSON.stringify(ui.prefs).includes(key), false);
    assert.equal(row(), undefined);
    if (id === "openrouter") {
      ui.prefs.provider = "routerlive";
      assert.equal(row(), undefined);
    }
  });

test("an Anthropic model switch needs a successful check and does not leak its saved key", async () => {
  const key = "sk-ant-api03-fixture";
  const { checks, writes, invoke, settings } = session({
    provider: "anthropic",
    models: { anthropic: "claude-current" },
    anthropicSecret: Buffer.from(key).toString("base64"),
  });
  const change = () =>
    invoke("connect", { connection: "anthropic", model: "claude-selected" });
  const refused = change();
  assert.deepEqual(checks[0].args, ["anthropic", "claude-selected", key]);
  checks[0].reject(Error("Unavailable"));
  await assert.rejects(refused, /Unavailable/);
  assert.equal(settings().model, "claude-current");
  assert.deepEqual(writes, []);
  const stale = change();
  await invoke("connect", { connection: "here", model: "qwen3-vl-2b" });
  checks[1].resolve();
  assert.equal(await stale, null);
  const accepted = change();
  checks[2].resolve();
  assert.equal((await accepted).model, "claude-selected");
  assert.deepEqual(
    writes.map((c) => c.provider),
    ["here", "anthropic"],
  );
  assert(!JSON.stringify(settings()).includes(key));
});

for (const leave of [
  "back",
  "return",
  "close",
  "native close",
  "new visit",
  "replace window",
  "replace frame",
])
  test(`a successful setup key check cannot save after ${leave}`, async () => {
    const original = {
      provider: "openai",
      onboarded: true,
      models: { openai: "current", anthropic: "claude-previous" },
      secret: Buffer.from("existing-fixture").toString("base64"),
      anthropicSecret: Buffer.from("sk-ant-api03-existing").toString("base64"),
      autoListen: false,
    };
    const page = session(original);
    page.navigate("key");
    const pending = page.fromSetup("connect", {
      connection: "anthropic",
      model: "claude-selected",
      key: "sk-ant-api03-new",
    });
    assert.equal(page.checks.length, 1);
    if (leave === "close") page.closeSetup();
    else if (leave === "native close") page.setup.window.emit("close");
    else if (leave === "new visit") page.setup.open("key");
    else if (leave === "replace window") {
      page.setup.window.emit("closed");
      page.navigate("key");
    } else if (leave === "replace frame")
      page.setup.window.webContents.mainFrame = {};
    else {
      page.navigate("ai");
      if (leave === "return") page.navigate("key");
    }
    const writes = page.writes.length;
    page.checks[0].resolve();
    assert.equal(await pending, null);
    assert.equal(
      page.writes.length,
      writes,
      "no connection write after navigation",
    );
    assert.deepEqual(page.writes.at(-1), {
      ...original,
      setupStep: leave === "back" ? "ai" : "key",
    });
    assert.equal(page.settings().provider, "openai");
    if (leave === "close") {
      page.setup.window.emit("closed");
      assert.equal(await page.invoke("voice", true), undefined);
    }
    assert.deepEqual(page.clients, []);
  });

test("setup navigation does not cancel a bar check; a current setup key is still accepted", async () => {
  const page = session({ provider: "here", autoListen: false });
  const pending = page.connect("bar-model");
  page.navigate("key");
  page.checks[0].resolve();
  assert.equal((await pending).model, "bar-model");
  const choice = {
    connection: "anthropic",
    model: "claude-selected",
    key: "sk-ant-api03-new",
  };
  const refused = page.fromSetup("connect", choice);
  page.checks[1].reject(Error("Refused"));
  await assert.rejects(refused, /Refused/);
  assert.equal(page.settings().model, "bar-model");
  const replacement = page.fromSetup("connect", choice);
  const helper = (page.setup.helper = page.setup.create());
  for (const event of [
    { sender: page.setup.window.webContents, senderFrame: {} },
    { sender: helper.webContents, senderFrame: helper.webContents.mainFrame },
  ]) {
    page.navigate("ai", event);
    await assert.rejects(
      page.invokeAs(event, "connect", choice),
      /Unknown window/,
    );
  }
  page.checks[2].resolve();
  assert.equal((await replacement).model, choice.model);
  assert.equal(
    Buffer.from(page.writes.at(-1).anthropicSecret, "base64").toString(),
    choice.key,
  );
  assert.equal(page.writes.at(-1).autoListen, false);
});

for (const previous of [undefined, "retired-provider", "here"])
  test(`Anthropic requires a checked desktop choice after ${previous ?? "Decide later"}`, async () => {
    const env = { ANTHROPIC_API_KEY: "sk-ant-api03-fixture" };
    const model = "claude-fixture";
    const initial = {
      provider: previous,
      onboarded: true,
      autoListen: true,
      shareControls: true,
      reviewMode: "never",
      models: { anthropic: model },
    };
    const { invoke, command, settings, opened, checks, writes, clients } =
      session(initial, env);
    const activeBefore = previous === "here";
    assert.equal(settings().configured, activeBefore);
    if (!activeBefore) {
      // A screen question must take the setup branch before capture or inference.
      await command("What color is the sample page?");
      assert.deepEqual(opened, ["ai"]);
      // An automatic start without a configured AI must leave setup alone.
      assert.equal(await invoke("voice", true), undefined);
      assert.deepEqual(opened, ["ai"]);
    }
    assert.deepEqual([checks, writes, clients], [[], [], []]);
    const choose = () => invoke("connect", { connection: "anthropic", model });
    const refused = choose();
    assert.deepEqual(checks[0].args, [
      "anthropic",
      model,
      env.ANTHROPIC_API_KEY,
    ]);
    checks[0].reject(Error("Not available"));
    await assert.rejects(refused, /Not available/);
    assert.deepEqual(writes, []);
    assert.equal(settings().configured, activeBefore);
    const accepted = choose();
    assert.deepEqual(writes, []);
    checks[1].resolve();
    assert.equal((await accepted).provider, "anthropic");
    assert.equal(writes.length, 1);
    assert.equal(writes[0].reviewMode, "matters");
    assert.equal(writes[0].shareControls, false);
    assert.equal(writes[0].autoListen, false);
    assert.deepEqual(clients, []);
  });

test("an entered key is checked and used although Windows has one too", async () => {
  const env = { DEEPSEEK_API_KEY: "sk-from-windows" };
  const { checks, writes, invoke } = session({}, env);
  const enter = (key) =>
    invoke("connect", { connection: "deepseek", model: "deepseek-flash", key });
  const refused = enter("sk-mistyped");
  assert.equal(checks[0].args[2], "sk-mistyped");
  checks[0].reject(Error("Refused"));
  await assert.rejects(refused, /Refused/);
  assert.deepEqual(writes, []);

  const accepted = enter("sk-entered");
  assert.equal(checks[1].args[2], "sk-entered");
  checks[1].resolve();
  await accepted;
  assert.equal(writes[0].provider, "deepseek");
  const saved = Buffer.from(writes[0].deepseekSecret, "base64").toString();
  assert.equal(saved, "sk-entered");
  assert.ok(!JSON.stringify(writes).includes(env.DEEPSEEK_API_KEY));
  invoke("forgetKey");
  assert.equal(writes[1].deepseekSecret, undefined);
  assert.equal(writes[1].enteredKeys, undefined);
});

test("only the visible focused bar can save Instructions, even if setup owns the sending frame", () => {
  const { invoke, fromSetup, writes, barContents } = session({
    controlMode: "guide",
  });
  const edit = ["set", "preferences", "Manual edit", ""];
  assert.throws(() => fromSetup(...edit));
  barContents.focused = false;
  assert.throws(() => invoke(...edit));
  barContents.focused = true;
  barContents.visible = false;
  assert.throws(() => invoke(...edit));
  assert.deepEqual(writes, []);
  barContents.visible = true;
  invoke(...edit);
  assert.throws(() => invoke(...edit), /Instructions changed/);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].preferences, "Manual edit");
  fromSetup("set", "localVoice", true);
  assert.equal(writes.at(-1).localVoice, true);
});

test("an earlier check cannot undo a newer model, key or setup progress", async () => {
  const { checks, writes, invoke, connect } = session();
  const first = connect("first");
  const second = connect("second");
  checks[1].resolve();
  await second;
  invoke("set", "setupStep", "practice");
  invoke("set", "preferences", "Current instructions", "");
  checks[0].resolve();
  const stale = await first;
  assert.equal(writes.length, 3);
  const saved = writes.at(-1);
  assert.equal(saved.models.openai, "second");
  assert.equal(
    Buffer.from(saved.secret, "base64").toString(),
    "synthetic-second",
  );
  assert.equal(saved.preferences, "Current instructions");
  assert.equal(saved.setupStep, "practice");
  assert.equal(stale, null);
});

test("the latest key check keeps settings changed while it ran", async () => {
  const { checks, writes, invoke, connect } = session();
  const pending = connect("vision");
  invoke("set", "preferences", "Updated while checking", "");
  invoke("set", "reviewMode", "all");
  invoke("set", "autoListen", true);
  invoke("set", "shareControls", true);
  checks[0].resolve();
  await pending;
  const saved = writes.at(-1);
  assert.equal(saved.models.openai, "vision");
  assert.equal(saved.preferences, "Updated while checking");
  assert.equal(saved.reviewMode, "all");
  // Consent for the old provider stays with that provider.
  assert.notEqual(saved.autoListen, true);
  assert.equal(saved.shareControls, false);
  assert.equal(checks.length, 1);
});

test("a key change keeps the current provider’s consent and a switch respects an opt-out", async () => {
  for (const same of [true, false]) {
    const { checks, writes, invoke, connect } = session({
      provider: same ? "openai" : "chatgpt",
    });
    const pending = connect("vision");
    invoke("set", "autoListen", same);
    invoke("set", "shareControls", true);
    invoke("set", "reviewMode", "never");
    checks[0].resolve();
    await pending;
    const saved = writes.at(-1);
    assert.equal(saved.autoListen, same);
    assert.equal(saved.shareControls, same);
    assert.equal(saved.reviewMode, same ? "never" : "matters");
  }
});

test("a superseded check cannot save or report an error while its replacement is pending", async () => {
  for (const outcome of ["resolve", "reject"]) {
    const { checks, writes, connect } = session();
    const first = connect("first");
    const second = connect("second");
    checks[0][outcome](Error("old error"));
    assert.equal(await first, null);
    checks[1].reject(Error("new error"));
    await assert.rejects(second, /new error/);
    assert.deepEqual(writes, []);
  }
});

test("forgetting a key or selecting a local model cancels an earlier check", async () => {
  for (const forget of [true, false]) {
    const { checks, writes, invoke, connect } = session({
      provider: "openai",
      secret: Buffer.from("synthetic").toString("base64"),
    });
    const pending = connect("replacement");
    if (forget) await invoke("forgetKey");
    else await invoke("connect", { connection: "here", model: "qwen3-vl-2b" });
    checks[0].resolve();
    await pending;
    assert.equal(writes.length, 1);
    if (forget) assert.equal(writes[0].secret, undefined);
    else assert.equal(writes[0].provider, "here");
  }
});
