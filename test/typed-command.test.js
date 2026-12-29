const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { EventEmitter } = require("node:events");
const { setImmediate: tick } = require("node:timers/promises");
const { longPause } = require("../app/commands");

function loadCommand(t, Client, driver = {}, cursor, options = {}) {
  const ipcMain = new EventEmitter();
  const lifecycle = new EventEmitter();
  const handles = new Map();
  ipcMain.handle = (name, fn) => handles.set(name, fn);
  if (driver.gnome) t.after(() => ipcMain.emit("stop", {}));
  // Load the real command handler with no desktop, credentials, or provider.
  function stub(name, exports) {
    const id = require.resolve(name);
    const original = require.cache[id];
    require.cache[id] = { loaded: true, exports };
    t.after(() => {
      if (original) require.cache[id] = original;
      else delete require.cache[id];
    });
  }
  const display = {
    id: 1,
    bounds: { x: 0, y: 0, width: 1000, height: 800 },
    workArea: { x: 0, y: 0, width: 1000, height: 800 },
    scaleFactor: 1,
  };
  stub("electron", {
    ipcMain,
    nativeImage: options.nativeImage,
    desktopCapturer: options.desktopCapturer,
    app: {
      commandLine: { appendSwitch() {} },
      relaunch() {},
      exit() {},
      requestSingleInstanceLock: () => false,
      quit() {},
      on: (...args) => lifecycle.on(...args),
      getVersion: () => "",
      getLoginItemSettings: () => ({}),
      getPath: () => options.directory,
    },
    globalShortcut: {
      isRegistered: () => true,
      unregister() {},
      unregisterAll() {},
    },
    screen: {
      getCursorScreenPoint: cursor,
      getPrimaryDisplay: () => display,
      getAllDisplays: () => [display, ...(options.displays ?? [])],
      getDisplayNearestPoint: ({ x }) =>
        [display, ...(options.displays ?? [])].find(
          ({ bounds }) => x >= bounds.x && x < bounds.x + bounds.width,
        ),
      getDisplayMatching: () => ({
        ...display,
        workArea: display.bounds,
        scaleFactor: options.scale?.() ?? 1,
      }),
      screenToDipRect: (_, rect) =>
        Object.fromEntries(
          Object.entries(rect).map(([key, value]) => [key, value / 2]),
        ),
      dipToScreenRect: (_, rect) => rect,
      screenToDipPoint: (point) => point,
      dipToScreenPoint: (point) => point,
    },
    systemPreferences: {
      isTrustedAccessibilityClient: () => true,
      getMediaAccessStatus: () => "granted",
    },
  });
  stub("../app/updates", {
    Updates: class {
      installs() {}
    },
  });
  // The fixture uses one unscaled monitor unless it provides native geometry.
  driver.cursorPixels ??= cursor;
  driver.monitorPixels ??= (rect) => rect;
  stub("../app/native", driver);
  stub("../app/linux", { linux: () => driver });
  if (options.browser)
    stub("../app/browser", {
      ...require("../app/browser"),
      createBrowser: () => options.browser,
    });
  stub("../app/controls/platform", {
    platformAccess: () => options.access ?? { close() {} },
  });
  if (options.x11Idle)
    stub("../app/x11-idle", { x11Idle: () => options.x11Idle });
  // Never raise a real window.
  stub("../app/controls/forward-mac", {
    bringForward: options.bringForward ?? (async () => false),
  });
  if (options.approve) {
    stub("../app/controls/review", {
      approve: options.approve,
      reviewing: options.reviewing ?? (() => false),
      reviewCount: options.reviewCount ?? (() => 0),
      patchMatches: (before, after) => before === after,
    });
    stub("../app/controls/front", {
      ...require("../app/controls/front"),
      frontApp: options.frontApp ?? (() => ({ name: "Editor", pid: 42 })),
      frontWindow: () => "editor:42",
      keepFront: () => ({ stop() {} }),
    });
  } else {
    // The dispatcher constructs LastApp eagerly on macOS. No fixture should
    // read the real foreground app just because it needs no review callback.
    stub("../app/controls/front", {
      ...require("../app/controls/front"),
      frontApp: () => null,
      frontWindow: () => "editor:42",
    });
  }
  if (options.frontWindow) {
    stub("../app/controls/front", {
      ...require("../app/controls/front"),
      frontWindow: options.frontWindow,
      frontApp: () => null,
    });
    stub("../app/controls/window-mac", options.macSource);
  }
  const {
    sharesNames,
    saveConfig,
    listensOnOpen,
  } = require("../app/providers");
  stub("../app/providers", {
    sharesNames,
    saveConfig,
    credentials: () => ({}),
    listensOnOpen,
    takeProviderEnvironment: () => ({}),
    desktopProvider: (config) =>
      config.provider || (options.offline ? undefined : "chatgpt"),
    readKey: () => "",
    modelSettings: () => ({}),
    reviewLevel: () => options.reviewLevel ?? "all",
    slots: {},
  });
  if (options.capturesOff)
    stub("../app/windows-capture", { capturesOff: options.capturesOff });
  stub("../app/codex", { Subscription: Client });
  stub("../app/gemini", { Gemini: Client });
  stub("../app/minicpm", Client);
  const main = require.resolve("../app/main");
  // A real command must come from the bar's main frame.
  const ends = new EventEmitter();
  const webContents = {
    mainFrame: {},
    send(_channel, name, data) {
      options.ui?.(name, data);
      if (name === "open") webContents.opened = data;
      if (name === "release") options.release?.();
      if (name === "media" && options.media) {
        const frame = options.media(data);
        if (frame === "no answer") return;
        queueMicrotask(() =>
          ipcMain.emit(
            "result",
            { sender: webContents, senderFrame: webContents.mainFrame },
            data.id,
            frame?.error ? null : frame,
            frame?.error,
          ),
        );
      }
      if (name === "lesson") webContents.lesson = data;
      if (name === "end") {
        webContents.last = data;
        ends.emit("end", data);
      }
    },
  };
  const fakeBar = {
    options,
    webContents,
    isDestroyed: () => false,
    isFocused: () => false,
    isVisible: () => true,
    show() {},
    focus() {},
  };
  compileFunction(
    fs.readFileSync(main, "utf8") +
      `
      bar=fakeBar;
      if (fakeBar.options.focusCoach) setup = {focusCoach:fakeBar.options.focusCoach};
      if (fakeBar.options.refreshAppearance) {
        refreshAppearance=fakeBar.options.refreshAppearance;
        setup={owns: (e) => e.sender === fakeBar.options.setup && e.senderFrame === e.sender.mainFrame, send() {}};
      }
      visibility=fakeBar.options.visibility ?? {park(){},restore(){},review(){}};
      if (fakeBar.options.directory) configPath=require('node:path').join(fakeBar.options.directory, 'preferences.json');
      if (fakeBar.options.previous) previous=fakeBar.options.previous;
      if (fakeBar.options.overlay) overlay=fakeBar.options.overlay;
      if (!fakeBar.options.media) guard.read=async()=>"same";
      if (fakeBar.options.foreground || fakeBar.options.frontWindow) {
        config = { oneWindow:true, reviewMode:"all", shareControls:true };
        if (fakeBar.options.foreground) windowOnly.foreground = fakeBar.options.foreground;
        fakeBar.showFromShortcut = show;
        fakeBar.selection = () => windowOnly.pin;
        fakeBar.inputPixels = () => monitorPixels(shared());
        fakeBar.prepareSelection = (target)=>{candidate=target};
        fakeBar.source = ()=>new Promise(resolve=>sharing.answer(resolve));
        fakeBar.act = act;
        fakeBar.observe = (frame)=>guard.observe(frame,true);
      }
      fakeBar.take = media;
      if (fakeBar.options.history) activity = fakeBar.options.history;
      fakeBar.release = releaseScreen;
      if (fakeBar.options.config) {
        config = fakeBar.options.config;
        if (!fakeBar.options.realObservation) guard.observe = async (_, share) => (share ? "names" : "");
        fakeBar.settings = settings;
        fakeBar.stepped = () => (acted = true);
      }
      fakeBar.listening = () => (voice = true);
      fakeBar.takeover = () => finish("Paused. You took over.", "paused");
      fakeBar.canStop = () => presenceState().busy;
      fakeBar.busy = () => busy;
      fakeBar.uncertain = () => {
        guard.unverified = true;
        guard.reason = "scroll";
        finish("done");
      };
    `,
    ["require", "__dirname", "fakeBar", "process"],
    { filename: main },
  )(
    createRequire(main),
    path.dirname(main),
    fakeBar,
    options.platform
      ? Object.create(process, {
          platform: { value: options.platform },
          env: { value: options.env || {} },
        })
      : process,
  );
  const [command] = ipcMain.listeners("command");
  const submit = (event, input, editor) =>
    command(
      { sender: webContents, senderFrame: webContents.mainFrame, ...event },
      input,
      editor,
    );
  const [next] = ipcMain.listeners("next");
  submit.last = () => webContents.last;
  submit.opened = () => webContents.opened;
  submit.diagnostics = (event) => handles.get("testAccess")(event);
  submit.choose = (value) =>
    handles.get("set")(
      { sender: webContents, senderFrame: webContents.mainFrame },
      "workScreen",
      value,
    );
  submit.option = (name, value, event = {}) =>
    handles.get("set")(
      { sender: webContents, senderFrame: webContents.mainFrame, ...event },
      name,
      value,
    );
  submit.permission = (action, event = {}) =>
    handles.get("permissions")(
      { sender: webContents, senderFrame: webContents.mainFrame, ...event },
      action,
    );
  submit.bar = fakeBar;
  submit.connect = (choice) =>
    handles.get("connect")(
      { sender: webContents, senderFrame: webContents.mainFrame },
      choice,
    );
  submit.quit = () => lifecycle.emit("will-quit");
  submit.editInstructions = (text, before) =>
    handles.get("set")(
      { sender: webContents, senderFrame: webContents.mainFrame },
      "preferences",
      text,
      before,
    );
  submit.audio = (bytes, event = {}) =>
    ipcMain.emit(
      "audio",
      {
        sender: webContents,
        senderFrame: webContents.mainFrame,
        ...event,
      },
      bytes,
    );
  submit.activity = (op, event = {}) =>
    handles.get("activity")(
      { sender: webContents, senderFrame: webContents.mainFrame, ...event },
      op,
    );
  submit.historyOn = (value, event = {}) =>
    handles.get("set")(
      { sender: webContents, senderFrame: webContents.mainFrame, ...event },
      "activityHistory",
      value,
    );
  submit.setMode = (value, event = {}) =>
    handles.get("set")(
      { sender: webContents, senderFrame: webContents.mainFrame, ...event },
      "controlMode",
      value,
    );
  submit.action = (act, event = {}, id = webContents.last?.offerId) =>
    next(
      { sender: webContents, senderFrame: webContents.mainFrame, ...event },
      act,
      id,
    );
  submit.lesson = () => webContents.lesson;
  submit.retry = () => submit.action("retry");
  submit.listen = (offerId, event = {}) =>
    handles.get("voice")(
      { sender: webContents, senderFrame: webContents.mainFrame, ...event },
      false,
      undefined,
      offerId,
    );
  submit.autoListen = (event = {}) =>
    handles.get("voice")(
      { sender: webContents, senderFrame: webContents.mainFrame, ...event },
      true,
    );
  submit.speechEnded = (id, event = {}) =>
    ipcMain.emit(
      "answerSpeechEnded",
      { sender: webContents, senderFrame: webContents.mainFrame, ...event },
      id,
    );
  submit.next = (act) =>
    new Promise((resolve) => {
      ends.once("end", resolve);
      submit.action(act);
    });
  submit.stop = () => ipcMain.emit("stop", {});
  submit.hide = () => ipcMain.emit("hide", { sender: webContents });
  return submit;
}

test("practice Tab cannot hand off from a DOM-focused control in an inactive bar or from another frame", (t) => {
  const moves = [];
  const command = loadCommand(t, class {}, {}, () => ({ x: 0, y: 0 }), {
    focusCoach: (last) => moves.push(last),
  });
  command.action("practice"); // Correct sender and DOM target, but no native focus.
  command.bar.isFocused = () => true;
  command.action("practice", { sender: {} });
  command.action("practice:last", { senderFrame: {} });
  assert.deepEqual(moves, []);
  command.action("practice");
  command.action("practice:last");
  assert.deepEqual(moves, [false, true]);
});

test("a model in Guide receives pointing instructions before it proposes an action", async (t) => {
  let instructions, sessionMode;
  class Client {
    constructor(_, options) {
      instructions = options.preferences;
      sessionMode = options.controlMode;
      this.done = options.done;
    }
    async ask() {
      this.done("Use the setting shown on the screen.");
    }
    close() {}
  }
  const submit = loadCommand(t, Client, {}, undefined, {
    platform: "linux",
    // A damaged explicit setting cannot grant input or enter the prompt as instructions.
    config: { provider: "chatgpt", controlMode: "not-a-control-mode" },
  });
  t.after(submit.stop);
  await submit.listen();
  assert.equal(sessionMode, "guide");
  assert.match(instructions, /Guide mode/);
  assert.match(instructions, /label, box or line/);
  assert.match(instructions, /user performs/);
  assert.doesNotMatch(instructions, /not-a-control-mode/);
});

test("only a boolean from the bar's main frame saves Pause motion and notifies open windows", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "parachute-motion-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const setup = { mainFrame: {} };
  let notifications = 0;
  const command = loadCommand(t, class {}, {}, undefined, {
    platform: "linux",
    config: { appearance: "dark", sound: false },
    refreshAppearance: () => notifications++,
    directory,
    setup,
  });
  const set = (value, event) => command.option("pauseMotion", value, event);
  assert.equal(command.bar.settings().pauseMotion, false, "old profile");
  for (const event of [
    { sender: setup, senderFrame: setup.mainFrame },
    { senderFrame: {} },
    { sender: {} },
  ])
    assert.throws(() => set(true, event));
  for (const value of ["false", 1, null, {}]) assert.throws(() => set(value));
  const file = path.join(directory, "preferences.json");
  assert.equal(fs.existsSync(file), false);
  assert.equal(notifications, 0);
  for (const [i, value] of [true, false].entries()) {
    assert.equal(set(value).pauseMotion, value);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), {
      appearance: "dark",
      sound: false,
      pauseMotion: value,
    });
    assert.equal(notifications, i + 1);
  }
});

test("only the current local speech turn authorizes one read-aloud, never typed or direct audio", async (t) => {
  for (const localVoice of [false, true]) {
    let calls;
    let sequence = 0;
    const audio = [];
    class Client {
      constructor(_, callbacks) {
        calls = callbacks;
      }
      interrupt() {
        calls.cancel();
      }
      ask() {
        calls.done("Typed answer");
        return Promise.resolve();
      }
      close() {}
      audio(block) {
        audio.push(block);
      }
    }
    const command = loadCommand(t, Client, {}, undefined, {
      platform: "linux",
      config: { provider: "chatgpt", localVoice, spokenAnswers: true },
    });
    t.after(command.stop);
    const session = await command.listen();
    assert.ok(Number.isSafeInteger(session.voiceSession));
    const spoken = () => {
      calls.cancel();
      calls.status("Thinking…");
      const turn = new AbortController();
      calls.workflow("Explain this sample " + ++sequence, turn.signal);
      return turn;
    };
    spoken();
    await command({}, "What about the typed sample?");
    assert.equal(command.last().voiceSession, undefined);
    const old = spoken();
    calls.cancel();
    calls.done("Canceled answer", old.signal);
    assert.equal(command.last().voiceSession, undefined);
    const current = spoken();
    calls.done("Late result from the replaced request", old.signal);
    assert.equal(command.last().voiceSession, undefined);
    calls.done("Final spoken answer", current.signal);
    assert.equal(
      command.last().voiceSession,
      localVoice ? session.voiceSession : undefined,
    );
    command.audio(Buffer.alloc(640));
    assert.equal(audio.length, localVoice ? 0 : 1);
    if (localVoice) {
      assert.equal(command.bar.canStop(), true);
      command.speechEnded(session.voiceSession - 1);
      command.speechEnded(session.voiceSession, { senderFrame: {} });
      assert.equal(command.bar.canStop(), true);
      command.speechEnded(session.voiceSession);
      assert.equal(command.bar.canStop(), false);
      const next = await command.listen();
      assert.notEqual(next.voiceSession, session.voiceSession);
      calls.done("Stale answer after restart");
      assert.equal(command.last().voiceSession, undefined);
    }
    command.stop();
  }
});

