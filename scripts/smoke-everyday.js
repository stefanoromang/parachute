// Real localized bar, review preload, native help and on-disk Activity. Only
// desktop I/O is simulated. The parent owns this process and removes its profile.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { setTimeout: poll } = require("node:timers/promises");

// Renderer promises may reject with a primitive. Never echo it, an assertion
// diff, a DOM snapshot, a path or Orca's transcript into the hosted logs.
function failureKind(reason) {
  if (reason === null) return "null rejection";
  if (reason?.code === "ERR_ASSERTION") return "assertion";
  if (reason?.code === "EVERYDAY_TIMEOUT") return "condition timeout";
  const message = typeof reason === "string" ? reason : reason?.message;
  if (typeof message === "string") {
    if (/could not be cloned/.test(message))
      return "unserializable renderer result";
    if (/Script failed to execute/.test(message)) return "renderer evaluation";
    if (/frame (?:was disposed|was removed)/i.test(message))
      return "renderer frame gone";
  }
  const text = typeof reason === "string" ? reason : reason?.name;
  const kind =
    typeof text === "string" &&
    /^(?:Uncaught )?(TypeError|ReferenceError|SyntaxError|RangeError|NotAllowedError|AbortError|Error)(?:\s*:|$)/.exec(
      text,
    );
  return kind ? kind[1] : `${typeof reason} rejection`;
}
function fixtureProfile(argv, entry) {
  const start = argv.indexOf(entry);
  assert(
    start > 0 &&
      start === argv.length - 2 &&
      path.isAbsolute(argv[start + 1]) &&
      /^parachute-window-test-[\w-]+$/.test(path.basename(argv[start + 1])),
    "Expected one owned profile after the fixture entry point",
  );
  return argv[start + 1];
}
// Jammy 42.0-1ubuntu2 ships these upstream formats unchanged: debug.println
// timestamps the line; speech._speak writes literal Unicode, then voice data.
// https://github.com/GNOME/orca/blob/ORCA_42_0/src/orca/speech.py
const guideRefusal = "请先切换到直接执行模式";
const escapedRefusal = [...guideRefusal]
  .map((c) => "\\u" + c.charCodeAt(0).toString(16))
  .join("");
function screenReaderProof(bytes, offset = bytes.length) {
  // A read may end inside a UTF-8 character or a row. A row already
  // underway at submission is not fresh, even if its text arrives later.
  let start = offset;
  if (offset && bytes[offset - 1] !== 10) {
    const next = bytes.indexOf(10, offset);
    start = next < 0 ? bytes.length : next + 1;
  }
  const end = bytes.lastIndexOf(10) + 1;
  const fresh = bytes.toString("utf8", start, end);
  const speech = {
    freshBytes: Math.max(0, bytes.length - offset),
    rows: 0,
    prefixRows: 0,
    dispatcherRows: 0,
    legacyMatch: false,
    rawRefusalAnywhere: fresh.includes(guideRefusal),
    escapedRefusalAnywhere: fresh.toLowerCase().includes(escapedRefusal),
    escapedUtterance: false,
    startWords: false,
    endWords: false,
    focusEvent:
      /^\d{2}:\d{2}:\d{2}\.\d{6} - OBJECT EVENT: object:state-changed:focused \(1,/m.test(
        fresh,
      ),
    modeControl: false,
    localizedControl: false,
    liveQueued: fresh.includes("WEB: Event to be handled as live region"),
    inactiveTab: fresh.includes(
      "WEB: Live region source is not in active tab.",
    ),
    ignoredLive: fresh.includes(
      "WEB: Ignoring because live region event not to be handled.",
    ),
  };
  let refusal = false;
  for (const line of fresh.split("\n")) {
    if (/^\d{2}:\d{2}:\d{2}\.\d+ - SPEECH DISPATCHER: Speaking /.test(line))
      speech.dispatcherRows++;
    if (!line.includes("SPEECH OUTPUT:")) continue;
    speech.prefixRows++;
    speech.legacyMatch ||=
      /^\d\d:\d\d:\d\d\.\d+ - SPEECH OUTPUT: '[^'\n]*请先切换到直接执行模式/.test(
        line,
      );
    const utterance =
      /^\d{2}:\d{2}:\d{2}\.\d{6} - SPEECH OUTPUT: '([^'\r\n]*)'/.exec(
        line,
      )?.[1];
    if (utterance === undefined) continue;
    speech.rows++;
    speech.modeControl ||= utterance.includes("控制模式");
    speech.localizedControl ||=
      utterance.includes("控制模式") || utterance.includes("活动记录");
    speech.startWords ||= utterance.includes("请先切换");
    speech.endWords ||= utterance.includes("直接执行模式");
    speech.escapedUtterance ||= utterance
      .toLowerCase()
      .includes(escapedRefusal);
    refusal ||= utterance.includes(guideRefusal);
  }
  return {
    backend: bytes.includes(
      "SPEECH: Using speech server factory: speechdispatcherfactory",
    ),
    registry: bytes.includes("ORCA: Starting ATSPI registry."),
    refusal,
    speech,
  };
}
let phase = "bootstrap",
  lastCheck = "entry",
  consoleErrors = 0;
