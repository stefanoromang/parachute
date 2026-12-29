// Real localized bar, review preload, native help and on-disk Activity. Only
// desktop I/O is simulated. The parent owns this process and removes its profile.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { setTimeout: poll } = require("node:timers/promises");

async function until(what, read) {
  const end = performance.now() + 10000;
  do {
    const value = await read();
    if (value) return value;
    await poll(40);
  } while (performance.now() < end);
  throw Error("Timed out: " + what);
}

async function everyday() {
  require("./x11-capture").checkXvfb(process.env);
  const { app, BrowserWindow, desktopCapturer, session } = require("electron");
  const profile = process.argv[2];
  assert.deepEqual(fs.readdirSync(profile), []);
  const file = (name) => path.join(profile, name);
  const preferences = file("preferences.json");
  const history = file("activity.json");
  const saved = () => JSON.parse(fs.readFileSync(preferences, "utf8"));
  app.setPath("userData", profile);
  app.commandLine.appendSwitch("lang", "zh-CN");
  app.commandLine.appendSwitch("force-renderer-accessibility");
  app.getPreferredSystemLanguages = () => ["zh-CN"];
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
  require("../app/linux").linux = () => ({
    x11: true,
    typing: () => false,
    keyboardTarget: () => "fixture-editor",
    press: (key) => effects.push(key),
  });
  const { Access } = require("../app/controls/platform");
  require("../app/controls/platform").platformAccess = () => new Access(null);
  const log = path.join(process.env.HOME, "orca.log");
  const transcript = () =>
    fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "";
  await until("Orca attached to AT-SPI with Speech Dispatcher", () => {
    const text = transcript();
    return (
      text.includes(
        "SPEECH: Using speech server factory: speechdispatcherfactory",
      ) && text.includes("ORCA: Starting ATSPI registry.")
    );
  });
  await app.whenReady();
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ["http://*/*", "https://*/*"] },
    (_, done) => done({ cancel: true }),
  );
  session.defaultSession.setPermissionRequestHandler((_, __, answer) =>
    answer(false),
  );
  require("../app/main");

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
  const check = (code) => until(code, () => run(code));
  const focusBar = async () => {
    bar.focus();
    web.focus();
    await check("document.hasFocus()");
  };
  const key = (contents, keyCode) => {
    for (const type of ["keyDown", "keyUp"])
      contents.sendInputEvent({ type, keyCode });
  };
  const gear = async () => {
    await focusBar();
    await run('$("gear").focus(); $("gear").click()');
  };
  const submit = async () => {
    await focusBar();
    await run('$("prompt").focus()');
    await web.insertText("press tab");
    await check('input.value === "press tab"');
    await run('$("command").requestSubmit()');
  };
  await check(
    'typeof settled !== "undefined" && settled && document.documentElement.lang === "zh-Hans"',
  );
  await run(`navigator.mediaDevices.getDisplayMedia = async () => {
    const canvas = document.createElement('canvas');
    const stream = canvas.captureStream(0);
    canvas.getContext('2d').fillRect(0, 0, canvas.width, canvas.height);
    stream.getVideoTracks()[0].requestFrame();
    return stream;
  }; void 0`);

  // Positive control: this very command reaches the same driver in Drive.
  await submit();
  await check('mode === "done" && !busy');
  assert.deepEqual(effects, ["tab"]);
  effects.length = 0;
  assert.equal(fs.existsSync(history), false, "Activity wrote before opt-in");
  await check('mode === "idle"');
  await gear();
  await check('$("mode-setting")?.value === "drive"');

  const activity = 'document.querySelector("button[data-page=activity]")';
  const toggle = '$("settings").querySelector("[role=switch]")';
  const historySwitch = async (on) => {
    await run(`${toggle}.click()`);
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
    await run('$("mode-setting").focus()');
    key(web, keyCode);
    await check(
      `$("mode-setting")?.value === '${value}' && $("control-mode").checkVisibility() && $("control-mode").innerText === '${label}'`,
    );
    assert.equal(saved().controlMode, value);
    await gear();
    await check('$("settings").hidden');
  };
  await choose("End", "dry-run", "模式：预演");
  for (const disposition of ["cancel", "stop"]) {
    await submit();
    const panel = await windowFor("controls/review");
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
    for (const type of ["mouseDown", "mouseUp"])
      panel.webContents.sendInputEvent({
        type,
        ...point,
        button: "left",
        clickCount: 1,
      });
    await until(disposition + " closes the preview", () => panel.isDestroyed());
    await check(
      disposition === "cancel"
        ? 'input.placeholder === "已取消预览。"'
        : '!busy && mode === "idle" && $("stop").hidden',
    );
    assert.deepEqual(effects, [], "A denied batch reached the desktop");
  }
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
  await run(`${helpButton}.click()`);
  const help = await windowFor("help");
  assert.equal(help.getParentWindow(), bar);
  await until("focused help heading", () =>
    help.webContents.executeJavaScript(
      'document.activeElement === document.querySelector("h1") && document.activeElement.innerText === "使用指南"',
    ),
  );
  await help.webContents.executeJavaScript(
    "document.querySelector('a[href=\"bar.html#commands\"]').click()",
  );
  await check(
    'page === "commands" && document.activeElement.type === "search"',
  );
  await focusBar();
  key(web, "Escape");
  await check(`page === 'main' && !!${helpButton}`);
  await run(`${helpButton}.click()`);
  const reopened = await windowFor("help");
  await until("reopened help has keyboard focus", () =>
    reopened.webContents.executeJavaScript(
      'document.hasFocus() && document.activeElement.id === "start"',
    ),
  );
  key(reopened.webContents, "Escape");
  await until("Escape closes native help", () => reopened.isDestroyed());
  await focusBar();
  await check(`page === 'main' && !!${helpButton}`);
  await choose("Up", "guide", "模式：引导");
  await submit();
  await check(
    'input.placeholder === "请先切换到直接执行模式。" && $("live").textContent === input.placeholder',
  );
  assert.deepEqual(effects, []);
  assert.deepEqual(JSON.parse(fs.readFileSync(history, "utf8")), rows);
  // Ignore focus dumps and DOM events; only an actual output line counts.
  await until("Orca speech presents the Guide refusal", () =>
    /^\d\d:\d\d:\d\d\.\d+ - SPEECH OUTPUT: '[^'\n]*请先切换到直接执行模式/m.test(
      transcript(),
    ),
  );
  assert.equal(unexpected, 0, "A provider or device was requested");
  console.log(
    "Drive reached the fake keyboard; Dry run Cancel/Stop and Guide did not. Private history, native help and Orca's localized refusal passed.",
  );
}

if (process.versions.electron)
  everyday()
    .then(() => require("electron").app.exit(0))
    .catch((error) => {
      console.error(error.message);
      require("electron").app.exit(1);
    });