test("Spoken answers keeps its own saved choice and fails closed at the final handoff", async (t) => {
  const grants = [];
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "parachute-speech-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let callbacks;
  class Client {
    constructor(_, c) {
      callbacks = c;
    }
    close() {}
  }
  const command = loadCommand(t, Client, {}, undefined, {
    platform: "linux",
    ui: (name, id) => {
      if (name === "readAnswer") grants.push(id);
    },
    // An upgraded installation explicitly chose Sound long before replies could be read aloud.
    config: { provider: "chatgpt", localVoice: true, sound: true },
    directory,
  });
  t.after(command.stop);
  const choose = (name, value, event) => command.option(name, value, event);
  assert.equal(command.bar.settings().sound, true);
  assert.throws(() => choose("spokenAnswers", true, { senderFrame: {} }));
  assert.throws(() => choose("spokenAnswers", "false"));
  const s = await command.listen();
  const final = () => {
    callbacks.cancel();
    callbacks.status("Thinking…");
    const { signal } = new AbortController();
    callbacks.workflow("Explain the sample", signal);
    callbacks.done("Finished answer", signal);
    return command.last().voiceSession;
  };
  assert.equal(
    final(),
    undefined,
    "Existing Sound consent must not authorize reading an answer",
  );
  assert.equal(command.bar.settings().spokenAnswers, false);
  choose("spokenAnswers", false);
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(directory, "preferences.json")))
      .spokenAnswers,
    false,
  );
  assert.equal(final(), undefined);
  choose("sound", false);
  choose("spokenAnswers", true);
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(directory, "preferences.json")))
      .spokenAnswers,
    true,
  );
  assert.equal(command.bar.settings().sound, false);
  assert.equal(final(), undefined);
  choose("sound", true);
  command.bar.isVisible = () => false;
  assert.equal(
    final(),
    s.voiceSession,
    "even a hidden bar must release capture",
  );
  assert.deepEqual(grants, []);
  command.bar.isVisible = () => true;
  const again = await command.listen();
  assert.equal(final(), again.voiceSession);
  assert.deepEqual(grants, [again.voiceSession]);
});

for (const action of [
  "show",
  "already restoring",
  "hide",
  "stop",
  "new request",
  "new microphone",
  "restart and answer",
  "microphone starting",
  "muted",
  "opt out",
  "other media",
  "already hidden",
]) {
  test(`Hyprland fast spoken reply: ${action}`, async (t) => {
    // Exercise the production park/remap promise, without a compositor or a device.
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const lookup = Promise.withResolvers(),
      opening = Promise.withResolvers();
    let visible = true,
      shown = 0,
      callbacks,
      after = 0;
    const win = Object.assign(new EventEmitter(), {
      webContents: new EventEmitter(),
      isDestroyed: () => false,
      isVisible: () => visible,
      isFocused: () => false,
      hide: () => {
        visible = false;
      },
      showInactive: () => {
        shown++;
        visible = true;
      },
    });
    const visibility = new (require("../app/visibility").Visibility)(win, {
      hypr: true,
      activeWindow: () => lookup.promise,
    });
    const grants = [],
      config = {
        provider: "chatgpt",
        localVoice: true,
        spokenAnswers: true,
        sound: true,
      };
    let media = false;
    class Client {
      constructor(_, c) {
        callbacks = c;
      }
      voiceReady() {
        return restart ? opening.promise : Promise.resolve();
      }
      audio() {
        after++;
      }
      close() {}
    }
    const command = loadCommand(t, Client, {}, undefined, {
      platform: "linux",
      config,
      visibility,
      browser: { cancel() {}, isOpen: () => media },
      ui: (name, id) => {
        if (name === "readAnswer") grants.push(id);
      },
    });
    command.bar.isVisible = win.isVisible;
    command.bar.hide = win.hide;
    t.after(command.stop);
    let restart = false,
      next;
    const s = await command.listen();
    const { signal } = new AbortController();
    callbacks.cancel();
    callbacks.status("Thinking…");
    callbacks.workflow("Describe the sample", signal);
    if (action === "already hidden") win.hide();
    else assert.ok(visibility.park());
    if (action === "already restoring") callbacks.preview();
    callbacks.done("Final answer", signal);
    command.audio(Buffer.alloc(640));
    assert.equal(
      after,
      0,
      "main rejects queued PCM before native visibility changes",
    );
    assert.equal(
      command.last().voiceSession,
      s.voiceSession,
      "renderer must receive the mic-release handoff immediately",
    );
    assert.deepEqual(grants, []);
    if (action === "hide") command.hide();
    if (action === "stop") command.stop();
    if (action === "new request") callbacks.cancel();
    if (["new microphone", "restart and answer"].includes(action)) {
      const nextId = (await command.listen()).voiceSession;
      assert.notEqual(nextId, s.voiceSession);
      if (action === "restart and answer") {
        callbacks.cancel();
        callbacks.status("Thinking…");
        const { signal } = new AbortController();
        callbacks.workflow("Describe the next sample", signal);
        callbacks.done("New answer", signal);
        assert.equal(command.last().voiceSession, nextId);
      }
    }
    if (action === "microphone starting") {
      restart = true;
      next = command.listen();
    }
    if (action === "muted") config.sound = false;
    if (action === "opt out") config.spokenAnswers = false;
    if (action === "other media") media = true;
    lookup.resolve({ pid: 42, address: "fixture" });
    await tick();
    t.mock.timers.tick(500);
    await tick();
    assert.deepEqual(
      grants,
      ["show", "already restoring"].includes(action) ? [s.voiceSession] : [],
      "a newer reply cannot borrow the old session's remap",
    );
    if (next) {
      opening.resolve();
      assert.notEqual((await next).voiceSession, s.voiceSession);
    }
    if (["hide", "already hidden"].includes(action)) {
      assert.equal(visible, false);
      assert.equal(shown, 0);
    }
  });
}

// Only the OS, the provider and the physical review window are doubles. Use the
// real command IPC, live callbacks, workflow files, Guard and settings handler.
function modeDesktop(t, mode, extra = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "parachute-mode-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const s = {
    calls: [],
    marks: [],
    reviews: [],
    window: "editor",
    frame: "one",
    field: "search",
    userClicks: 0,
    point: { x: 500, y: 400 },
  };
  class Client {
    constructor(_, callbacks) {
      s.client = callbacks;
      this.interrupt = callbacks.cancel;
    }
    async ask() {}
    close() {}
  }
  const driver = {
    typing: () => false,
    keyboardTarget: async () => s.window,
    clicks: () => s.userClicks,
    move: (p) => {
      s.point = { ...p };
      s.calls.push("move");
    },
    scroll: (dy) => s.calls.push(["scroll", dy]),
    click: () => s.calls.push("click"),
    press: (key) => s.calls.push(key),
    type: (text) => s.calls.push(text),
    launch: (name) => s.calls.push(name),
    ...extra.driver,
  };
  const button = {
    id: "one",
    role: "button",
    name: "Find",
    x: 100,
    y: 50,
    width: 60,
    height: 30,
  };
  const access = {
    close() {},
    focus: async () => ({
      window: s.window,
      frame: { x: 0, y: 0, width: 1000, height: 800 },
      field: { id: s.field, x: 100, y: 30, width: 100, height: 30 },
    }),
    run: async (method, target) => {
      if (method === "snapshot")
        return {
          window: s.window,
          controls: [
            { ...button, ...s.buttonPosition, id: s.control ?? button.id },
          ],
        };
      if (method === "matches")
        return target.control.id === (s.control ?? button.id);
      if (method === "press") {
        s.calls.push("native press");
        s.onNativePress?.();
        return true;
      }
      assert.fail(method);
    },
  };
  s.accept = false;
  const submit = loadCommand(t, Client, driver, () => s.point, {
    platform: "linux",
    directory,
    config: { provider: "chatgpt", controlMode: mode },
    realObservation: true,
    access,
    media: ({ kind }) => {
      if (kind !== "frame") s.calls.push(kind);
      return s.frame;
    },
    approve: async (p, _tr, opts) => {
      // The fake panel models the actual fallback boundary, never an OS key.
      const owner = opts.globalKeys === false && (await opts.bindFocus());
      if (opts.globalKeys === false && (!owner || !(await owner(false))))
        return false;
      s.reviews.push(p);
      const accepted =
        typeof s.accept === "function" ? await s.accept(p) : s.accept;
      opts.onEnd?.(accepted ? "allow" : "no", {});
      return accepted && (!owner || (await owner(true)));
    },
    overlay: {
      isDestroyed: () => false,
      isVisible: () => false,
      setBounds() {},
      hide() {},
      showInactive() {},
      webContents: {
        send: (kind, data) => kind === "mark" && s.marks.push(data.action),
      },
    },
    ...extra.options,
  });
  t.after(submit.stop);
  return Object.assign(s, {
    submit,
    send: (text) => submit({}, text),
    directory,
  });
}

test("control mode comes from validated bar preferences; increasing authority needs its own decision", async (t) => {
  const s = modeDesktop(t, undefined);
  assert.equal(s.submit.bar.settings().controlMode, "drive");
  for (const value of [null, "DRIVE", "other", {}, ["drive"]])
    await assert.rejects(async () => s.submit.setMode(value));
  await assert.rejects(async () =>
    s.submit.setMode("guide", { senderFrame: {} }),
  );
  assert.equal((await s.submit.setMode("guide")).controlMode, "guide");
  await assert.rejects(async () => s.submit.setMode("drive"));
  assert.equal(s.reviews.length, 1);
  assert.equal(s.submit.bar.settings().controlMode, "guide");
  s.accept = true;
  assert.equal((await s.submit.setMode("dry-run")).controlMode, "dry-run");
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(s.directory, "preferences.json")))
      .controlMode,
    "dry-run",
  );
});

test("Guide blocks mixed AI batches, spoken local actions, numbered presses and typed commands before any effect", async (t) => {
  const s = modeDesktop(t, "guide");
  await s.send("Describe the page");
  const label = { action: "label", text: "Here", x: 200, y: 200 };
  for (const step of [
    { action: "move", x: 500, y: 500 },
    { action: "scroll", dy: 600 },
    { action: "type", text: "sample" },
    { action: "press", text: "tab" },
    { action: "open", text: "notes" },
    { action: "click", x: 500, y: 500 },
    { action: "record", seconds: 1 },
    { action: "copy_region", x: 0, y: 0, w: 1000, h: 1000 },
  ])
    await assert.rejects(s.client.act([label, step]), /Switch to Drive/);
  await assert.rejects(
    s.client.act([{ action: "open", text: "notes" }], true),
    /Switch to Drive/,
  );
  assert.deepEqual(s.marks, []);
  const area = { x: 10, y: 20, w: 100, h: 20, effect: "none" };
  await s.client.act([
    label,
    { action: "box", ...area },
    { action: "line", ...area },
  ]);
  assert.deepEqual(s.marks, ["label", "box", "line"]);
  await s.send("show numbers");
  await s.send("click 1");
  assert.match(JSON.stringify(s.submit.last()), /Switch to Drive/);
  for (const text of [
    "open notes",
    "type hello",
    "screenshot",
    "record 1",
    "scroll up",
  ]) {
    await s.send(text);
    assert.match(JSON.stringify(s.submit.last()), /Switch to Drive/);
    await s.submit.action("carry");
  }
  assert.deepEqual(s.calls, []);
  assert.deepEqual(s.reviews, []);
});

test("Guide can share opted-in control names for pointing, without offering clickable references", async (t) => {
  const s = modeDesktop(t, "guide", {
    options: {
      config: {
        provider: "chatgpt",
        controlMode: "guide",
        shareControls: true,
      },
    },
  });
  await s.send("Describe the page");
  assert.equal(await s.client.observe(s.frame, false), "");
  const hint = await s.client.observe(s.frame, true);
  assert.match(hint, /Find/);
  assert.doesNotMatch(hint, /click_control|c[0-9a-f]{12}-1/);
  assert.equal(s.client.controlRefs, false);
  assert.deepEqual(s.calls, []);
});

test("a dry-run workflow deletion needs a second, separate confirmation even after Run", async (t) => {
  const s = modeDesktop(t, "dry-run");
  const file = path.join(s.directory, "workflows.json");
  fs.writeFileSync(file, JSON.stringify({ example: ["wait"] }));
  s.accept = (p) => p.step.action === "preview";
  await s.send("delete workflow example");
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), { example: ["wait"] });
  assert.deepEqual(
    s.reviews.map((p) => p.step.action),
    ["preview", "delete workflow"],
  );
});

test("Dry run grants only the previewed batch and keeps the sensitive decision separate", async (t) => {
  const s = modeDesktop(t, "dry-run");
  await s.send("Describe the page");
  const steps = [
    { action: "label", text: "Here", x: 50, y: 50 },
    { action: "press", text: "enter" },
  ];
  await assert.rejects(s.client.act(steps), /cancel/i);
  assert.deepEqual(s.calls, []);
  assert.deepEqual(s.marks, []);
  s.reviews.length = 0;
  s.accept = (p) => p.step.action === "preview";
  await assert.rejects(s.client.act(steps), /cancel/i);
  assert.deepEqual(
    s.reviews.map((p) => p.step.action),
    ["preview", "press"],
  );
  assert.deepEqual(s.calls, []);
  assert.deepEqual(s.marks, ["label"]);
  s.accept = true;
  await s.send("press tab");
  assert.deepEqual(s.calls, ["tab"]);
  s.accept = false;
  await s.send("press tab");
  await s.submit.action("carry");
  assert.deepEqual(s.calls, ["tab"]);
});

test("Dry run: changed window, field, pixels, mode, Stop or a replacement request invalidate Run", async (t) => {
  const s = modeDesktop(t, "dry-run");
  for (const interrupt of [
    () => (s.window += "2"),
    () => (s.field += "2"),
    () => (s.frame += "2"),
    () => ++s.userClicks,
    s.submit.stop,
    () => s.send("Describe a different page"),
    () => s.submit.setMode("guide"),
  ]) {
    const before = s.reviews.length;
    s.accept = async () => {
      await interrupt();
      return true;
    };
    await s.send("press tab");
    assert.equal(s.reviews.length, before + 1);
    assert.deepEqual(s.calls, []);
  }
  await s.submit.action("retry");
  assert.deepEqual(s.calls, []);
});

test("a numbered choice in Dry run still requires the original numbered-control approval", async (t) => {
  const s = modeDesktop(t, "dry-run");
  s.accept = true;
  await s.send("show numbers");
  s.reviews.length = 0;
  s.accept = (p) => p.step.action === "preview";
  await s.send("click 1");
  assert.deepEqual(
    s.reviews.map((p) => [p.step.action, p.item?.number]),
    [
      ["preview", undefined],
      ["click", 1],
    ],
  );
  assert.deepEqual(s.calls, []);
});

test("a bound model call gets one batch decision and a sensitive review even with Never", async (t) => {
  const s = modeDesktop(t, "dry-run", { options: { reviewLevel: "never" } });
  await s.send("Describe the test window");
  await s.client.observe(s.frame, false);
  const act = s.client.bind(s.frame);
  s.accept = (p) => p.step.action === "preview";
  await assert.rejects(
    act([{ action: "press", text: "enter", effect: "send" }]),
    /cancel/i,
  );
  await assert.rejects(
    act([{ action: "press", text: "tab", effect: "none" }]),
    /target changed/,
  );
  assert.deepEqual(
    s.reviews.map((p) => p.step.action),
    ["preview", "press"],
  );
  assert.deepEqual(s.calls, []);
});

test("a new command invalidates an old preview even when the replacement stays in the separate browser", async (t) => {
  const ready = Promise.withResolvers(),
    old = Promise.withResolvers();
  let panel = false;
  const browser = {
    cancel() {},
    isOpen: () => true,
    target: () => null,
    close() {},
    open: assert.fail,
    perform: assert.fail,
  };
  const s = modeDesktop(t, "dry-run", {
    options: { browser, reviewing: () => panel },
  });
  s.accept = async () => {
    panel = true;
    ready.resolve();
    const result = await old.promise;
    panel = false;
    return result;
  };
  const first = s.send("press tab");
  await ready.promise;
  await s.send("close browser");
  old.resolve(true);
  await first;
  assert.deepEqual(s.calls, []);
});

test("a second live tool call cannot borrow a pending Run", async (t) => {
  const s = modeDesktop(t, "dry-run");
  await s.send("Describe the test window");
  const ready = Promise.withResolvers(),
    answer = Promise.withResolvers();
  s.accept = () => {
    ready.resolve();
    return answer.promise;
  };
  const first = s.client.act([{ action: "press", text: "tab" }], true);
  await ready.promise;
  await assert.rejects(
    s.client.act([{ action: "open", text: "notes" }], true),
    /pending/,
  );
  assert.deepEqual(s.calls, []);
  answer.resolve(true);
  await first;
  assert.deepEqual(s.calls, ["tab"]);
  assert.equal(s.reviews.length, 1);
});