const state = {
  mode: "unknown",
  focused: false,
  visible: false,
  effects: 0,
  backend: false,
  registry: false,
  refusal: false,
};
function stage(name) {
  phase = name;
  lastCheck = "start";
  console.log("[everyday] " + name);
}
async function until(what, read) {
  lastCheck = what;
  const end = performance.now() + 10000;
  do {
    const value = await read();
    if (value) return value;
    await poll(40);
  } while (performance.now() < end);
  throw Object.assign(Error("Condition timed out"), {
    code: "EVERYDAY_TIMEOUT",
  });
}

async function everyday() {
  require("./x11-capture").checkXvfb(process.env);
  const { app, BrowserWindow, desktopCapturer, session } = require("electron");
  stage("private profile and fake desktop");
  const profile = fixtureProfile(process.argv, __filename);
  assert.deepEqual(fs.readdirSync(profile), []);
  const file = (name) => path.join(profile, name);
  const preferences = file("preferences.json");
  const history = file("activity.json");
  const saved = () => JSON.parse(fs.readFileSync(preferences, "utf8"));
  app.setPath("userData", profile);
  fs.writeFileSync(
    preferences,
    JSON.stringify({ onboarded: true, sound: false, voice: false }),
  );
  const effects = [];
  let unexpected = 0;
  const reject = () => {
    unexpected++;
    throw Error("Unexpected network or capture");
  };
  global.fetch = desktopCapturer.getSources = reject;
  const input = Object.fromEntries(
    ["click", "type", "move", "press", "scroll", "launch"].map((method) => [
      method,
      (value) => {
        effects.push([method, value]);
        state.effects++;
      },
    ]),
  );
  require("../app/linux").linux = () => ({
    ...input,
    x11: true,
    typing: () => false,
    keyboardTarget: () => "fixture-editor",
  });
  // The real keyboard-review fallback also needs a stable field, not merely
  // a window name. Supply OS observations, never a Guard or approval result.
  const { Access } = require("../app/controls/platform");
  const frame = { x: 30, y: 60, width: 460, height: 300 };
  const keys = new Access({
    focus: () => ({
      window: "fixture-editor",
      frame,
      field: { id: "sample-field", ...frame },
    }),
  });
  require("../app/controls/platform").platformAccess = () =>
    new Access(null, undefined, keys);
  const log = path.join(process.env.HOME, "orca.log");
  const transcript = () =>
    fs.existsSync(log) ? fs.readFileSync(log) : Buffer.alloc(0);
  // pyatspi 2.38 wraps Atspi.Accessible. get_process_id() identifies the AT
  // bus connection's owner, not an application/window title. Inspect only
  // this fixture's tree and return two booleans: never log a name or error.
  const probeModeFocus = () =>
    new Promise((resolve, reject) => {
      require("node:child_process").execFile(
        "/usr/bin/python3",
        [
          "-I",
          "-c",
          `import os, pyatspi
desktop = pyatspi.Registry.getDesktop(0)
app = next((a for a in desktop if a and a.get_process_id() == os.getppid()), None)
stack = [app] if app else []
focused = False
for _ in range(256):
    if not stack:
        break
    node = stack.pop()
    if (node.getRole() == pyatspi.ROLE_COMBO_BOX and
        node.getState().contains(pyatspi.STATE_FOCUSED) and node.name == '控制模式'):
        focused = True
        break
    stack.extend(n for n in (node.getChildAtIndex(i) for i in range(min(node.childCount, 64))) if n)
print(int(app is not None), int(focused))`,
        ],
        { timeout: 3000, maxBuffer: 4096 },
        (error, out) => {
          if (error || !/^[01] [01]\n$/.test(out))
            return reject(Error("AT-SPI probe failed"));
          resolve({ registered: out[0] === "1", focused: out[2] === "1" });
        },
      );
    });
  stage("Electron and application initialization");
  app.on("web-contents-created", (_, contents) => {
    contents.on("console-message", ({ level, lineNumber }) => {
      if (level === "error" && ++consoleErrors <= 3)
        console.error(
          `[everyday] renderer console error; phase=${phase} line=${Number(lineNumber)}`,
        );
    });
    contents.on("preload-error", () =>
      console.error("[everyday] preload failed"),
    );
    contents.on("render-process-gone", (_, { exitCode }) =>
      console.error("[everyday] renderer ended; exit=" + Number(exitCode)),
    );
  });
  const ready = app.whenReady().then(() => {
    session.defaultSession.webRequest.onBeforeRequest(
      { urls: ["http://*/*", "https://*/*"] },
      (_, done) => done({ cancel: true }),
    );
    session.defaultSession.setPermissionRequestHandler((_, __, answer) =>
      answer(false),
    );
  });
  require("../app/main");
  await ready;

  const windowFor = (name) => {
    const url = pathToFileURL(
      path.join(__dirname, "../app", name + ".html"),
    ).href;
    return until(name + " window visible", () =>
      BrowserWindow.getAllWindows().find(
        (w) => w.isVisible() && w.webContents.getURL() === url,
      ),
    );
  };
  const bar = await windowFor("bar");
  const web = bar.webContents;
  const run = (code) => web.executeJavaScript(code);
  const check = (code, name = "bar DOM condition") =>
    until(name, () => run(`Boolean(${code})`));
  const focusBar = async () => {
    lastCheck = "focus the bar";
    bar.focus();
    web.focus();
    await check("document.hasFocus()", "bar owns focus");
    state.focused = bar.isFocused();
    state.visible = bar.isVisible();
  };
  const key = (contents, keyCode) => {
    for (const type of ["keyDown", "keyUp"])
      contents.sendInputEvent({ type, keyCode });
  };
  const click = (contents, point) => {
    for (const type of ["mouseDown", "mouseUp"])
      contents.sendInputEvent({
        type,
        ...point,
        button: "left",
        clickCount: 1,
      });
  };
  const gear = async () => {
    await focusBar();
    await run('$("gear").focus(); $("gear").click()');
  };
  const submit = async (beforeSend) => {
    await focusBar();
    lastCheck = "focus command input";
    await run('$("prompt").focus()');
    lastCheck = "insert fixture command";
    await web.insertText("press tab");
    await check(
      'input.value === "press tab"',
      "command input received fixture text",
    );
    lastCheck = "submit command form";
    beforeSend?.();
    await run('$("command").requestSubmit()');
  };
  await check(
    'document.documentElement.lang === "zh-Hans" && document.getElementById("control-mode")?.textContent === "模式：直接执行"',
    "localized bar ready in Drive",
  );
  state.mode = "drive";
  stage("synthetic video source");
  await run(`(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = document.createElement('canvas');
      const stream = canvas.captureStream(0);
      canvas.getContext('2d').fillRect(0, 0, canvas.width, canvas.height);
      stream.getVideoTracks()[0].requestFrame();
      return stream;
    };
    return true;
  })()`);

  // Positive control: this very command reaches the same driver in Drive.
  stage("Drive positive control");
  await submit();
  await check('mode === "done" && !busy', "Drive command completed");
  assert.deepEqual(effects, [["press", "tab"]]);
  effects.length = 0;
  assert.equal(fs.existsSync(history), false, "Activity wrote before opt-in");
  await check('mode === "idle"');
  await gear();
  await check('$("mode-setting")?.value === "drive"');

  stage("AT-SPI registration, focused mode and Orca positive control");
  const beforeFocus = transcript().length;
  await run('$("mode-setting").focus()');
  await check('document.activeElement === $("mode-setting")');
  await until("AT-SPI focused mode in the Electron application", async () => {
    state.atspi = await probeModeFocus();
    return state.atspi.registered && state.atspi.focused;
  });
  await until(
    "Orca observed focus and spoke the localized mode control",
    () => {
      const { backend, registry, speech } = screenReaderProof(
        transcript(),
        beforeFocus,
      );
      Object.assign(state, {
        backend,
        registry,
        modeFocusEvent: speech.focusEvent,
        modeSpoken: speech.modeControl,
      });
      return backend && registry && state.modeFocusEvent && state.modeSpoken;
    },
  );
  console.log(
    "[everyday] Private AT-SPI registration/focus and fresh Orca control speech verified.",
  );

  stage("Activity empty and opt-in");
  const activity = 'document.querySelector("button[data-page=activity]")';
  const toggle = '$("settings").querySelector("[role=switch]")';
  const historySwitch = async (on) => {
    await run(`${toggle}.focus()`);
    await check(`document.activeElement === ${toggle}`);
    key(web, "Space");
    await check(`${toggle}.ariaChecked === "${on}" && !${toggle}.disabled`);
    assert.equal(saved().activityHistory, on);
  };
  await run(`${activity}.click()`);
  await check(
    `${toggle}?.ariaChecked === 'false' && $("settings").innerText.includes('尚无活动记录。')`,
  );
  await historySwitch(true);
  key(web, "Escape");
  await check(`document.activeElement === ${activity}`);

  // End skips straight from Drive to Dry run. Both mode changes in this test
  // reduce authority: the fixture never synthesizes an affirmative approval.
  const choose = async (keyCode, value, label) => {
    lastCheck = "choose native mode";
    await run('$("mode-setting").focus()');
    key(web, keyCode);
    await check(
      `$("mode-setting")?.value === '${value}' && $("control-mode").checkVisibility() && $("control-mode").innerText === '${label}'`,
      "selected mode reflected in bar",
    );
    assert.equal(saved().controlMode, value);
    state.mode = value;
    await gear();
    await check('$("settings").hidden');
  };
  stage("select Dry run in Settings");
  await choose("End", "dry-run", "模式：预演");
  for (const disposition of ["cancel", "stop"]) {
    stage("Dry run: " + disposition);
    await submit();
    const panel = await windowFor("controls/review");
    lastCheck = "visible batch and review button";
    const point = await panel.webContents.executeJavaScript(`(() => {
      const dialog = document.querySelector('[role=alertdialog]');
      if (!dialog || document.getElementById('title').innerText !== '执行这些步骤？' || !document.getElementById('details').innerText.includes('Tab')) throw Error('Wrong batch preview');
      const button = document.getElementById('${disposition}');
      const b = button.getBoundingClientRect();
      const x = Math.floor(b.x+b.width/2), y = Math.floor(b.y+b.height/2);
      if (!button.contains(document.elementFromPoint(x,y))) throw Error('Review control is covered');
      return {x,y};
    })()`);
    // Chromium delivers a real click only to this fixture's review renderer.
    // No ipcMain.emit, production trust changes, OS pointer or Allow/Run click.
    click(panel.webContents, point);
    await until(disposition + " closes the preview", () => panel.isDestroyed());
    await check(
      disposition === "cancel"
        ? 'input.placeholder === "已取消预览。"'
        : '!busy && mode === "idle" && $("stop").hidden',
    );
    assert.deepEqual(effects, [], "A denied batch reached the desktop");
  }
  stage("Activity outcomes and opt-out");
  await gear();
  await run(`${activity}.click()`);
  await check(
    '$("settings").innerText.includes("已拒绝") && $("settings").innerText.includes("已停止")',
  );
  const rows = JSON.parse(fs.readFileSync(history, "utf8"));
  assert.deepEqual(
    rows.map(({ timestamp, ...metadata }) => {
      assert(Number.isSafeInteger(timestamp));
      return metadata;
    }),
    ["Stopped", "Declined"].map((outcome) => ({
      category: "Desktop",
      action: "Press keys",
      outcome,
      reviewed: true,
    })),
  );
  await historySwitch(false);
  key(web, "Escape");
  await check(`document.activeElement === ${activity}`);

  const helpButton =
    '[...$("settings").querySelectorAll("button")].find(b => b.textContent.startsWith("使用指南"))';
  stage("native Help to command guide and Back");
  const trace = (state.help = {
    navigationSeen: false,
    anchorMatched: false,
    helpClosed: false,
    nativeBarEscape: false,
  });
  // Observe only this trip. Export fixed labels/booleans, never a URL, DOM
  // text, arbitrary key, field value or an accessibility transcript.
  await run(`window.parachuteHelpProbe = { escape: false, visit: navigation };
    document.addEventListener('keydown', function escaped(e) {
      if (e.isTrusted && e.key === 'Escape') {
        window.parachuteHelpProbe.escape = true;
        document.removeEventListener('keydown', escaped, true);
      }
    }, true); true`);
  await run(`${helpButton}.click()`);
  const help = await windowFor("help");
  assert.equal(help.getParentWindow(), bar);
  const expectedGuide =
    pathToFileURL(path.join(__dirname, "../app/bar.html")).href + "#commands";
  help.webContents.prependOnceListener("will-navigate", (event) => {
    trace.navigationSeen = true;
    trace.anchorMatched = event.url === expectedGuide;
  });
  help.once("closed", () => {
    trace.helpClosed = true;
  });
  await help.webContents
    .executeJavaScript(`document.querySelector('a[href="bar.html#commands"]').addEventListener('click', e => {
    window.parachuteGuideLinkClicked = e.isTrusted;
  }, {once:true}); true`);
  await until("focused help heading", () =>
    help.webContents.executeJavaScript(
      'document.activeElement === document.querySelector("h1") && document.activeElement.innerText === "使用指南"',
    ),
  );
  const link = await help.webContents.executeJavaScript(`(() => {
    const a = document.querySelector('a[href="bar.html#commands"]');
    a.scrollIntoView({block:'center'});
    const r = a.getBoundingClientRect(), x = Math.round(r.x+r.width/2), y = Math.round(r.y+r.height/2);
    if (!a.contains(document.elementFromPoint(x,y))) throw Error('Covered help link');
    return {x,y};
  })()`);
  trace.helpFocusedAtClick = help.isFocused();
  // Navigation closes the reading window; don't await an evaluation reply
  // from a frame the app is supposed to destroy.
  click(help.webContents, link);
  const helpCheck = async (name, condition) => {
    try {
      await check(condition, name);
    } catch (error) {
      trace.barFocused = bar.isFocused();
      trace.helpAlive = !help.isDestroyed();
      if (trace.helpAlive)
        trace.trustedLinkClick = await help.webContents
          .executeJavaScript("window.parachuteGuideLinkClicked === true")
          .catch(() => null);
      trace.bar = await run(`(() => {
        const at = document.activeElement;
        return { page: ['main','commands',''].includes(page) ? (page || 'closed') : 'other',
          focus: at?.type === 'search' ? 'search' : at === input ? 'prompt' : at === document.body ? 'body' : 'other',
          docFocused: document.hasFocus(), helpPending: readingHelp,
          visitChanged: navigation !== window.parachuteHelpProbe.visit,
          escape: window.parachuteHelpProbe.escape, helpRow: !!${helpButton} };
      })()`).catch(() => null);
      throw error;
    }
  };
  await helpCheck(
    "help anchor: guide search focused",
    'page === "commands" && document.activeElement.type === "search"',
  );
  await focusBar();
  stage("command guide Escape to main Settings");
  const escapeInput = (_, event) => {
    if (event.type === "keyDown" && event.key === "Escape")
      trace.nativeBarEscape = true;
  };
  web.on("before-input-event", escapeInput);
  key(web, "Escape");
  try {
    await helpCheck(
      "guide Escape: back to Settings",
      `page === 'main' && !!${helpButton}`,
    );
  } finally {
    web.off("before-input-event", escapeInput);
  }
  stage("native Help Escape");
  await run(`${helpButton}.click()`);
  const reopened = await windowFor("help");
  trace.nativeHelpEscape = false;
  reopened.webContents.on("before-input-event", (_, event) => {
    if (event.type === "keyDown" && event.key === "Escape")
      trace.nativeHelpEscape = true;
  });
  await until("reopened help has keyboard focus", () =>
    reopened.webContents.executeJavaScript(
      'document.hasFocus() && document.activeElement.id === "start"',
    ),
  );
  key(reopened.webContents, "Escape");
  await until("Escape closes native help", () => reopened.isDestroyed());
  await focusBar();
  await check(
    `page === 'main' && !!${helpButton}`,
    "native Help Escape: main Settings restored",
  );
  stage("Guide mode and refusal");
  await choose("Up", "guide", "模式：引导");
  await until("Orca attached to AT-SPI with Speech Dispatcher", () => {
    Object.assign(state, screenReaderProof(transcript()));
    return state.backend && state.registry;
  });
  let beforeRefusal;
  await submit(() => {
    const before = transcript();
    const { rows, dispatcherRows, localizedControl } = screenReaderProof(
      before,
      0,
    ).speech;
    state.priorSpeech = { rows, dispatcherRows, localizedControl };
    beforeRefusal = before.length;
  });
  await check(
    'input.placeholder === "请先切换到直接执行模式。" && $("live").textContent === input.placeholder',
  );
  assert.deepEqual(effects, []);
  assert.deepEqual(JSON.parse(fs.readFileSync(history, "utf8")), rows);
  state.refusalFocus = {
    native: bar.isFocused(),
    visible: bar.isVisible(),
    ...(await run(`({ document: document.hasFocus(), prompt: document.activeElement === input,
      statusRole: $("live").getAttribute("role") === "status", hidden: document.hidden || !!$("live").closest('[hidden], [aria-hidden="true"], [inert]') })`)),
  };
  // Ignore focus dumps and DOM events; only an actual output line counts.
  stage("Orca speech output after Guide refusal");
  await until("new spoken refusal", () => {
    Object.assign(state, screenReaderProof(transcript(), beforeRefusal));
    return state.refusal;
  });
  assert.equal(unexpected, 0, "A provider or device was requested");
  fs.writeFileSync(file("everyday-passed"), "", { flag: "wx", mode: 0o600 });
  console.log(
    "Drive reached the fake keyboard; Dry run Cancel/Stop and Guide did not. Private history, native help and Orca's localized refusal passed.",
  );
}

if (process.versions.electron && process.argv.includes(__filename)) {
  const fail = (error) => {
    console.error(
      `[everyday] FAIL phase=${phase}; check=${lastCheck}; reason=${failureKind(error)}; rendererErrors=${consoleErrors}; evidence=${JSON.stringify(state)}`,
    );
    require("electron").app.exit(1);
  };
  process.once("uncaughtException", fail);
  process.once("unhandledRejection", fail);
  everyday()
    .then(() => require("electron").app.exit(0))
    .catch(fail);
}
module.exports = { failureKind, fixtureProfile, screenReaderProof };