test("Dry run pins a local wheel to its original point, not the place where Run was clicked", async (t) => {
  const s = modeDesktop(t, "dry-run");
  const seen = [];
  s.accept = (p) => {
    seen.push(p.batch?.[0]);
    s.point = { x: 100, y: 110 };
    return true;
  };
  await s.send("scroll down");
  assert.deepEqual(s.calls, ["move", ["scroll", 600]]);
  assert.deepEqual(s.point, { x: 500, y: 400 });
  assert.equal(seen.length, 1);
  assert.deepEqual([seen[0].x, seen[0].y], [500, 500]);
});

test("an X11 scroll at the pointer on another monitor uses the same target in Drive and Dry run", async (t) => {
  const bounds = { x: 1000, y: 0, width: 1000, height: 800 };
  const display = { id: 2, bounds, workArea: bounds, scaleFactor: 1 };
  for (const [mode, changed] of [
    ["drive", false],
    ["dry-run", false],
    ["dry-run", "before Run"],
    ["dry-run", "after Run"],
    ["dry-run", "replacement control"],
  ]) {
    const wheels = [];
    const s = modeDesktop(t, mode, {
      options: { displays: [display] },
      driver: {
        x11: true,
        frame: async () => ({ x: 0, y: 0, width: 800, height: 600 }),
        move: (p) => {
          s.point = p;
          if (changed === "after Run") s.frame = "replaced while landing";
        },
        scroll: (dy) => wheels.push([dy, { ...s.point }]),
      },
    });
    s.submit.bar.getBounds = () => ({ x: 100, y: 40, width: 240, height: 42 });
    s.point = { x: 1400, y: 400 };
    s.buttonPosition = { x: 1370, y: 385 };
    s.accept = () => {
      assert.deepEqual(wheels, []);
      s.point = { x: 1500, y: 210 }; // The review itself was clicked elsewhere.
      if (changed === "before Run")
        s.frame = "different content at the previewed position";
      if (changed === "replacement control") s.control = "other";
      return true;
    };
    await s.send("scroll down");
    assert.deepEqual(
      wheels,
      changed ? [] : [[600, { x: 1400, y: 400 }]],
      JSON.stringify(s.submit.last()),
    );
    if (mode === "dry-run") {
      assert.deepEqual(
        s.reviews.map((p) => [p.step.action, p.batch[0].x, p.batch[0].y]),
        [["preview", 400, 500]],
      );
      if (changed)
        assert.match(JSON.stringify(s.submit.last()), /target changed/);
    }
  }
});

test("a local click cannot acquire a visually identical replacement control during the separate sensitive review", async (t) => {
  const s = modeDesktop(t, "dry-run");
  s.point = { x: 130, y: 65 };
  s.accept = (p) => {
    if (p.step.action === "click") s.control = "replacement";
    return true;
  };
  await s.send("click");
  assert.deepEqual(
    s.reviews.map((p) => p.step.action),
    ["preview", "click"],
  );
  assert.deepEqual(s.calls, []);
});

for (const [first, step] of [
  ["pointer click", { action: "click", x: 600, y: 500 }],
  ["native button", { action: "click", x: 130, y: 81 }],
  ["launch", { action: "open", text: "notes" }],
  ["navigation key", { action: "press", text: "right" }],
])
  test(`Dry run after a ${first} continues only on the previewed target`, async (t) => {
    for (const changed of first === "native button"
      ? [false, "window", "used button"]
      : [false, "window"]) {
      const delivered = [];
      const completed = () => {
        delivered.push([first, s.window]);
        s.frame = "after";
        if (changed === "window") s.window = "other";
        if (changed === "used button") s.control = "redrawn";
      };
      const s = modeDesktop(t, "dry-run", {
        options: { reviewLevel: "never", frontApp: () => null },
        driver: {
          click: completed,
          launch: completed,
          press: (key) =>
            key === "right" ? completed() : delivered.push([key, s.window]),
        },
      });
      s.onNativePress = completed;
      s.accept = true;
      await s.send("Describe the test window");
      await s.client.observe(s.frame, false);
      const batch = s.client.bind(s.frame)([
        { ...step, effect: "none" },
        { action: "press", text: "tab", effect: "none" },
      ]);
      if (changed === "window") await assert.rejects(batch, /target changed/);
      else await batch;
      assert.deepEqual(
        delivered,
        changed === "window"
          ? [[first, "editor"]]
          : [
              [first, "editor"],
              ["tab", "editor"],
            ],
      );
      assert.equal(
        s.reviews.filter((p) => p.step.action === "preview").length,
        1,
      );
    }
  });

test("Dry run reviews a navigation key's declared cost separately; Drive keeps its normal navigation policy", async (t) => {
  for (const [mode, effect, allow, reviews, sends] of [
    [
      "dry-run",
      "pay",
      false,
      [
        ["preview", undefined],
        ["press", "pay"],
      ],
      [],
    ],
    [
      "dry-run",
      "pay",
      true,
      [
        ["preview", undefined],
        ["press", "pay"],
      ],
      ["tab"],
    ],
    ["dry-run", "none", false, [["preview", undefined]], ["tab"]],
    ["drive", "pay", false, [], ["tab"]],
  ]) {
    const s = modeDesktop(t, mode, { options: { reviewLevel: "never" } });
    s.accept = (p) => p.step.action === "preview" || allow;
    await s.send("Describe the test window");
    await s.client.observe(s.frame, false);
    const batch = s.client.bind(s.frame)([
      { action: "press", text: "tab", effect },
    ]);
    if (sends.length) await batch;
    else await assert.rejects(batch, /cancel/i);
    assert.deepEqual(
      s.reviews.map((p) => [p.step.action, p.kind]),
      reviews,
    );
    assert.deepEqual(s.calls, sends);
  }
});

test("a contradictory sensitive move rejects the whole Dry run batch before preview or input", async (t) => {
  const s = modeDesktop(t, "dry-run", { options: { reviewLevel: "never" } });
  s.accept = true;
  await s.send("Describe the test window");
  await s.client.observe(s.frame, false);
  await assert.rejects(
    s.client.bind(s.frame)([
      { action: "label", text: "First", x: 200, y: 100, effect: "none" },
      { action: "move", x: 500, y: 500, effect: "pay" },
    ]),
    /Unsupported action/,
  );
  assert.deepEqual([s.reviews, s.calls, s.marks], [[], [], []]);
});

test("the executor cannot transfer a dry-run grant to a different keyboard target after a wait", async (t) => {
  let reads = 0;
  const s = modeDesktop(t, "dry-run", {
    driver: { keyboardTarget: () => (++reads <= 2 ? "editor" : "replacement") },
  });
  s.accept = true;
  await s.send("Describe the page");
  await assert.rejects(
    s.client.act([{ action: "wait" }, { action: "press", text: "tab" }]),
    /target changed/,
  );
  assert.deepEqual(s.calls, []);
});

test("Guide refuses workflow writes and mixed replay; Dry run checks each write and the compiled replay", async (t) => {
  const s = modeDesktop(t, "guide");
  const file = path.join(s.directory, "workflows.json");
  const save = 'save workflow example ["label Notice","press tab"]';
  await s.send(save);
  assert.equal(fs.existsSync(file), false);
  await s.send("learn workflow example");
  assert.ok(!s.submit.lesson());
  fs.writeFileSync(
    file,
    JSON.stringify({ example: ["label Notice", "press tab"] }),
  );
  await s.send("run workflow example");
  await s.send("delete workflow example");
  assert.deepEqual(s.marks, []);
  assert.deepEqual(s.calls, []);
  assert.ok(JSON.parse(fs.readFileSync(file)).example);
  await s.send("list workflows");
  assert.match(JSON.stringify(s.submit.last()), /example/);
  s.accept = true;
  await s.submit.setMode("dry-run");
  s.reviews.length = 0;
  s.accept = false;
  await s.send("run workflow example");
  await s.send("delete workflow example");
  assert.deepEqual(s.marks, []);
  assert.ok(JSON.parse(fs.readFileSync(file)).example);
  s.accept = true;
  await s.send("delete workflow example");
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), {});
  await s.send(save);
  assert.ok(JSON.parse(fs.readFileSync(file)).example);
  assert.deepEqual(
    s.reviews.map((p) => p.step.action),
    ["preview", "preview", "preview", "delete workflow", "preview"],
  );
});

test("the bar can run wait gone in Guide and Dry run; a changed condition at final keyboard dispatch sends no key", async (t) => {
  const control = {
    id: "loading",
    role: "button",
    name: "Cancel loading",
    x: 30,
    y: 40,
    width: 90,
    height: 30,
  };
  let reads = 0,
    keyLooks = 0,
    appearedAgain = false;
  let changeAtSend = true;
  const s = modeDesktop(t, "drive", {
    driver: {
      keyboardTarget: () => {
        if (changeAtSend && ++keyLooks > 1) appearedAgain = true;
        return "editor";
      },
      strokes: () => 0,
    },
    options: {
      access: {
        close() {},
        focus: async () => ({
          window: "editor",
          field: { id: "field", x: 30, y: 40, width: 80, height: 30 },
        }),
        async run(method, target) {
          if (method === "matches") return target.control.id === "loading";
          assert.equal(method, "snapshot");
          if (!target.strict) return { window: "editor", controls: [] };
          const controls = ++reads === 1 || appearedAgain ? [control] : [];
          return {
            window: "editor",
            frame: { x: 0, y: 0, width: 1000, height: 800 },
            complete: true,
            truncated: false,
            controls,
          };
        },
      },
    },
  });
  await s.send('save workflow read ["wait gone Cancel loading"]');
  await s.send('save workflow next ["wait gone Cancel loading","press tab"]');
  await s.send("run workflow next");
  assert(appearedAgain);
  assert.deepEqual(s.calls, []);
  assert.match(JSON.stringify(s.submit.last()), /target changed/);
  changeAtSend = false;
  await s.submit.setMode("guide");
  reads = 0;
  appearedAgain = false;
  await s.send("run workflow next");
  assert.match(JSON.stringify(s.submit.last()), /Switch to Drive/);
  assert.equal(reads, 0);
  await s.send("run workflow read");
  assert.match(JSON.stringify(s.submit.last()), /Workflow complete/);
  s.accept = true;
  await s.submit.setMode("dry-run");
  reads = 0;
  s.accept = false;
  await s.send("run workflow read");
  assert.equal(s.reviews.at(-1).step.action, "preview");
  assert.equal(reads, 0);
  s.accept = true;
  await s.send("run workflow read");
  assert.match(JSON.stringify(s.submit.last()), /Workflow complete/);
  assert.deepEqual(s.calls, []);
});

function watchedInput(
  t,
  {
    key = "press tab",
    x11 = false,
    unknown = false,
    driver = {},
    options = {},
    mode = "drive",
    onRead,
    onReview,
  } = {},
) {
  const state = {
    reads: 0,
    clicks: 0,
    strokes: 0,
    window: "editor",
    field: "search",
    lastUse: -60000,
  };
  const frame = { x: 0, y: 0, width: 1000, height: 800 };
  const control = {
    id: "pending",
    name: "Loading",
    role: "button",
    x: 20,
    y: 40,
    width: 90,
    height: 30,
  };
  const s = modeDesktop(t, mode, {
    driver: {
      x11,
      clicks: () => (x11 || unknown ? undefined : state.clicks),
      strokes: () => (x11 || unknown ? undefined : state.strokes),
      keyboardTarget: () => state.window,
      ...driver,
    },
    options: {
      x11Idle: async () =>
        Math.max(0, Math.floor(performance.now() - state.lastUse)),
      access: {
        close() {},
        focus: async () => ({
          window: state.window,
          frame,
          field: { id: state.field, x: 10, y: 10, width: 120, height: 30 },
        }),
        async run(method, target) {
          if (method === "matches") return target.control.id === control.id;
          assert.equal(method, "snapshot");
          if (!target.strict) return { window: "editor", controls: [] };
          const sample = {
            window: "editor",
            frame,
            controls: ++state.reads === 1 ? [control] : [],
            complete: true,
            truncated: false,
          };
          await onRead?.(state);
          return sample;
        },
      },
      async approve(proposal, tr, options) {
        await onReview?.(state, proposal, options);
        options.onEnd("allow");
        return true;
      },
      ...options,
    },
  });
  fs.writeFileSync(
    path.join(s.directory, "workflows.json"),
    JSON.stringify({ sample: ["wait gone Loading", key] }),
  );
  return {
    ...s,
    state,
    run: () =>
      s.send(
        "run workflow sample" + (key.startsWith("type ") ? " with X" : ""),
      ),
  };
}

test("wait gone catches a completed keystroke or click between polls, and refuses unknown input history", async (t) => {
  for (const event of ["clicks", "strokes", "x11", "unknown"]) {
    const s = watchedInput(t, {
      x11: event === "x11",
      unknown: event === "unknown",
      onRead(state) {
        if (state.reads === 1) {
          if (event === "x11") state.lastUse = performance.now();
          else if (event !== "unknown") state[event]++;
        }
      },
    });
    await s.run();
    assert.deepEqual(s.calls, [], event);
    assert.match(s.submit.last().text, /took over/);
  }
});

test("a different window, field or stroke during the final disappearance scan blocks the very first key and text", async (t) => {
  for (const key of ["press tab", "type {{text}}"])
    for (const changed of ["window", "field", "strokes"]) {
      const s = watchedInput(t, {
        key,
        onRead(state) {
          if (state.reads === 5) {
            if (changed === "strokes") state.strokes++;
            else state[changed] = "replacement";
          }
        },
      });
      await s.run();
      assert.equal(s.state.reads, 5, "reached final read for " + key);
      assert.deepEqual(s.calls, [], changed + " while reading for " + key);
      assert.doesNotMatch(JSON.stringify(s.submit.last()), /Workflow complete/);
    }
});

test("wait gone starts after Dry run Run, credits only the separate Allow event, never another press during review", async (t) => {
  for (const extra of [false, true]) {
    const decisions = [];
    const s = watchedInput(t, {
      mode: "dry-run",
      key: "type {{text}}",
      onReview(state, proposal, opts) {
        decisions.push(proposal.step.action);
        state.clicks++;
        opts.onClick(true);
        if (proposal.step.action === "type" && extra) state.strokes++;
      },
    });
    await s.run();
    assert.deepEqual(decisions, ["preview", "type"]);
    assert.deepEqual(s.calls, extra ? [] : ["X"]);
    if (extra) assert.match(s.submit.last().text, /took over/);
  }
});

test("a late X11 keymap preparation repeats the bound check before the first character", async (t) => {
  const sent = [];
  const s = watchedInput(t, {
    x11: true,
    key: "type {{text}}",
    driver: {
      async type(char, signal, target, beforeWrite) {
        // Mirrors linux.js: an X11 keymap change can wait, then calls back before writing.
        s.state.field = "replacement";
        await beforeWrite();
        signal.throwIfAborted();
        sent.push(char);
      },
    },
  });
  await s.run();
  assert.equal(s.state.field, "replacement");
  assert.deepEqual(sent, []);
});

test("X11 uses idle history across wait gone and refuses a physical review it cannot distinguish from takeover", async (t) => {
  for (const reviewed of [false, true]) {
    const s = watchedInput(t, {
      x11: true,
      key: reviewed ? "type {{text}}" : "press tab",
      onReview(state, proposal, opts) {
        assert.equal(proposal.step.action, "type");
        state.lastUse = performance.now();
        opts.onClick(true);
      },
    });
    await s.run();
    assert.deepEqual(s.calls, reviewed ? [] : ["tab"]);
    if (reviewed) assert.match(s.submit.last().text, /took over/);
  }
});

test("a wait-conditioned X11 wheel is verified once and is not mistaken for the person's input", async (t) => {
  const width = 240,
    height = 170;
  const pixels = (offset) => {
    const bytes = Buffer.alloc(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const shade =
        Math.abs(
          Math.floor(
            Math.sin((((i / width) | 0) + offset) * 45 + (i % width) * 113) *
              100000,
          ),
        ) % 180;
      bytes.fill(shade, i * 4, i * 4 + 3);
    }
    return {
      isEmpty: () => false,
      getSize: () => ({ width, height }),
      toBitmap: () => bytes,
    };
  };
  const pictures = { before: pixels(0), scrolled: pixels(37) };
  for (const scenario of ["quiet", "no effect", "takeover", "stop"]) {
    let wheels = 0;
    const s = watchedInput(t, {
      key: "scroll down",
      x11: true,
      onRead(state) {
        if (state.reads === 5 && scenario === "takeover")
          state.lastUse = performance.now();
        if (state.reads === 5 && scenario === "stop") s.submit.stop();
      },
      driver: {
        scroll(dy) {
          assert.equal(dy, 600);
          wheels++;
          s.state.lastUse = performance.now();
        },
      },
      options: {
        media: () =>
          wheels && scenario !== "no effect" ? "scrolled" : "before",
        nativeImage: { createFromDataURL: (key) => pictures[key] },
      },
    });
    await s.run();
    assert.equal(
      wheels,
      ["quiet", "no effect"].includes(scenario) ? 1 : 0,
      scenario,
    );
    if (scenario === "quiet")
      assert.equal(s.submit.last().text, "Workflow complete");
    if (scenario === "no effect")
      assert.doesNotMatch(
        JSON.stringify(s.submit.last()),
        /Workflow complete|took over/,
      );
  }
});

test("direct browser commands check mode before opening, closing or committing and retain the page review", async (t) => {
  const effects = [];
  const browser = {
    cancel() {},
    isOpen: () => true,
    target: () => "page:1",
    open: async () => effects.push("open"),
    close: () => effects.push("close"),
    async perform(step, { signal, preview, approve }) {
      if (
        preview &&
        !(await preview({ origin: "https://example.invalid", signal }))
      )
        return;
      if (
        await approve({
          ...step,
          signal,
          origin: "https://example.invalid",
          role: "field",
        })
      )
        effects.push(step.action);
    },
  };
  const s = modeDesktop(t, "guide", { options: { browser } });
  for (const cmd of [
    "open browser https://example.invalid/",
    "browser type Search = demo",
    "close browser",
  ]) {
    await s.send(cmd);
    assert.match(JSON.stringify(s.submit.last()), /Switch to Drive/);
  }
  assert.deepEqual(effects, []);
  s.accept = true;
  await s.submit.setMode("dry-run");
  s.accept = false;
  await s.send("open browser https://example.invalid/");
  assert.deepEqual(effects, []);
  s.reviews.length = 0;
  s.accept = (p) => p.step.action === "preview";
  await s.send("browser type Search = demo");
  assert.deepEqual(
    s.reviews.map((p) => p.step.action),
    ["preview", "type"],
  );
  assert.deepEqual(effects, []);
  s.accept = true;
  await s.send("browser type Search = demo");
  assert.deepEqual(effects, ["type"]);
});

test("keyboard-only approval returns to the original window and field or sends no input", async (t) => {
  const s = modeDesktop(t, "dry-run", {
    driver: { approvalKeys: async () => false },
  });
  s.accept = true;
  await s.send("press tab");
  assert.deepEqual(s.calls, ["tab"]);
  for (const change of [
    () => (s.field = "replacement"),
    () => (s.window = "other"),
    s.submit.stop,
  ]) {
    s.accept = () => {
      change();
      return true;
    };
    await s.send("press tab");
    assert.deepEqual(s.calls, ["tab"]);
  }
  s.field = null;
  s.accept = true;
  const asked = s.reviews.length;
  await s.send("press tab");
  assert.equal(s.reviews.length, asked);
  assert.deepEqual(s.calls, ["tab"]);
});

test("GNOME can review a mode change and Remember without borrowing an unidentified desktop target", async (t) => {
  const s = modeDesktop(t, "guide", {
    driver: {
      gnome: true,
      ready: () => false,
      open: async () => {},
      release: async () => {},
    },
  });
  s.submit.bar.isFocused = () => true;
  s.submit.bar.hide = () => {};
  s.submit.bar.getBounds = () => ({ x: 0, y: 0, width: 240, height: 42 });
  s.accept = true;
  assert.equal((await s.submit.setMode("drive")).controlMode, "drive");
  await s.send("remember Use metric units");
  assert.deepEqual(
    s.reviews.map((p) => p.step.action),
    ["change mode", "remember"],
  );
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(s.directory, "preferences.json")))
      .preferences,
    "Use metric units",
  );
  assert.deepEqual(s.calls, []);
  await s.submit.setMode("dry-run");
  const count = s.reviews.length;
  s.submit.bar.isFocused = () => false;
  await s.send("press tab");
  assert.equal(s.reviews.length, count);
  assert.match(
    JSON.stringify(s.submit.last()),
    /verify where input would return/,
  );
  assert.deepEqual(s.calls, []);
});

test("the limited Wayland bar honors its mode without exposing model or settings access", async (t) => {
  const sent = [];
  const previous = { output: "DP-1", pid: 10, id: 4 };
  const wayland = {
    target: async () => previous,
    send: async (step, _old, _signal, hide) => {
      hide();
      sent.push(step.action);
    },
  };
  for (const mode of ["guide", "dry-run"]) {
    const s = modeDesktop(t, mode, {
      driver: { wayland },
      options: { env: { PARACHUTE_WAYLAND_LOCAL: "1" }, previous },
    });
    let focused = true;
    s.submit.bar.isFocused = () => focused;
    s.submit.bar.hide = () => {
      focused = false;
    };
    assert.equal(s.submit.bar.settings().controlMode, mode);
    assert.equal(s.submit.bar.settings().wayland, true);
    await s.send("screenshot");
    assert.deepEqual(sent, []);
    if (mode === "dry-run") {
      assert.equal(s.reviews.length, 0);
      s.accept = true;
      focused = true;
      await s.send("screenshot");
      assert.deepEqual(sent, []);
    }
  }
});

test("a late typed command failure cannot stop its replacement", async (t) => {
  const attempts = [];
  const errors = [];
  let restartOnAsk = false;
  class Client {
    constructor(_, callbacks) {
      this.interrupt = callbacks.cancel;
    }
    ask() {
      if (restartOnAsk) this.interrupt();
      const attempt = Promise.withResolvers();
      attempts.push(attempt);
      return attempt.promise;
    }
    fail(message) {
      errors.push(message);
    }
  }
  const command = loadCommand(t, Client);
  const first = command({}, "Describe this picture");
  await tick();
  const second = command({}, "Describe the other picture");
  await tick();
  assert.equal(attempts.length, 2);
  attempts[0].reject(Error("stale"));
  await first;
  assert.deepEqual(errors, []);
  attempts[1].reject(Error("current"));
  await second;
  assert.deepEqual(errors, ["current"]);

  // OpenAI Realtime interrupts synchronously at the start of ask().
  restartOnAsk = true;
  const third = command({}, "Describe the last picture");
  await tick();
  attempts[2].reject(Error("current after restart"));
  await third;
  assert.deepEqual(errors, ["current", "current after restart"]);
});

// On Plasma the choice of a screen takes the keyboard. That looked like the
// person taking over, and Carry on only opened the same choice again.
for (const unsupported of [true, false])
  test(
    unsupported
      ? "a desktop that isn’t supported says so instead of pausing in a loop"
      : "a supported desktop can still carry on after a pause",
    async (t) => {
      const errors = [
        "Paused · You took control",
        "Paused · The target changed. Ask again.",
      ];
      class Client {
        async ask() {
          throw Error(errors[0]);
        }
        fail(message) {
          this.failed(message);
        }
        constructor(_, { error }) {
          this.failed = error;
        }
        close() {}
      }
      const driver = { unsupported };
      const command = loadCommand(t, Client, driver, () => ({ x: 0, y: 0 }));
      t.after(() => command.stop());
      for (; errors.length; errors.shift()) {
        await command({}, "Describe this picture");
        const { kind, notice } = command.last();
        if (unsupported) {
          assert.equal(kind, "notice");
          assert.match(notice.text, /^Use GNOME, Hyprland or an X11 session/);
          assert.equal(notice.left, undefined);
          assert.equal(notice.right.act, "dismiss");
        } else if (kind !== "paused") assert.equal(notice.right.act, "carry");
      }
    },
  );

test("a screen that doesn’t answer isn’t blamed on the AI or the internet", async (t) => {
  const { trouble } = require("../app/trouble");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let asked = 0;
  const errors = [];
  class Client {
    constructor(_, { frame }) {
      this.frame = frame;
    }
    ask() {
      return this.frame();
    }
    fail(message) {
      errors.push(message);
    }
    close() {}
  }
  const command = loadCommand(t, Client, {}, () => ({ x: 0, y: 0 }), {
    media: () => (asked++, "no answer"),
  });
  const request = command({}, "Describe this picture");
  while (!asked) {
    await tick();
    t.mock.timers.tick(100);
  }
  t.mock.timers.tick(25000);
  await request;
  const tr = (words) => words;
  for (const connection of ["chatgpt", "google", "ollama", "custom"]) {
    const page = trouble(errors[0], { connection, platform: "darwin", tr });
    assert.equal(page.id, "other", connection);
    assert.equal(page.text, "Parachute couldn’t see the screen.");
    assert.equal(page.right.act, "retry");
  }
  command.stop();
});
test("AIs that button names don’t help never get them, whatever was saved", async (t) => {
  for (const [provider, shared] of [
    ["chatgpt", true],
    ["routerlive", true],
    ["gemini", false],
    ["minicpm", false],
  ])
    for (const shareControls of [true, false]) {
      let client;
      class Client {
        constructor(_, callbacks) {
          client = callbacks;
        }
        async ask() {}
        close() {}
      }
      const command = loadCommand(t, Client, {}, () => ({ x: 0, y: 0 }), {
        config: { provider, shareControls },
      });
      await command({}, "Describe this picture");
      const on = shared && shareControls;
      assert.equal(client.controlRefs, on, provider);
      // Parachute still reads them on this computer for its own checks.
      assert.equal(await client.observe({}), on ? "names" : "", provider);
      assert.equal(await client.observe({}, false), "", provider);
      // Settings only offers a switch that does something.
      const { controlNames, shareControls: shown } = command.bar.settings();
      assert.deepEqual([controlNames, shown], [shared, on], provider);
      command.stop();
    }
});

test("a focused bar parks nested tasks; completion, stale buttons and discard never dispatch one", async (t) => {
  const asked = [],
    clients = [],
    heard = [];
  class Client {
    constructor(_, callbacks) {
      clients.push(callbacks);
      this.interrupt = callbacks.cancel;
    }
    async ask(text) {
      asked.push(text);
    }
    close() {}
  }
  const submit = loadCommand(t, Client, {}, undefined, {
    platform: "linux",
    config: { provider: "chatgpt" },
    ui: (name) => {
      if (["listen", "partial", "prefs"].includes(name)) heard.push(name);
    },
  });
  let focused = true;
  submit.bar.isFocused = () => focused;
  submit.bar.hide = () => {
    focused = false;
  };
  submit.bar.showInactive = () => {};
  t.after(submit.stop);
  const send = (text) => {
    focused = true;
    return submit({}, text);
  };
  const a = "Describe this page",
    b = "Explain this chart",
    c = "Compare these totals";
  await send(a);
  clients[0].error("Paused · You took control");
  const oldOffer = submit.last().offerId;
  await send("pause task");
  assert.deepEqual(asked, [a], "parking is local, not a replacement AI prompt");
  await send(b);
  await send("pause task");
  await send(c);
  clients.at(-1).done("Fixture result");
  assert.deepEqual(asked, [a, b, c], "nothing resumes when C ends");
  await send("pause task"); // A finished C is not eligible.
  await send("list paused tasks");
  assert.ok(submit.last().text.includes(b));
  assert.ok(submit.last().text.indexOf(a) > submit.last().text.indexOf(b));
  assert.ok(!submit.last().text.includes(c));
  await send("resume task");
  assert.match(asked.at(-1), /look at the screen first: Explain this chart$/);
  assert.equal(clients.length, 4, "fresh provider session for B");
  assert.equal(
    await clients[0].frame(),
    "",
    "closed A cannot capture B's screen",
  );
  await assert.rejects(
    clients[0].act([{ action: "press", text: "tab" }]),
    /Cancelled/,
  );
  clients[0].done("old finish");
  clients[0].error("old error");
  clients[0].partial("retired sample");
  clients[0].selected("retired model", []);
  assert.equal(submit.bar.busy(), true, "A cannot complete or stop B");
  clients.at(-1).error("Paused · You took control");
  assert.ok(Number.isSafeInteger(oldOffer));
  assert.notEqual(submit.last().offerId, oldOffer);
  await submit.action("carry", {}, oldOffer);
  await submit.action("retry", {}, oldOffer);
  await submit.action("carry", { senderFrame: {} });
  assert.equal(asked.length, 4, "an offer from A cannot start B");
  await send("discard paused task");
  await send("resume task");
  assert.equal(asked.length, 4, "discard does not run A");
  assert.deepEqual(heard, []);
});

test("task commands reject malformed, stale, voice, hidden, review and wrong-frame input without starting the AI", async (t) => {
  const prompts = [];
  let callbacks,
    focused = true,
    visible = true,
    reviewing = false;
  class Client {
    constructor(_, hooks) {
      callbacks = hooks;
      this.interrupt = hooks.cancel;
    }
    async ask(text) {
      prompts.push(text);
    }
    close() {}
  }
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "task-agenda-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const config = { provider: "chatgpt", localVoice: true };
  const submit = loadCommand(t, Client, {}, undefined, {
    platform: "linux",
    directory,
    config,
    approve: assert.fail,
    reviewing: () => reviewing,
  });
  t.after(submit.stop);
  submit.bar.isFocused = () => focused;
  submit.bar.isVisible = () => visible;
  submit.bar.hide = () => {
    focused = false;
  };
  submit.bar.showInactive = () => {};
  const send = (text) => {
    focused = true;
    return submit({}, text);
  };
  const list = async () => {
    await send("list paused tasks");
    return submit.last().text;
  };
  const a = "Read this table";
  for (const malformed of [
    "resume task 3",
    "pause task\nother",
    "discard paused",
    "list paused task",
    "please resume task",
  ])
    await send(malformed);
  assert.deepEqual(prompts, []);
  await send(a);
  await submit({}, "pause task"); // No native focus.
  visible = false;
  await send("pause task");
  visible = true;
  await submit({ senderFrame: {} }, "pause task");
  await submit({ sender: {} }, "pause task");
  await submit({}, "pause task", 99); // A stale workflow editor.
  assert.equal(await list(), "No paused tasks.");
  await send("pause task");
  assert.match(await list(), /Read this table/);
  config.oneWindow = true; // Even a stale stack cannot grant a new window.
  await send("resume task");
  assert.deepEqual(prompts, [a]);
  assert.match(await list(), /Read this table/);
  config.oneWindow = false;
  assert.deepEqual(
    fs.readdirSync(directory),
    [],
    "no agenda, history or prompt file",
  );
  await send("Explain this chart");
  await send("resume task");
  assert.equal(prompts.length, 2, "a busy request cannot be replaced by a pop");
  reviewing = true;
  await send("resume task");
  reviewing = false;
  assert.equal(await list(), "No paused tasks.");
  for (const text of [
    "remembered sample",
    "Allow",
    "Describe this page: example",
    "Read the sample token",
  ]) {
    await send(text);
    await send("pause task");
    assert.equal(await list(), "No paused tasks.");
  }
  await send(a);
  assert.match(callbacks.workflow("pause task"), /bar/);
  await send("pause task");
  assert.equal(await list(), "No paused tasks.");
  await send(a);
  await send("pause task");
  submit.stop();
  assert.equal(await list(), "No paused tasks.");
  await send(a);
  await send("pause task");
  await submit.option("oneWindow", true);
  assert.equal(await list(), "No paused tasks.");
  await submit.option("oneWindow", false);
  await send(a);
  await send("pause task");
  await submit.setMode("guide");
  assert.equal(await list(), "No paused tasks.");
  await send(a);
  await send("pause task");
  const settings = await submit.connect({
    connection: "here",
    model: "qwen3-vl-2b",
  });
  assert.equal(settings.provider, "here");
  assert.equal(await list(), "No paused tasks.");
  assert.ok(
    !fs
      .readFileSync(path.join(directory, "preferences.json"), "utf8")
      .includes(a),
  );
  await submit.connect({ connection: "chatgpt", model: "fixture" });
  await send(a);
  await send("pause task");
  submit.quit(); // Actual will-quit callback, no native app.
  assert.equal(await list(), "No paused tasks.");
});

test("resuming a typed goal uses a fresh view, invalidates the old target and still enforces Guide and Dry run", async (t) => {
  for (const mode of ["guide", "dry-run"]) {
    const s = modeDesktop(t, mode);
    let focused = true;
    s.submit.bar.isFocused = () => focused;
    s.submit.bar.hide = () => {
      focused = false;
    };
    s.submit.bar.showInactive = () => {};
    const send = (text) => {
      focused = true;
      return s.send(text);
    };
    await send("Sort these rows");
    const old = s.client;
    const before = await old.frame();
    await old.observe(before, false);
    const stale = old.bind(before);
    await send("pause task");
    s.frame = "new fixture picture";
    await send("resume task");
    assert.notEqual(s.client, old);
    assert.equal(await old.frame(), "");
    assert.throws(() => old.bind(s.frame));
    const after = await s.client.frame();
    assert.equal(after, s.frame);
    assert.notEqual(before, after);
    await s.client.observe(after, false);
    const steps = [{ action: "press", text: "enter", effect: "send" }];
    await assert.rejects(stale(steps));
    s.accept = (proposal) => proposal.step.action === "preview";
    await assert.rejects(
      s.client.bind(after)(steps),
      mode === "guide" ? /Switch to Drive/ : /cancel/i,
    );
    assert.deepEqual(
      s.reviews.map((p) => p.step.action),
      mode === "guide" ? [] : ["preview", "press"],
    );
    assert.deepEqual(s.calls, []);
  }
});

test("a request that takes long pauses and carries on where it was", async (t) => {
  const asked = [];
  class Client {
    constructor(_, callbacks) {
      Object.assign(this, callbacks);
    }
    async ask(text) {
      asked.push(text);
      this.error(longPause);
    }
    close() {}
    interrupt() {}
  }
  const command = loadCommand(t, Client, {}, () => ({ x: 0, y: 0 }));
  await command({}, "Fill in the list");
  const { kind, notice } = command.last();
  assert.equal(kind, "notice");
  assert.equal(notice.title, "Paused");
  assert.equal(
    notice.text,
    "This is taking a while. Check the screen, then carry on if it’s going well.",
  );
  assert.deepEqual(
    [notice.left, notice.right],
    [
      { label: "Stop", act: "dismiss" },
      { label: "Carry on", act: "carry" },
    ],
  );
  // It mustn't start over. Half of the list is already there.
  await command.next("carry");
  assert.match(asked[1], /^Carry on with this request.*Fill in the list$/);
  command.stop();
});

test("explicit Stop after a typed takeover retires both Carry and Retry; a new typed request still works", async (t) => {
  const asked = [],
    heard = [];
  class Client {
    constructor(_, callbacks) {
      Object.assign(this, callbacks);
    }
    async ask(text) {
      asked.push(text);
      this.error("Paused · You took control");
    }
    close() {}
  }
  const command = loadCommand(t, Client, {}, () => ({ x: 0, y: 0 }), {
    ui: (name) => {
      if (name === "listen") heard.push(name);
    },
  });
  t.after(command.stop);
  await command({}, "Describe the fixture");
  assert.equal(command.last().kind, "paused");
  command.stop();
  await command.action("carry");
  await command.action("retry");
  assert.deepEqual(asked, ["Describe the fixture"]);
  assert.deepEqual(heard, [], "discarded retry cannot wake the microphone");
  await command({}, "Read the next fixture");
  assert.deepEqual(asked, ["Describe the fixture", "Read the next fixture"]);
});

test("a pause never looks like a finished request", async (t) => {
  for (const message of [
    "Paused. Ask to continue.",
    "Paused a repeated action. Ask to continue.",
  ]) {
    class Client {
      constructor(_, callbacks) {
        this.done = callbacks.done;
      }
      async ask() {
        command.bar.stepped();
        this.done(message);
      }
      close() {}
    }
    const command = loadCommand(t, Client, {}, () => ({ x: 0, y: 0 }), {
      config: { provider: "gemini" },
    });
    await command({}, "Fill in the list");
    const { kind, text } = command.last();
    command.stop();
    assert.deepEqual([kind, text], ["reply", message]);
  }
});

test("only a held Enter waits and takeover prevents dispatch", async (t) => {
  const attempts = [];
  class Client {
    constructor(_, callbacks) {
      this.interrupt = callbacks.cancel;
    }
    async ask(text) {
      attempts.push(text);
    }
  }
  let active = "first-window";
  let x = 0;
  let held = true;
  let change;
  const checks = [];
  const driver = {
    active: () => active,
    enterHeld: () => held,
    async waitForEnterRelease({ interrupted }) {
      checks.push(interrupted());
      change();
      const paused = interrupted();
      checks.push(paused);
      if (paused) throw Error("Paused · You took control");
    },
  };
  const command = loadCommand(t, Client, driver, () => ({ x, y: 0 }));
  change = () => (active = "replacement-window");
  await command({}, "Describe the first picture");
  assert.deepEqual(attempts, []);
  // Only Linux shares one pointer with the person, so only there a moving
  // mouse takes over.
  const shared = process.platform === "linux";
  change = () => (x += 80);
  await command({}, "Describe the second picture");
  assert.deepEqual(checks, [false, true, false, shared]);
  assert.equal(attempts.length, shared ? 0 : 1);
  attempts.length = 0;

  change = () => (held = false);
  await command({}, "Describe the third picture");
  // A button submit may have no foreground window as the bar blurs.
  active = null;
  await command({}, "Describe the fourth picture");
  assert.deepEqual(checks, [false, true, false, shared, false, false]);
  assert.deepEqual(attempts, [
    "Describe the third picture",
    "Describe the fourth picture",
  ]);
});

test("Stop during a Linux scroll result prevents further reads and input, a moving mouse doesn’t", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "workflows-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  for (const stopping of [true, false]) {
    const scrolls = [];
    let frames = 0;
    const command = loadCommand(
      t,
      null,
      { typing: () => false, scroll: (dy) => scrolls.push(dy) },
      () => ({ x: frames >= 2 ? 180 : 100, y: 100 }),
      {
        platform: "linux",
        access: { close() {}, run: async () => null },
        media: () => {
          if (++frames === 2 && stopping) command.stop();
          return "unchanged";
        },
      },
    );
    t.after(command.stop);
    require("electron").app.getPath = () => directory;
    await command({}, 'save workflow twice ["scroll down","scroll down"]');
    await command({}, "run workflow twice");
    // The page stays the same, so the second scroll waits for an answer.
    assert.deepEqual(scrolls, [600]);
    if (stopping) assert.equal(frames, 2);
    else {
      assert.ok(frames > 2);
      assert.equal(command.last().kind, "notice");
    }
  }
});

test("Hyprland setup checks one local image only on an explicit screen request", async (t) => {
  const captures = [];
  let empty = true;
  let stop;
  const command = loadCommand(
    t,
    null,
    {
      hypr: true,
      monitor: async () => {
        stop?.();
        return { name: "DP-1" };
      },
      screenshot: async (name) => {
        captures.push(name);
        return Buffer.from("synthetic");
      },
    },
    null,
    {
      platform: "linux",
      nativeImage: {
        createFromBuffer: (bytes) => {
          assert.equal(bytes.toString(), "synthetic");
          return { isEmpty: () => empty };
        },
      },
      media: assert.fail,
    },
  );
  await command.permission("input");
  assert.throws(
    () => command.permission("screen", { senderFrame: {} }),
    /Unknown window/,
  );
  assert.deepEqual(captures, []);
  await assert.rejects(command.permission("screen"), /screen/i);
  empty = false;
  const result = await command.permission("screen");
  assert.doesNotMatch(JSON.stringify(result), /synthetic|DP-1/);
  stop = command.stop;
  await assert.rejects(command.permission("screen"), /aborted|Cancelled/);
  assert.deepEqual(captures, ["DP-1", "DP-1"]);
});

test("X11 setup releases the test stream on successful and failed decoding", async (t) => {
  let requests = 0,
    released = 0;
  const command = loadCommand(t, null, { x11: true }, null, {
    platform: "linux",
    media: ({ kind }) => {
      assert.equal(kind, "frame");
      requests++;
      return "synthetic";
    },
    nativeImage: {
      createFromDataURL: (data) => {
        assert.equal(data, "synthetic");
        return { isEmpty: () => requests > 1 };
      },
    },
    release: () => released++,
  });
  await command.permission("screen");
  assert.equal(released, 1);
  await assert.rejects(command.permission("screen"), /screen/i);
  assert.equal(released, 2);
  assert.equal(requests, 2);
});

test("GNOME asks to share for workflow replay only", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "workflows-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "workflows.json");
  let requests = 0;
  const driver = {
    gnome: true,
    ready: () => true,
    async open() {
      requests++;
      throw Error("Sharing declined");
    },
  };
  const command = loadCommand(t, null, driver);
  const getPath = t.mock.fn(() => directory);
  require("electron").app.getPath = getPath;
  await command({}, 'save workflow demo ["scroll down"]');
  await command({}, "Please list workflows");
  await command({}, "delete workflow");
  assert.equal(requests, 0);
  assert.equal(getPath.mock.callCount(), 3);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), {
    demo: ["scroll down"],
  });

  await command({}, "Run workflow demo");
  assert.equal(requests, 1);
  assert.equal(getPath.mock.callCount(), 3);

  await command({}, "delete workflow demo");
  assert.equal(requests, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), {});
});

test("typed learning needs an explicit review and an edit bound to that review", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lesson-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "workflows.json");
  const asked = [],
    scrolls = [];
  let voice;
  class Client {
    constructor(_, callbacks) {
      voice = this.callbacks = callbacks;
      this.interrupt = callbacks.cancel;
    }
    async ask(text) {
      asked.push(text);
      this.callbacks.done("Private model answer");
    }
    close() {}
  }
  const driver = {
    active: () => "editor",
    typing: () => false,
    scroll: (dy) => scrolls.push(dy),
  };
  const submit = loadCommand(t, Client, driver, () => ({ x: 0, y: 0 }));
  t.after(submit.stop);
  require("electron").app.getPath = () => directory;
  await submit({ senderFrame: {} }, "learn workflow denied");
  assert.equal(submit.lesson(), undefined);
  await submit({}, "learn workflow");
  await submit({}, "review workflow");
  assert.equal(submit.lesson(), undefined);
  await submit({}, "learn workflow Read Page");
  assert.deepEqual(submit.lesson(), { count: 0 });
  assert.match(submit.last().text, /ChatGPT/);
  await submit({}, "review workflow");
  assert.deepEqual(submit.lesson(), { count: 0 });
  await submit({}, "scroll down");
  await submit({}, "a little more");
  assert.deepEqual(scrolls, [600, 200]);
  await submit({}, "Describe the example");
  assert.deepEqual(submit.lesson(), { count: 2 });
  await submit({}, "learn workflow another");
  await submit({}, 'save workflow skip ["new tab"]');
  await submit({}, "review workflow");
  const { draft, editor } = submit.lesson();
  assert.equal(
    draft,
    'save workflow read-page ["scroll down 600","scroll down 200"]',
  );
  assert.match(submit.last().text, /scroll down 200/);
  assert(!fs.existsSync(file));
  for (const input of [
    "arbitrary private text",
    "browser type Search = secret",
    "scroll down",
    "delete workflow existing",
    "run workflow existing",
    'save workflow bad ["type private"]',
  ]) {
    await submit({}, input, editor);
    await submit.retry();
    assert.equal(submit.lesson().editor, editor);
    assert.equal(submit.last().kind, "reply");
    assert(!fs.existsSync(file));
  }
  await submit({ senderFrame: null }, draft, editor);
  await submit({}, draft);
  assert(!fs.existsSync(file));
  await submit({}, "cancel workflow", editor);
  assert.equal(submit.lesson(), null);
  await submit({}, draft, editor);
  await submit({}, "private text", editor);
  assert(!fs.existsSync(file));
  await submit({}, "learn workflow read");
  await submit({}, "scroll down");
  await submit({}, "review workflow");
  const current = submit.lesson();
  await submit({}, current.draft, editor);
  assert(!fs.existsSync(file));
  await Promise.all([
    submit({}, current.draft.replace("read", "edited"), current.editor),
    submit({}, current.draft.replace("read", "duplicate"), current.editor),
  ]);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), {
    edited: ["scroll down 600"],
  });
  assert.equal(submit.lesson(), null);
  assert.equal(
    voice.workflow("Please review workflow"),
    "Type workflow learning commands in the bar.",
  );
  await submit.retry();
  assert.deepEqual(asked, ["Describe the example"]);
  assert.deepEqual(scrolls, [600, 200, 600]);
});

test("learning the find command keeps the original search out of review and storage", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lesson-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "workflows.json");
  const keys = [];
  const typed = [];
  const driver = {
    active: () => "editor",
    typing: () => false,
    press: (key) => keys.push(key),
    type: (fragment) => typed.push(fragment),
  };
  const submit = loadCommand(t, null, driver, () => ({ x: 0, y: 0 }), {
    access: { close() {}, run: async () => null },
    approve: async () => false,
  });
  t.after(submit.stop);
  require("electron").app.getPath = () => directory;
  await submit({}, "learn workflow find-text");
  await submit({}, "find on page");
  await submit({}, "type ferry tickets");
  assert.deepEqual(keys, ["primary+f"]);
  assert.equal(typed.flat().join(""), "ferry tickets");
  await submit({}, "review workflow");
  const { draft, editor } = submit.lesson();
  assert.equal(
    draft,
    'save workflow find-text ["find on page","type {{text}}"]',
  );
  assert.doesNotMatch(submit.last().text, /ferry tickets/);
  assert(!fs.existsSync(file));
  await submit({}, draft.replace("{{text}}", "{{query}}"), editor);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), {
    "find-text": ["find on page", "type {{query}}"],
  });
  await submit.retry();
  assert.equal(typed.flat().join(""), "ferry tickets");
});

test("stop, inactivity, a failed action and late input erase the entire lesson", async (t) => {
  const gate = Promise.withResolvers();
  const entered = Promise.withResolvers();
  let fail = false;
  const driver = {
    active: () => "editor",
    typing: () => false,
    async scroll(dy) {
      if (fail) throw Error("Paused · You took control");
      if (dy === 100) {
        entered.resolve();
        await gate.promise;
      }
    },
  };
  const submit = loadCommand(t, null, driver, () => ({ x: 0, y: 0 }));
  t.after(submit.stop);
  await submit({}, "learn workflow original");
  await submit({}, "scroll down");
  const pending = submit({}, "scroll down 100");
  await Promise.race([
    entered.promise,
    pending.then(() =>
      assert.fail("Scroll finished without reaching the driver"),
    ),
  ]);
  submit.stop();
  await submit({}, "learn workflow replacement");
  gate.resolve();
  await pending;
  assert.deepEqual(submit.lesson(), { count: 0 });
  await submit({}, "scroll up");
  assert.deepEqual(submit.lesson(), { count: 1 });
  fail = true;
  await submit({}, "scroll down");
  assert.equal(submit.lesson(), null);
  await submit({}, "review workflow");
  assert(!submit.lesson());
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await submit({}, "learn workflow idle");
  t.mock.timers.tick(300001);
  assert.equal(submit.lesson(), null);
});

test("only verified provider actions enter a draft, with no prompt, frame or answer", async (t) => {
  const scrolls = [];
  let frame = "Private screenshot";
  class Client {
    constructor(_, callbacks) {
      this.callbacks = callbacks;
      this.interrupt = callbacks.cancel;
    }
    async ask() {
      await this.callbacks.observe(frame, false);
      await this.callbacks.bind(frame)([{ action: "scroll", dy: 413 }]);
      this.callbacks.done("Private model answer");
    }
    fail(message) {
      assert.fail(message);
    }
    close() {}
  }
  const driver = {
    active: () => "editor",
    typing: () => false,
    scroll: (dy) => scrolls.push(dy),
  };
  const submit = loadCommand(t, Client, driver, () => ({ x: 0, y: 0 }), {
    access: { close() {}, run: async () => null },
    nativeImage: {
      createFromDataURL: (name) => ({
        isEmpty: () => false,
        getSize: () => ({ width: 128, height: 128 }),
        toBitmap: () => {
          const pixels = Buffer.alloc(128 * 128 * 4);
          for (let y = 0; y < 128; y++) {
            // A scroll moves the same rows upwards. An unchanged picture
            // cannot be verified, even if the provider claims success.
            const row = y + (name === "same" ? 17 : 0);
            pixels.fill(
              Math.abs(Math.floor(Math.sin(row * 45) * 100000)) % 230,
              y * 512,
              (y + 1) * 512,
            );
          }
          return pixels;
        },
      }),
    },
  });
  t.after(submit.stop);
  await submit({}, "learn workflow reports");
  await submit({}, "Private task");
  await submit({}, "review workflow");
  assert.equal(
    submit.lesson()?.draft,
    'save workflow reports ["scroll down 413"]',
  );
  assert.doesNotMatch(submit.last().text, /Private/);
  submit.stop();
  // The provider now claims success despite the desktop showing no change.
  frame = "same";
  await submit({}, "learn workflow reports");
  await submit({}, "scroll down");
  await submit({}, "Private task");
  assert.equal(submit.lesson(), null);
  assert.equal(submit.last().kind, "notice");
  assert.deepEqual(scrolls, [413, 600, 413]);
});

function instructionBar(t, config = {}, approve = () => true) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "remember-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const state = { prompts: [], reviews: [], audio: [], history: [], closes: 0 };
  let open = false;
  class Client {
    constructor(_, callbacks) {
      state.client = callbacks;
      this.interrupt = callbacks.cancel;
    }
    async ask(text) {
      state.prompts.push(text);
    }
    audio(bytes) {
      state.audio.push(bytes);
    }
    close() {
      state.closes++;
    }
  }
  const submit = loadCommand(t, Client, {}, undefined, {
    directory,
    platform: "darwin",
    config: { provider: "chatgpt", ...config },
    reviewLevel: config.reviewMode,
    offline: config.provider === null,
    history: {
      track(category, action, signal, run) {
        state.history.push(action);
        return run();
      },
    },
    reviewing: () => open,
    approve: async (proposal, tr, options) => {
      assert.equal(options.listen, undefined);
      assert.equal(proposal.hand, true);
      state.reviews.push(
        require("../app/controls/question").question(proposal, tr),
      );
      open = true;
      proposal.signal.addEventListener("abort", () => (open = false), {
        once: true,
      });
      try {
        return await approve(proposal, options);
      } finally {
        open = false;
      }
    },
  });
  submit.bar.isFocused = () => true;
  submit.bar.getBounds = () => ({ x: 0, y: 0, width: 240, height: 42 });
  t.after(submit.stop);
  return Object.assign(state, {
    submit,
    saved: () => submit.bar.settings().preferences,
    file: path.join(directory, "preferences.json"),
  });
}

test("remember previews the literal line before appending once to current Instructions, even with Never", async (t) => {
  const answer = Promise.withResolvers();
  const s = instructionBar(
    t,
    { preferences: "Keep this.\n", reviewMode: "never", sound: false },
    () => answer.promise,
  );
  const line = 'Keep  <sample> & {name} as "North"\u202E.';
  const work = s.submit({}, "Remember " + line);
  await tick();
  try {
    assert.equal(s.reviews.length, 1);
    assert.match(s.reviews[0].title, /Instructions/);
    assert.ok(
      s.reviews[0].details.includes(
        'Keep  <sample> & {name} as "North"[U+202E].',
      ),
    );
    assert.match(s.reviews[0].details, /ChatGPT/);
    assert.equal(s.saved(), "Keep this.\n");
    assert.equal(fs.existsSync(s.file), false);
    assert.deepEqual(s.prompts, []);
    await s.submit.retry();
    assert.equal(await s.submit.listen(), undefined);
  } finally {
    answer.resolve(true);
  }
  await work;
  await s.submit.retry();
  await s.submit({}, "Remember " + line);
  assert.deepEqual(JSON.parse(fs.readFileSync(s.file)), {
    provider: "chatgpt",
    preferences: "Keep this.\n" + line,
    reviewMode: "never",
    sound: false,
  });
  assert.deepEqual(s.prompts, []);
  assert.equal(s.reviews.length, 1);
  assert.deepEqual(s.history, []);
});

test("remember reserves invalid lines locally and counts the newline in the 3000-character limit", async (t) => {
  const s = instructionBar(t, { preferences: "x".repeat(2998) });
  for (const input of [
    "remember",
    "REMEMBER   ",
    "remember ab",
    "remember a\nb",
    "remember\nnew",
    "remember " + "s".repeat(3001),
  ])
    await s.submit({}, input);
  assert.equal(s.reviews.length, 0);
  assert.deepEqual(s.prompts, []);
  assert.equal(fs.existsSync(s.file), false);
  await s.submit({}, "remember Z");
  assert.equal(s.saved(), "x".repeat(2998) + "\nZ");
  await s.submit({}, "remember another");
  assert.equal(s.saved().length, 3000);
  assert.equal(s.reviews.length, 1);
});

test("Guide refuses typed and locally transcribed remember without a review, save or AI request", async (t) => {
  const s = instructionBar(t, { controlMode: "guide", localVoice: true });
  await s.submit({}, "remember Use short replies.");
  assert.match(s.submit.last().text, /Dry run|Drive/);
  assert.equal(s.client, undefined);
  s.submit.bar.isFocused = () => false;
  await s.submit({}, "Start a sample turn");
  s.submit.bar.listening();
  await s.client.workflow("remember Spoken sample");
  assert.match(s.submit.last().text, /Dry run|Drive/);
  assert.equal(s.saved(), "");
  assert.equal(fs.existsSync(s.file), false);
  assert.deepEqual(s.reviews, []);
  assert.deepEqual(s.prompts, ["Start a sample turn"]);
});

test("Dry run needs Run for the full literal and then separate remember consent, even with Never", async (t) => {
  const decisions = [];
  const focusChecks = [];
  const s = instructionBar(
    t,
    { controlMode: "dry-run", reviewMode: "never" },
    async (_, options) => {
      const checkFocus = await options.bindFocus();
      focusChecks.push(await checkFocus());
      return decisions.shift();
    },
  );
  const text = "x".repeat(2950) + "\u202E  <end>";
  const shown = "x".repeat(2950) + "[U+202E]  <end>";
  for (const answers of [[false], [true, false], [true, true]]) {
    s.reviews.length = 0;
    decisions.push(...answers);
    await s.submit({}, "remember " + text);
    assert.deepEqual(
      s.reviews.map((r) => r.yes),
      answers.length === 1 ? ["Run"] : ["Run", "Allow"],
    );
    for (const r of s.reviews) assert.ok(r.details.endsWith(shown));
    if (answers.length === 2)
      assert.match(s.reviews[1].details, /future requests/);
    assert.equal(s.saved(), answers.length === 2 && answers[1] ? text : "");
    assert.deepEqual(decisions, []);
    assert.deepEqual(
      focusChecks.splice(0),
      answers.map(() => true),
    );
  }
  assert.equal(s.client, undefined);
  assert.deepEqual(s.history, []);
});

test("Stop, a mode switch or a saved edit invalidates either Dry run remember decision", async (t) => {
  for (const stage of ["preview", "remember"]) {
    for (const interrupt of ["stop", "mode", "edit"]) {
      const gate = Promise.withResolvers();
      const s = instructionBar(t, { controlMode: "dry-run" }, (p) =>
        p.step.action === stage ? gate.promise : true,
      );
      const work = s.submit({}, "remember Pending line");
      await tick();
      try {
        assert.equal(
          s.reviews.at(-1)?.yes,
          stage === "preview" ? "Run" : "Allow",
        );
        if (interrupt === "stop") s.submit.stop();
        if (interrupt === "mode") await s.submit.setMode("guide");
        if (interrupt === "edit") await s.submit.editInstructions("Edited", "");
      } finally {
        gate.resolve(true);
        await work;
      }
      assert.equal(s.saved(), interrupt === "edit" ? "Edited" : "");
      assert.equal(s.reviews.length, stage === "preview" ? 1 : 2);
    }
  }
});

test("remember discloses future AI switches and how to remove the line before a local user decides", async (t) => {
  const s = instructionBar(t, { provider: "here" }, () => false);
  const line = "Use the  exact <sample>.";
  await s.submit({}, "remember " + line);
  const { details } = s.reviews[0];
  assert.match(details, /future requests.*whichever AI.*switch/i);
  assert.match(details, /edit or remove.*Settings → More → Instructions/i);
  assert.match(details, /clearing Activity doesn’t remove/i);
  assert.ok(details.endsWith("\n\n" + line));
  assert.equal(s.saved(), "");
  assert.equal(s.client, undefined);
  assert.deepEqual(s.prompts, []);
});

test("a new request, Stop, a Settings edit or a refusal cannot leave a usable remember approval", async (t) => {
  let gate;
  const s = instructionBar(t, { preferences: "Original" }, () => gate.promise);
  for (const interrupt of ["stop", "request", "edit", "refuse"]) {
    gate = Promise.withResolvers();
    const pending = s.submit({}, "remember Test " + interrupt);
    await tick();
    if (interrupt === "stop") s.submit.stop();
    if (interrupt === "request") await s.submit({}, "check my computer");
    if (interrupt === "edit")
      await s.submit.editInstructions("Edited", "Original");
    gate.resolve(interrupt !== "refuse");
    await pending;
    assert.equal(
      s.saved(),
      ["edit", "refuse"].includes(interrupt) ? "Edited" : "Original",
    );
  }
  assert.equal(s.reviews.length, 4);
  assert.deepEqual(s.prompts, []);
});

test("remember accepts only a focused bar submission or its current local speech session", async (t) => {
  for (const localVoice of [false, true]) {
    const s = instructionBar(t, { localVoice });
    await s.submit({ senderFrame: {} }, "remember Nested");
    await s.submit({ sender: {} }, "remember Other");
    s.submit.bar.isFocused = () => false;
    await s.submit({}, "remember Unfocused");
    await s.submit({}, "Start a sample turn");
    const client = s.client;
    s.submit.bar.listening();
    client.partial("remember Preview");
    client.done("remember Model output");
    assert.equal(s.reviews.length, 0);
    const handled = client.workflow("remember Use short replies.");
    assert.ok(
      handled,
      "The local hook must consume the request before provider fallback",
    );
    await handled;
    assert.equal(s.saved(), localVoice ? "Use short replies." : "");
    s.submit.stop();
    await client.workflow("remember From an old session");
    assert.equal(s.reviews.length, Number(localVoice));
    s.submit.bar.isFocused = () => true;
    await s.submit({}, "remember Typed");
    assert.equal(s.saved(), localVoice ? "Use short replies.\nTyped" : "Typed");
    assert.deepEqual(s.prompts, ["Start a sample turn"]);
  }
});

test("typed remember closes live sharing before review and does not start another provider turn", async (t) => {
  const s = instructionBar(t, { provider: "gemini" }, () => {
    assert.equal(s.closes, 1);
    return true;
  });
  s.submit.bar.isFocused = () => false;
  await s.submit({}, "Start a sample turn");
  s.submit.bar.listening();
  s.submit.bar.isFocused = () => true;
  await s.submit({}, "remember Live sample");
  assert.equal(s.saved(), "Live sample");
  assert.deepEqual(s.prompts, ["Start a sample turn"]);
});

test("a stale Instructions editor cannot replace a newly approved line", async (t) => {
  const s = instructionBar(t, { preferences: "Original" });
  await s.submit({}, "remember Approved");
  await assert.rejects(
    async () => s.submit.editInstructions("Older draft", "Original"),
    /Instructions changed/,
  );
  assert.equal(s.saved(), "Original\nApproved");
});

test("Windows voice recovery accepts a deliberate Try again, but only live bar audio reaches transcription", async (t) => {
  const { WhisperGateway } = require("../app/vercel");
  const { endpoint } = require("../app/local-services");
  let health = 0,
    listens = 0,
    transcriptions = 0,
    signal;
  const statuses = [];
  const pending = Promise.withResolvers();
  class Client extends WhisperGateway {
    constructor(key, callbacks) {
      super(key, callbacks, async (url, options) => {
        if (url === endpoint("whisper") + "/health")
          return Response.json({ status: ++health === 1 ? "loading" : "ok" });
        assert.equal(url, endpoint("whisper") + "/inference");
        assert.equal(options.method, "POST");
        transcriptions++;
        signal = options.signal;
        return pending.promise;
      });
    }
  }
  const command = loadCommand(
    t,
    Client,
    { typing: () => false },
    () => ({ x: 1, y: 1 }),
    {
      platform: "win32",
      config: { provider: "chatgpt", localVoice: true },
      ui: (name, data) => {
        if (name === "listen") listens++;
        if (name === "status") statuses.push(data);
      },
    },
  );
  t.after(() => {
    command.stop();
    pending.resolve(Response.json({ text: "" }));
  });
  assert.equal(await command.listen(), undefined);
  const again = command.last().notice.right;
  const retryId = command.last().offerId;
  assert.deepEqual(again, { label: "Try again", act: "listen" });
  assert.ok(Number.isSafeInteger(retryId));
  await command.action("carry");
  await command.action("retry");
  assert.equal(listens, 0);
  let focused = true;
  command.bar.isFocused = () => focused;
  command.bar.blur = () => {
    focused = false;
  };
  await command.action(again.act);
  assert.equal(listens, 1);
  assert.equal((await command.listen(retryId)).rate, 16000);
  statuses.length = 0;
  const speak = (event) => {
    for (let i = 0; i < 64; i++)
      command.audio(new Uint8Array(640).fill(i < 4 ? 8 : 0), event);
  };
  speak({ sender: undefined, senderFrame: undefined }); // Old smoke: ipcMain.emit("audio", {}, ...)
  assert.equal(transcriptions, 0);
  assert.deepEqual(statuses, []);
  speak(); // The same utterance from the bar's main frame.
  assert.equal(transcriptions, 1);
  assert.ok(statuses.includes("Working"));
  assert.equal(signal.aborted, false);
  command.stop();
  assert.equal(signal.aborted, true);
  speak();
  assert.equal(transcriptions, 1);
  assert.equal(health, 2);
});

test("a voice retry needs the current visible focused bar through handoff; Stop, review, and provider switch retire it", async (t) => {
  const { WhisperUnavailable } = require("../app/local-services");
  const dispatches = [];
  let attempts = 0,
    ready = false,
    panel = false,
    reviews = 0,
    visible = true,
    focused = true;
  class Client {
    async voiceReady() {
      attempts++;
      if (!ready) throw new WhisperUnavailable();
    }
    close() {}
  }
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "voice-offer-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const s = loadCommand(t, Client, {}, undefined, {
    platform: "linux",
    directory,
    config: { provider: "chatgpt", localVoice: true },
    approve: assert.fail,
    reviewing: () => panel,
    reviewCount: () => reviews,
    ui: (name, data) => {
      if (name === "listen") dispatches.push(data);
    },
  });
  t.after(s.stop);
  s.bar.isVisible = () => visible;
  s.bar.isFocused = () => focused;
  s.bar.hide = () => {
    focused = false;
  };
  s.bar.showInactive = () => {};
  const offer = async () => {
    ready = false;
    focused = true;
    assert.equal(await s.listen(), undefined);
    const id = s.last().offerId;
    assert.ok(Number.isSafeInteger(id));
    return id;
  };
  let id = await offer();
  for (const event of [{ sender: {} }, { senderFrame: {} }])
    await s.action("listen", event, id);
  await s.action("listen", {}, id + 1);
  visible = false;
  await s.action("listen", {}, id);
  visible = true;
  focused = false;
  await s.action("listen", {}, id);
  assert.deepEqual(dispatches, []);
  id = await offer();
  await s.action("listen", {}, id);
  await s.action("listen", {}, id);
  assert.deepEqual(dispatches, [{ retry: id }]);
  s.stop();
  ready = true;
  assert.equal(
    await s.listen(id),
    undefined,
    "Stop between the notice and mic IPC",
  );
  await s.action("listen", {}, id);
  id = await offer();
  panel = true;
  await s.action("listen", {}, id);
  panel = false;
  await s.action("listen", {}, id);
  assert.equal(
    dispatches.length,
    1,
    "closing a review cannot revive its stale notice",
  );
  id = await offer();
  await s.action("listen", {}, id);
  reviews++; // A different review opened and closed before voice IPC arrived.
  assert.equal(await s.listen(id), undefined);
  id = await offer();
  await s.action("listen", {}, id);
  visible = false;
  assert.equal(await s.listen(id), undefined);
  visible = true;
  assert.equal(
    await s.listen(id),
    undefined,
    "a refused handoff is not reusable",
  );
  id = await offer();
  await s.action("listen", {}, id);
  await s.connect({ connection: "here", model: "qwen3-vl-2b" });
  await s.connect({ connection: "chatgpt", model: "fixture" });
  ready = true;
  const before = attempts;
  assert.equal(await s.listen(id), undefined);
  await s.action("listen", {}, id);
  assert.equal(dispatches.length, 4);
  assert.equal(attempts, before);
  assert.ok(
    (await s.listen()).voiceSession > 0,
    "a fresh microphone action remains available",
  );
  assert.equal(attempts, before + 1);
});

test("only the bar’s own frame can supply audio for a local remember request", async (t) => {
  const s = instructionBar(t, { localVoice: true });
  s.submit.bar.isFocused = () => false;
  await s.submit({}, "Start a sample turn");
  s.submit.bar.listening();
  const sample = Buffer.alloc(4);
  s.submit.audio(sample, { senderFrame: {} });
  s.submit.audio(sample, { sender: {} });
  assert.deepEqual(s.audio, []);
  s.submit.audio(sample);
  assert.deepEqual(s.audio, [sample]);
});

test("remember refuses an oversized line rather than silently trimming it", async (t) => {
  const s = instructionBar(t);
  await s.submit({}, "remember " + "x".repeat(3000) + " ");
  assert.equal(s.reviews.length, 0);
  assert.equal(s.saved(), "");
  const line = "Keep  my trailing space. ";
  await s.submit({}, "remember " + line);
  assert.ok(s.reviews[0].details.endsWith(line));
  assert.equal(s.saved(), line);
});

test("remember works without a provider and never claims one is already selected", async (t) => {
  const s = instructionBar(t, { provider: null });
  await s.submit({}, "remember Offline sample");
  assert.equal(s.saved(), "Offline sample");
  assert.doesNotMatch(s.reviews[0].details, /ChatGPT/);
  assert.equal(s.client, undefined);
});

test("a different window or nested frame cannot submit a typed or browser command", async (t) => {
  const attempted = [];
  class Client {
    constructor(_, callbacks) {
      this.interrupt = callbacks.cancel;
    }
    async ask(text) {
      attempted.push(text);
    }
  }
  const command = loadCommand(t, Client);
  for (const event of [
    { sender: {} },
    { senderFrame: {} },
    { sender: null },
    { senderFrame: null },
  ]) {
    await command(event, "Describe the screen");
    await command(event, "browser type Search = test");
  }
  assert.deepEqual(attempted, []);
  await command({}, "Describe the second screen");
  assert.deepEqual(attempted, ["Describe the second screen"]);
});

test("retrying a numbered command stays local after its badges disappear", async (t) => {
  const asked = [],
    prompts = [],
    presses = [];
  let voice,
    onEndReason = "cancel",
    pause = false;
  class Client {
    constructor(_, callbacks) {
      voice = callbacks;
      this.interrupt = callbacks.cancel;
      this.done = callbacks.done;
    }
    async ask(text) {
      asked.push(text);
      this.done("ok");
    }
    close() {}
  }
  const driver = {
    active: () => "editor",
    monitorPixels: (bounds) => bounds,
    cursorPixels: () => ({ x: 0, y: 0 }),
    typing: () => false,
    enterHeld: () => pause,
    async waitForEnterRelease() {
      throw Error("Paused · The target changed. Ask again.");
    },
    click: () => presses.push("click"),
  };
  const access = {
    close() {},
    async run(method) {
      if (method === "snapshot")
        return {
          window: "editor",
          controls: [100, 400].map((x) => ({
            id: String(x),
            role: "button",
            name: "Save",
            x,
            y: 50,
            width: 60,
            height: 30,
          })),
        };
      if (method === "matches") return true;
      presses.push(method);
      return true;
    },
  };
  const submit = loadCommand(t, Client, driver, () => ({ x: 0, y: 0 }), {
    access,
    approve: async (proposal, _, { onEnd }) => {
      prompts.push(proposal.item.number);
      onEnd(onEndReason, "Click Save?");
      return false;
    },
  });
  t.after(submit.stop);
  const missing = {
    kind: "note",
    text: "No matching number. Try “show numbers”.",
  };
  for (const why of ["cancel", "timeout"]) {
    onEndReason = why;
    await submit({}, "show numbers");
    await submit({}, "click 2");
    const { notice } = submit.last();
    assert.equal(notice?.id, why === "cancel" ? "cancelled" : "timeout");
    assert.equal(notice.right.act, "carry");
    await submit.next(notice.right.act);
    assert.deepEqual(asked, []);
    assert.deepEqual(submit.last(), missing);
  }
  assert.deepEqual(prompts, [2, 2]);
  // These mean something else once the badges are gone. An interrupted
  // selection must never turn into a plain click or a model request.
  for (const text of ["click", "click # 2", "click Save"]) {
    await submit({}, "show numbers");
    pause = true;
    await submit({}, text);
    pause = false;
    const offer = submit.last();
    assert.equal(offer.notice?.right.act, "carry");
    await submit.action("retry"); // Not the offered verb.
    assert.equal(submit.last(), offer);
    await submit.next("carry");
    assert.deepEqual(submit.last(), missing);
    await submit.action("retry", {}, offer.offerId);
    assert.deepEqual(submit.last(), missing);
  }
  assert.deepEqual(asked, []);
  assert.deepEqual(presses, []);
  await submit({}, "Describe this picture");
  await submit.action("carry"); // The provider already answered; no offer is open.
  // Local speech recognition checks workflows before numbered controls.
  // A new spoken selection must replace the earlier model request.
  for (const text of ["show numbers", "click Save"]) {
    assert.equal(voice.workflow(text), undefined);
    await voice.numbers(text);
  }
  const last = submit.last();
  await submit.action("carry");
  assert.equal(submit.last(), last);
  assert.deepEqual(presses, []);
  assert.deepEqual(asked, ["Describe this picture"]);
});

test("computer commands stay local, and diagnostic IPC rejects an unrelated frame", async (t) => {
  const submit = loadCommand(
    t,
    class {
      constructor() {
        assert.fail("no client");
      }
    },
  );
  t.after(submit.stop);
  await submit({}, "check my computer");
  assert.equal(submit.opened(), "access");
  await submit({}, "use this window");
  assert.match(submit.last().text, /Turn on One window only/);
  await submit({}, "use this window private sample");
  assert.doesNotMatch(submit.last().text, /private/);
  await assert.rejects(
    submit.diagnostics({ sender: submit.bar.webContents, senderFrame: {} }),
    /current task/,
  );
});

// "Move the pointer onto the selected display" made no sense if none was chosen.
test("without a chosen screen, the computer check is about the one with the pointer", async (t) => {
  const bounds = { x: 1000, y: 0, width: 1600, height: 900 };
  const submit = loadCommand(t, class {}, {}, () => ({ x: 1200, y: 300 }), {
    platform: "win32",
    displays: [{ id: 2, bounds, scaleFactor: 1.5 }],
    media: () => ({ value: "data:image/jpeg;base64,QUJD" }),
    nativeImage: { createFromDataURL: () => ({ isEmpty: () => false }) },
  });
  const { webContents } = submit.bar;
  const event = { sender: webContents, senderFrame: webContents.mainFrame };
  const check = async () => {
    const rows = await submit.diagnostics(event);
    const row = (name) => rows.find((r) => r.name === name);
    return [row("Display").detail, row("Pointer").ok];
  };
  assert.deepEqual(await check(), ["1600 × 900 · 150%", true]);
  // A chosen screen stays, wherever the pointer is.
  await submit.choose(1);
  assert.deepEqual(await check(), ["1000 × 800 · 100%", false]);
});

test("window selection, reviewed native press, capture and Stop stay bound to the same source", async (t) => {
  const frame = { x: 100, y: 80, width: 800, height: 600 };
  const workArea = { x: 0, y: 20, width: 1080, height: 940 };
  const pin = {
    id: "123",
    token: "w",
    frame,
    display: { id: 1, bounds: frame, workArea, scaleFactor: 1, rotation: 0 },
  };
  let focus = pin;
  let changeAtApproval = false;
  const events = [];
  const control = {
    id: "one",
    role: "button",
    name: "Next",
    x: 480,
    y: 365,
    width: 40,
    height: 30,
  };
  const submit = loadCommand(
    t,
    class {
      constructor() {
        assert.fail("no model");
      }
    },
    {
      active: () => 123n,
      typing: () => false,
      click: assert.fail,
      press: assert.fail,
      move: assert.fail,
    },
    () => ({ x: 200, y: 200 }),
    {
      foreground: async () => focus,
      desktopCapturer: {
        getSources: async (options) => {
          assert.deepEqual(options, {
            types: ["window"],
            thumbnailSize: { width: 0, height: 0 },
            fetchWindowIcons: false,
          });
          return [{ id: "screen:123:0" }, { id: "window:123:0" }];
        },
      },
      media: (data) => {
        assert.equal(data.windowOnly, true);
        return events.includes("press") ? "after" : "before";
      },
      access: {
        close() {},
        run: async (method) => {
          if (method === "snapshot")
            return { window: "w", controls: [control] };
          if (method === "press") events.push("press");
          return true;
        },
      },
      approve: async (proposal, _, { display }) => {
        assert.deepEqual(display.workArea, workArea);
        assert.equal(proposal.item.name, "Next");
        events.push("review");
        if (changeAtApproval) focus = { ...pin, token: "other" };
        return true;
      },
    },
  );
  t.after(submit.stop);
  const bar = submit.bar;
  assert.equal(await bar.source(), null);
  await submit({}, "private request");
  assert.match(submit.last().text, /shortcut/);
  bar.prepareSelection("different");
  await submit({}, "use this window");
  assert.equal(await bar.source(), null);
  bar.prepareSelection("w");
  await submit({}, "use this window");
  assert.equal(submit.last().text, "Using this window only.");
  assert.deepEqual(await bar.source(), { video: { id: "window:123:0" } });
  assert.equal(await bar.take("frame"), "before");
  await assert.rejects(bar.take("record", 1), /One window only/);
  const click = { action: "click", x: 500, y: 500 };
  await bar.observe("before");
  await assert.rejects(
    bar.act([click, { action: "open", text: "browser" }]),
    /One window only/,
  );
  await assert.rejects(bar.act([{ ...click, x: 10 }]), /One window only/);
  assert.deepEqual(events, []);
  await bar.act([click]);
  assert.deepEqual(events, ["review", "press"]);
  changeAtApproval = true;
  await bar.observe("after");
  await assert.rejects(bar.act([click]), /shortcut/);
  assert.deepEqual(events, ["review", "press", "review"]);
  assert.equal(await bar.source(), null);
  await assert.rejects(bar.take("frame"), /shortcut/);
  focus = pin;
  submit.stop();
  assert.equal(await bar.source(), null);
  await assert.rejects(bar.take("frame"), /shortcut/);
});
test("a provider failure or reply beginning Paused cannot replay a key whose effect was not verified", async (t) => {
  for (const failure of [true, false]) {
    const s = modeDesktop(t, "drive");
    s.accept = true;
    await s.send("Describe this window");
    await s.client.observe(s.frame, false);
    const key = { action: "press", text: "enter", effect: "send" };
    await s.client.bind(s.frame)([key]);
    assert.deepEqual(s.calls, ["enter"], "fixture actually sent one key");
    if (failure) s.client.error("Connection lost");
    else await s.client.done("Paused · Still working on that example.");
    const offer = s.submit.last();
    assert.equal(offer.notice?.right.label, "Look again");
    await s.submit.action("retry", {}, offer.offerId);
    await s.submit.action("carry", {}, offer.offerId);
    await assert.rejects(s.client.act([key]), /only checks/);
    s.client.error("Connection lost"); // Failure in the read-only look is terminal.
    assert.equal(s.submit.last().offerId, undefined);
    await s.submit.action("carry", {}, offer.offerId);
    assert.deepEqual(s.calls, ["enter"]);
  }
});

test("a provider's Paused sentence is ordinary text, not a host interruption", async (t) => {
  const s = modeDesktop(t, "drive");
  await s.send("Describe the page");
  const message = "Paused · This is a heading on the page.";
  await s.client.done(message);
  assert.deepEqual(s.submit.last(), { kind: "reply", text: message });
});

test("failure in the first read after dispatch cannot replay a driver key or a native press", async (t) => {
  for (const native of [false, true]) {
    let sent = 0,
      postReads = 0;
    const s = modeDesktop(t, "drive", {
      driver: {
        press: () => {
          sent++;
        },
      },
      options: {
        media: () =>
          sent
            ? (postReads++, { error: "Fixture frame unavailable" })
            : "before",
      },
    });
    s.onNativePress = () => {
      sent++;
    };
    s.accept = true;
    await s.send("Read this screen");
    const frame = await s.client.frame();
    await s.client.observe(frame, false);
    const task = native
      ? { action: "click", x: 130, y: 81, effect: "none" }
      : { action: "press", text: "enter", effect: "send" };
    await assert.rejects(
      s.client.bind(frame)([task]),
      /Fixture frame unavailable/,
    );
    assert.equal(sent, 1);
    assert.equal(
      postReads,
      1,
      "after-read failed before a Guard outcome existed",
    );
    s.client.error("Fixture frame unavailable");
    const offer = s.submit.last();
    assert.equal(offer.notice.right.label, "Look again");
    await s.submit.action("retry", {}, offer.offerId);
    await s.submit.action("carry", {}, offer.offerId);
    await assert.rejects(s.client.act([task]), /only checks/);
    assert.equal(sent, 1);
  }
});

test("AUTO voice uses current main preferences and never connects when cancelled or unconfigured", async (t) => {
  let clients = 0,
    closes = 0;
  const gate = Promise.withResolvers(),
    entered = Promise.withResolvers();
  class Client {
    constructor() {
      clients++;
    }
    async voiceReady() {
      if (clients === 1 && config.autoListen === true) {
        entered.resolve();
        await gate.promise;
      }
    }
    close() {
      closes++;
    }
  }
  const config = {
    provider: "chatgpt",
    localVoice: true,
    onboarded: true,
    autoListen: false,
  };
  const s = loadCommand(t, Client, {}, undefined, {
    platform: "darwin",
    config,
    offline: true,
  });
  t.after(s.stop);
  s.bar.isFocused = () => true;
  s.bar.blur = () => {};
  s.bar.hide = () => {};
  s.bar.showInactive = () => {};
  assert.equal(await s.autoListen(), undefined);
  assert.equal(clients, 0);
  config.autoListen = true;
  config.provider = null;
  assert.equal(await s.autoListen(), undefined);
  assert.equal(s.last(), undefined, "no setup prompt, error, or capture");
  config.provider = "chatgpt";
  assert.equal(await s.autoListen({ senderFrame: {} }), undefined);
  assert.equal(clients, 0);
  const cancelled = s.autoListen();
  s.stop();
  assert.equal(await cancelled, undefined);
  assert.equal(clients, 0, "Stop before AUTO obtains a client starts nothing");
  const starting = s.autoListen();
  await entered.promise;
  config.autoListen = false;
  gate.resolve();
  assert.equal(
    await starting,
    undefined,
    "revoking the setting during readiness retires the connection and capture",
  );
  assert.equal(closes, 1);
  assert.equal(s.bar.busy(), false);
  assert.ok(
    (await s.listen()).voiceSession > 0,
    "explicit mic does not need auto-listen",
  );
});

test("Carry without words keeps its existing microphone or binds a stopped-mic restart to the offer", async (t) => {
  const events = [];
  let clients = 0,
    callbacks;
  class Client {
    constructor(_, c) {
      clients++;
      callbacks = c;
    }
    close() {}
  }
  const s = loadCommand(t, Client, {}, undefined, {
    platform: "linux",
    config: { provider: "chatgpt", localVoice: true },
    ui: (name, data) => {
      if (name === "listen" || name === "continueListening")
        events.push([name, data]);
    },
  });
  t.after(s.stop);
  s.bar.isFocused = () => true;
  s.bar.hide = () => {};
  s.bar.showInactive = () => {};
  const mic = await s.listen();
  s.bar.takeover();
  await s.action("carry");
  assert.deepEqual(events, [["continueListening", mic.voiceSession]]);
  assert.equal(clients, 1);
  callbacks.error("Paused · You took control");
  const id = s.last().offerId;
  await s.action("carry");
  assert.deepEqual(events.at(-1), ["listen", { retry: id }]);
  s.stop();
  assert.equal(await s.listen(id), undefined);
  assert.equal(clients, 1, "the stale handoff cannot start a microphone");
});

test("an old provider retry cannot repeat a separately approved browser click", async (t) => {
  let clicks = 0,
    questions = 0,
    provider;
  class Client {
    constructor(_, callbacks) {
      provider = callbacks;
    }
    async ask() {
      questions++;
    }
    close() {}
  }
  const submit = loadCommand(t, Client, {}, () => ({ x: 1, y: 1 }), {
    platform: "linux",
    config: { provider: "chatgpt" },
    approve: async () => true,
    browser: {
      cancel() {},
      async perform(step, { approve, signal }) {
        if (
          await approve({
            ...step,
            role: "button",
            origin: "https://example.invalid",
            signal,
          })
        )
          clicks++;
      },
    },
  });
  t.after(submit.stop);
  await submit({}, "Describe the example");
  provider.error("Connection lost");
  const old = submit.last();
  assert.equal(old.notice.right.act, "retry");
  await submit({}, "browser click Next");
  assert.equal(submit.last().offerId, undefined);
  await submit.action("retry", {}, old.offerId);
  assert.deepEqual([clicks, questions], [1, 1]);
});

test("Look again can inspect a model result but cannot execute more desktop actions", async (t) => {
  const inputs = [];
  let blocked = false;
  class Client {
    constructor(_, callbacks) {
      this.callbacks = callbacks;
      this.interrupt = callbacks.cancel;
    }
    async ask(text) {
      inputs.push(text);
      if (inputs.length === 1) return;
      await assert.rejects(
        this.callbacks.act([{ action: "scroll", dy: 40 }]),
        /only checks/,
      );
      blocked = true;
      this.callbacks.done("I looked again");
    }
    close() {}
  }
  const submit = loadCommand(t, Client, { scroll: assert.fail });
  t.after(submit.stop);
  await submit({}, "Read a document");
  submit.bar.uncertain();
  assert.equal(submit.last().notice.right.act, "carry");
  await submit.next("carry");
  assert.equal(blocked, true);
  assert.equal(inputs.length, 2);
  assert.match(inputs[1], /without taking any action/);
});

test("words spoken after Look again are a new request, with its actions and local commands", async (t) => {
  for (const [localVoice, interrupted] of [
    [true, false],
    [true, true],
    // Here the AI hears people directly.
    [false, false],
    [false, true],
  ]) {
    let spoken;
    const scrolls = [];
    const asked = [];
    class Client {
      constructor(_, callbacks) {
        spoken = callbacks;
        this.interrupt = callbacks.cancel;
      }
      async ask(text) {
        asked.push(text);
        // New speech can also cut the look at the result short.
        if (asked.length === 2 && !interrupted) spoken.done("It scrolled");
      }
      close() {}
    }
    const submit = loadCommand(
      t,
      Client,
      {
        active: () => 7n,
        typing: () => false,
        scroll: (...args) => scrolls.push(args),
      },
      () => ({ x: 10, y: 10 }),
      { config: { localVoice, reviewMode: "never" } },
    );
    t.after(submit.stop);
    await submit({}, "Read a document");
    submit.bar.uncertain();
    submit.bar.listening();
    const looked = submit.next("carry");
    if (!interrupted) await looked;
    await tick();
    assert.equal(asked.length, 2);
    spoken.cancel();
    spoken.status("Listening…");
    if (localVoice) {
      // This one must stay on the computer. Nothing returned means that it
      // goes to the AI.
      assert.equal(
        spoken.workflow("browser open https://example.com"),
        "Type browser commands in the bar.",
      );
      assert.equal(spoken.workflow("scroll down"), undefined);
    }
    await spoken.act([{ action: "scroll", dy: 40 }], true);
    assert.equal(scrolls.length, 1);
  }
});

test("voice that was still connecting leaves a newer request running", async (t) => {
  const connected = Promise.withResolvers();
  const answered = Promise.withResolvers();
  class Client {
    constructor(_, callbacks) {
      this.interrupt = callbacks.cancel;
      this.voiceReady = () => connected.promise;
    }
    ask() {
      return answered.promise;
    }
    close() {}
  }
  const submit = loadCommand(t, Client);
  t.after(submit.stop);
  const listening = submit.listen();
  await tick();
  assert.equal(submit.bar.busy(), true);
  const request = submit({}, "Describe this picture");
  await tick();
  connected.resolve();
  assert.equal(await listening, undefined);
  // Without this, the menu has no Stop while the request goes on.
  assert.equal(submit.bar.busy(), true);
  answered.resolve();
  await request;
});

test("Carry on in a live conversation never repeats an older typed request", async (t) => {
  let live;
  const asked = [];
  class Client {
    constructor(_, callbacks) {
      live = callbacks;
      this.interrupt = callbacks.cancel;
    }
    async ask(text) {
      asked.push(text);
      live.done("Bought");
    }
    close() {}
  }
  const submit = loadCommand(t, Client);
  t.after(submit.stop);
  await submit({}, "Buy the tickets");
  submit.bar.listening();
  live.status("Thinking…");
  live.error("Paused · The target changed. Ask again."); // Host pause, not provider reply text.
  assert.equal(submit.last().notice.right.act, "carry");
  submit.next("carry");
  await tick();
  assert.deepEqual(asked, ["Buy the tickets"]);
});

for (const platform of ["darwin", "win32", "linux"]) {
  test(
    platform +
      " window selection binds the pre-shortcut foreground identity and native geometry",
    async (t) => {
      let generation = 1;
      const pid = process.pid + 100;
      let scale = platform === "win32" ? 2 : 1;
      const bounds = { x: -600, y: 20, width: 600, height: 480 };
      const frame = Object.fromEntries(
        Object.entries(bounds).map(([k, v]) => [k, v * scale]),
      );
      const handle = { darwin: "941", win32: "942", linux: "943" }[platform];
      const desktopCapturer = {
        getSources: async ({ types }) => {
          assert.deepEqual(types, ["window"]);
          return [{ id: "window:" + handle + ":0" }, { id: "window:99:0" }];
        },
      };
      const access = {
        close() {},
        focus: async () => ({
          window: "stable-" + generation,
          source: "943",
          frame,
        }),
      };
      const submit = loadCommand(
        t,
        class {
          constructor() {
            assert.fail("no model");
          }
        },
        { active: () => 942n, monitorPixels: assert.fail },
        () => ({ x: 0, y: 0 }),
        {
          platform,
          desktopCapturer,
          access,
          scale: () => scale,
          frontWindow: () => pid + ":" + generation,
          macSource: (owner, rect) =>
            owner === pid && rect === frame ? "941" : null,
        },
      );
      t.after(submit.stop);
      await submit.bar.showFromShortcut();
      generation++;
      await submit({}, "use this window");
      assert.equal(
        submit.bar.selection(),
        null,
        "never authorize a replacement that reused an ID",
      );
      await submit.bar.showFromShortcut();
      await submit({}, "use this window");
      const pin = submit.bar.selection();
      assert.equal(pin?.id, handle);
      assert.deepEqual(pin.frame, frame);
      assert.deepEqual(pin.display.bounds, bounds);
      if (platform === "win32")
        assert.deepEqual(submit.bar.inputPixels(), frame);
      assert.deepEqual(await submit.bar.source(), {
        video: { id: "window:" + handle + ":0" },
      });
      scale = 1.5;
      assert.equal(
        await submit.bar.source(),
        null,
        "fail closed if the scale changes",
      );
      scale = platform === "win32" ? 2 : 1;
      generation++;
      assert.equal(
        await submit.bar.source(),
        null,
        "changed owner is never shared",
      );
    },
  );
}

// The helper that knows the window isn't running at first, and leaves on Stop.
test("Windows starts its helper again to choose and check one window", async (t) => {
  const { createKeys } = require("../app/controls/windows");
  const { PassThrough } = require("node:stream");
  const token = "a".repeat(64);
  const frame = { x: 0, y: 0, width: 600, height: 480 };
  const helpers = [];
  let answers = true;
  let front = 942n;
  const keys = createKeys(() => {
    const child = Object.assign(new EventEmitter(), { exitCode: null });
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = () => (child.exitCode = 0);
    child.stdin.on("data", (line) => {
      const { id, self } = JSON.parse(line);
      if (!answers) return;
      const focus = self && { window: token, frame };
      setImmediate(() =>
        child.stdout.write(JSON.stringify({ id, focus }) + "\n"),
      );
    });
    helpers.push(child);
    return child;
  });
  t.after(keys.dispose);
  const running = () => helpers.filter((h) => h.exitCode === null).length;
  const submit = loadCommand(
    t,
    class {
      constructor() {
        assert.fail("no model");
      }
    },
    { active: () => front, monitorPixels: assert.fail },
    () => ({ x: 0, y: 0 }),
    {
      platform: "win32",
      frontWindow: () => null,
      access: {
        close: (options) => keys.close(options),
        warm: (signal) => keys.warm(signal),
        focus: () => keys.focus(),
      },
      desktopCapturer: { getSources: async () => [{ id: "window:942:0" }] },
    },
  );
  t.after(submit.stop);
  const select = async () => {
    await submit.bar.showFromShortcut();
    await submit({}, "use this window");
    return submit.last().text;
  };
  for (const attempt of ["first", "again"]) {
    assert.equal(await select(), "Using this window only.", attempt);
    assert.equal(submit.bar.selection().token, token);
    assert.equal(running(), 1);
  }
  // Another window came to the front while the helper was starting.
  submit.stop();
  let opening = submit.bar.showFromShortcut();
  await Promise.resolve();
  front = 943n;
  await opening;
  front = 942n;
  await submit({}, "use this window");
  assert.match(submit.last().text, /^Focus the window/);
  assert.equal(submit.bar.selection(), null);

  // Pressing the shortcut twice while it starts still chooses that window.
  submit.stop();
  let shown = 0;
  submit.bar.focus = () => shown++;
  submit.bar.isFocused = () => shown > 0;
  opening = [submit.bar.showFromShortcut(), submit.bar.showFromShortcut()];
  await Promise.all(opening);
  assert.equal(shown, 1);
  submit.bar.isFocused = () => false;
  await submit({}, "use this window");
  assert.equal(submit.last().text, "Using this window only.");

  // It left by itself, and the next picture still comes from that window.
  keys.dispose();
  assert.equal(running(), 0);
  assert.deepEqual(await submit.bar.source(), {
    video: { id: "window:942:0" },
  });

  // Stop doesn't wait for a helper that never answers, and chooses nothing.
  submit.stop();
  assert.equal(running(), 0);
  answers = false;
  opening = submit.bar.showFromShortcut();
  await tick();
  assert.equal(running(), 1);
  submit.stop();
  await opening;
  assert.equal(running(), 0);
  assert.equal(submit.bar.selection(), null);
});

// Windows 11 26H2 refuses live video of the screen to an app like this one.
function refusal(t, { off = false, empty = false } = {}) {
  const refused =
    "Parachute couldn’t see the screen. Check screen capture in Windows Settings.";
  const seen = { live: 0, sizes: [], screens: 1 };
  const image = (name, width, height) => ({
    isEmpty: () => empty,
    getSize: () => ({ width, height }),
    crop: ({ x, y, width, height }) =>
      image(name + [x, y, width, height], width, height),
    resize: ({ width: wide }) => image(name + "<" + wide, wide, wide / 2),
    toJPEG: () => Buffer.from(name),
    toDataURL: () => name,
  });
  const command = loadCommand(
    t,
    class {},
    {
      monitorPixels: () => ({ x: 0, y: 0, width: 2000, height: 1000 }),
      primaryScreen: () => 0,
    },
    () => ({ x: 0, y: 0 }),
    {
      platform: "win32",
      capturesOff: () => off,
      media: () => (seen.live++, seen.answer ?? { error: refused }),
      desktopCapturer: {
        async getSources({ types, thumbnailSize }) {
          assert.deepEqual(types, ["screen"]);
          seen.sizes.push(thumbnailSize);
          const { width, height } = thumbnailSize;
          return [
            {
              id: "screen:0:0",
              display_id: "1",
              thumbnail: image("still", width, height),
            },
          ];
        },
      },
    },
  );
  const read = async (kind, arg) => {
    const got = await command.bar.take(kind, arg);
    const words = (url) => Buffer.from(url.split(",")[1], "base64").toString();
    return typeof got === "string"
      ? got
      : { ...got, frame: words(got.frame), image: words(got.image) };
  };
  return { seen, read, refused, command };
}
test("if Windows refuses live video of the screen, Parachute takes single pictures", async (t) => {
  const { seen, read, command, refused } = refusal(t);
  // The bar says this only for that.
  const bar = fs.readFileSync(require.resolve("../app/bar.js"), "utf8");
  assert(bar.includes(`const refused =\n  "${refused}";`));
  const jpeg = "data:image/jpeg;base64,";
  const frame = jpeg + Buffer.from("still<1440").toString("base64");
  assert.equal(await read("frame"), frame);
  assert.deepEqual(seen.sizes, [{ width: 2000, height: 1000 }]);
  // It doesn't ask for live video again before every picture.
  assert.equal(await read("frame"), frame);
  assert.equal(
    await read("crop", { x: 100, y: 200, w: 500, h: 250 }),
    "still200,200,1000,250",
  );
  const { image, region } = await read("zoom", {
    x: 100,
    y: 200,
    w: 500,
    h: 250,
  });
  assert.equal(image, "still200,200,1000,250");
  assert.deepEqual(region, { x: 100, y: 200, w: 500, h: 250 });
  assert.equal(seen.live, 1);
  assert.equal(seen.sizes.length, 4);
  // A recording needs live video.
  await assert.rejects(read("record", 5), /couldn’t see the screen/);
  // The next request tries live video first.
  command.bar.release();
  seen.answer = "live";
  assert.equal(await read("frame"), "live");
});
test("single pictures never go around a choice in Windows", async (t) => {
  const { read, refused, seen } = refusal(t, { off: true });
  await assert.rejects(read("frame"), { message: refused });
  assert.equal(seen.sizes.length, 0);
});
test("an empty single picture is no picture", async (t) => {
  const { read, refused } = refusal(t, { empty: true });
  await assert.rejects(read("frame"), { message: refused });
});
test("only a refusal by Windows leads to single pictures", async (t) => {
  const { read, seen } = refusal(t);
  seen.answer = { error: "Cancelled" };
  await assert.rejects(read("frame"), { message: "Cancelled" });
  assert.equal(seen.sizes.length, 0);
});
test("each of Windows’ settings for pictures of the screen counts", () => {
  const { capturesOff, consent, ...roots } = require("../app/windows-capture");
  const { localMachine, currentUser } = roots;
  assert.equal(
    capturesOff(() => undefined),
    false,
  );
  assert.equal(
    capturesOff((root, key, name) => (name === "Value" ? "Allow" : 0)),
    false,
  );
  for (const root of [localMachine, currentUser])
    for (const key of [consent, consent + "\\NonPackaged"])
      assert.equal(
        capturesOff((at, of) => (at === root && of === key ? "Deny" : "Allow")),
        true,
      );
  assert.equal(
    capturesOff((root) => (root === localMachine ? 2 : "Allow")),
    true,
  );
  // If Windows doesn't say, nobody gets around it.
  assert.equal(
    capturesOff(() => {
      throw Error("denied");
    }),
    true,
  );
});
test("Activity takes outcomes from the real desktop, workflow and browser command handlers", async (t) => {
  const { Activity } = require("../app/activity");
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "parachute-history-route-"),
  );
  const history = new Activity(
    dir,
    () => s.submit.bar.settings().activityHistory,
  );
  t.after(() => {
    history.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  let verdict = "no";
  const privateText = "Private fixture";
  const browser = {
    isOpen: () => true,
    cancel() {},
    close() {},
    async perform(step, { signal, approve }) {
      const ok = await approve({
        ...step,
        origin: "https://private.invalid",
        role: "field",
        signal,
      });
      if (verdict === "stop") s.submit.stop();
      if (!ok || verdict === "stop" || verdict === "unclear")
        throw Object.assign(Error(privateText), {
          code: verdict === "unclear" ? "unconfirmed" : "cancelled",
        });
      return true;
    },
  };
  const s = modeDesktop(t, "drive", {
    options: {
      history,
      browser,
      config: { provider: "chatgpt" },
      approve: async (_proposal, _tr, opts) => {
        opts.onVisible?.(true);
        opts.onVisible?.(false);
        opts.onEnd?.(
          ["no", "timeout"].includes(verdict) ? verdict : "allow",
          {},
        );
        return !["no", "timeout"].includes(verdict);
      },
    },
  });
  await s.send("scroll down");
  assert.equal(fs.existsSync(path.join(dir, "activity.json")), false);
  await assert.rejects(async () => s.submit.historyOn(true)); // Not a focused settings window.
  s.submit.bar.isFocused = () => true;
  await assert.rejects(async () =>
    s.submit.historyOn(true, { senderFrame: {} }),
  );
  await s.submit.historyOn(true);
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(s.directory, "preferences.json")))
      .activityHistory,
    true,
  );
  s.submit.bar.isFocused = () => false;
  await s.send("scroll down");
  fs.writeFileSync(
    path.join(s.directory, "workflows.json"),
    JSON.stringify({
      sample: ["label " + privateText],
      reviewed: ["type {{query}}"],
      missing: ["expect nowhere"],
    }),
  );
  await s.send("run workflow sample");
  await s.send("run workflow missing");
  await s.send("run workflow reviewed with " + privateText);
  for (verdict of ["no", "timeout", "allow", "unclear", "stop"])
    await s.send("browser type Name = " + privateText);
  s.submit.bar.isFocused = () => true;
  const { rows } = await s.submit.activity("list");
  assert.deepEqual(
    rows.map(({ category, outcome, reviewed }) => [
      category,
      outcome,
      reviewed,
    ]),
    [
      ["Browser", "Stopped", true],
      ["Browser", "Unconfirmed", true],
      ["Browser", "Sent", true],
      ["Browser", "Timed out", true],
      ["Browser", "Declined", true],
      ["Workflow", "Declined", true],
      ["Workflow", "Not completed", false],
      ["Workflow", "Completed", false],
      ["Desktop", "Sent", false],
    ],
  );
  assert.ok(!JSON.stringify(rows).includes(privateText));
  await assert.rejects(async () =>
    s.submit.activity("list", { senderFrame: {} }),
  );
  await assert.rejects(async () =>
    s.submit.activity({ op: "export", path: "private" }),
  );
  await s.submit.historyOn(false);
  s.submit.bar.isFocused = () => false;
  await s.send("scroll down");
  assert.equal(
    history.list().length,
    rows.length,
    "Off keeps earlier entries but does not add to them",
  );
});

test(
  "Windows’ settings for pictures of the screen can be read",
  { skip: process.platform !== "win32" },
  () => {
    const { stored, localMachine } = require("../app/windows-capture");
    const version = "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion";
    assert.match(stored(localMachine, version, "CurrentBuild"), /^\d{5,}$/);
    assert.equal(
      stored(localMachine, version, "CurrentMajorVersionNumber"),
      10,
    );
    assert.equal(stored(localMachine, version, "Not there"), undefined);
    assert.equal(stored(localMachine, version + "\\None", "Value"), undefined);
  },
);
