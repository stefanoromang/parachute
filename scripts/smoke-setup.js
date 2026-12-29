// Walk through first-run setup in the real windows. The microphone, the key
// check and every permission are simulated. No page or settings app opens.
const assert = require("node:assert/strict");
const { BrowserWindow, app, ipcMain, screen, shell } = require("electron");
const { setTimeout: wait } = require("node:timers/promises");

module.exports = async function checkSetup({
  bar,
  access,
  until,
  keys,
  store,
}) {
  const mac = process.platform === "darwin";
  const find = (name) =>
    BrowserWindow.getAllWindows().find(
      (w) =>
        !w.isDestroyed() && w.webContents.getURL().endsWith(`/${name}.html`),
    );
  await until(() => find("setup")?.isVisible(), "the setup window");
  const win = find("setup");
  const run = (code) => win.webContents.executeJavaScript(code, true);
  const sees = (code) => until(() => run(code), code);
  const title = (text) =>
    sees(`view.querySelector("h1")?.textContent === ${JSON.stringify(text)}`);
  const next = () => run('$("next").click()');
  assert(!bar.isVisible(), "The bar must wait until setup is done");
  assert(
    await run(
      "typeof require === 'undefined' && typeof process === 'undefined' && typeof ipcRenderer === 'undefined'",
    ),
    "Setup must not expose Node or raw IPC",
  );
  await title("Your computer, by voice");
  assert(await run("document.body.scrollWidth <= innerWidth"));
  // Opening Parachute again leads back here, not to a bar that can't do much.
  app.emit("second-instance", {}, ["parachute"], "", { waylandOnly: false });
  assert(win.isVisible() && !bar.isVisible());

  // Only setup's own page can move it, start listening or draw the guide.
  const foreign = {
    sender: bar.webContents,
    senderFrame: bar.webContents.mainFrame,
  };
  for (const [name, value] of [
    ["step", "practice"],
    ["guide", { title: "Fake", text: "" }],
    ["close"],
    ["drag"],
  ])
    ipcMain.emit("setup:" + name, foreign, value);
  assert(win.isVisible() && !find("coach"));
  assert.equal(await run("step"), "welcome");

  // Voice. A “no” keeps typing available and never traps anyone.
  if (process.platform === "linux") {
    const originalFetch = global.fetch;
    const health = [];
    try {
      global.fetch = async (url) => {
        health.push(url);
        return Response.json({ status: "loading" });
      };
      await next();
      await title("Voice needs one more step");
      await sees(
        '!$("next").disabled && $("next").textContent === "Type for now"',
      );
      assert.deepEqual(health, [
        require("../app/local-services").endpoint("whisper") + "/health",
      ]);
      await next();
    } finally {
      global.fetch = originalFetch;
    }
  } else {
    await next();
    await title("Let Parachute hear you");
    // A Mac asks and hears “no”. On Windows the switch was off all along.
    if (mac) access.refuse = true;
    else access.microphone = "denied";
    await next();
    await title("The microphone is off");
    access.refuse = false;
    await run('view.querySelector(".foot .link").click()');
  }
  await title("Choose your AI");
  if (process.platform === "win32") access.microphone = "granted";
  assert.equal(await run("prefs.voice"), false);

  // Every way in has its own screen, and each one leads back.
  for (const [step, text] of [
    ["key", "Paste your API key"],
    ["server", "Connect your own server"],
  ]) {
    await run(`go("${step}")`);
    await title(text);
    assert(await run('$("next").disabled'), "Nothing to check yet");
    await run('view.querySelector(".foot .rnd").click()');
    await title("Choose your AI");
  }
  // Simulate progress without ever starting a real model download. Cancel
  // uses the real setup bridge and reads the idle state from the main process.
  await run('go("local")');
  await sees('!$("next").disabled');
  const cancel = 'view.querySelector(".foot .link")';
  assert(await run(cancel + ".hidden"));
  await run(
    'sky.invoke("onDevice", "check").then(s => download({...s, state:"checking"}))',
  );
  await sees(`!${cancel}.hidden && !${cancel}.disabled`);
  await run(cancel + ".click()");
  await sees(`${cancel}.hidden && !$("next").disabled`);
  assert.equal(await run("prefs.configured"), false);
  await run('view.querySelector(".foot .rnd").click()');
  await title("Choose your AI");

  // A key names its service, and is checked only with that one.
  await run('go("key")');
  const type = (value) =>
    run(
      `{const f=view.querySelector(".field");f.value=${JSON.stringify(value)};f.oninput()}`,
    );
  await type("no-such-key");
  await sees('view.textContent.includes("doesn’t recognize this key")');
  assert(await run('$("next").disabled'));
  await type("sk-or-v1-" + "0".repeat(64));
  await sees('view.querySelector(".tag").textContent === "OpenRouter"');
  assert.equal(await run('view.querySelector(".field").type'), "password");
  assert(
    await run('view.textContent.includes("Only ever sent to OpenRouter")'),
  );
  if (store.locked) {
    await next();
    await sees(
      'view.querySelector("[role=alert]")?.textContent.includes("Unlock the system key store")',
    );
    assert.equal(await run("prefs.configured"), false);
    assert.equal(keys.seen.length, 0, "A key that can't be kept isn't sent");
    store.locked = false;
  }
  keys.refuse = "OpenRouter didn’t accept this key.";
  await next();
  await sees('view.querySelector("[role=alert]")?.textContent.length > 0');
  assert.equal(await run("prefs.configured"), false);
  keys.refuse = "";
  await next();
  await sees('step !== "key"');
  assert.deepEqual(
    keys.seen.map(([id]) => id),
    ["openrouter", "openrouter"],
  );
  assert.equal(await run("prefs.provider"), "openrouter");
  assert(
    !(await run("JSON.stringify(prefs).includes('sk-or-v1')")),
    "The key must stay in the main process",
  );
  console.log("Setup recognizes a key, checks it and keeps it private");

  if (process.platform !== "win32") {
    await sees('step === "access"');
    // “Not now” explains what won't work and still offers the switch.
    await run('view.querySelector(".foot .link")?.click()');
    await sees(
      'step === "access" && !!view.querySelector(".foot .btn:last-child")',
    );
    Object.assign(access, { input: true, screen: "granted" });
    await run('go("access")');
    await run('sky.invoke("settings").then(p => { prefs = p; go("access") })');
    if (mac) {
      await title("You’re in control");
      await next();
    } else await run('go("shortcut")');
  }
  await sees('step === "shortcut"');
  // Tell a page that failed to load from one that loaded but never showed.
  let failed = "";
  let reached = "nothing was opened";
  app.once("browser-window-created", (_, { webContents }) => {
    reached = "a window was opened";
    webContents.once("did-start-loading", () => (reached = "it began loading"));
    webContents.once("dom-ready", () => (reached = "its page was read"));
    webContents.once("render-process-gone", (event, { reason }) => {
      failed = "Its process ended: " + reason;
    });
    webContents.once("did-fail-load", (event, code, text) => {
      failed = code + " " + text;
    });
  });
  await run('go("practice")');
  // Hosted Macs can take many seconds to start another window. Only the start
  // gets this long, and a panel that never arrives still fails.
  const opened = Date.now();
  while (!find("coach") || find("coach").webContents.isLoading()) {
    assert.equal(failed, "", "The practice panel failed to load");
    assert(
      Date.now() - opened < 30000,
      `The practice panel never loaded. Last seen: ${reached}`,
    );
    await wait(25);
  }
  if (Date.now() - opened > 2000)
    console.log("Practice panel took", Date.now() - opened, "ms to load");
  const coach = find("coach");
  await until(() => coach.isVisible(), "the practice panel to show");
  const guide = (code) => coach.webContents.executeJavaScript(code, true);
  await until(
    () => guide('document.body.innerText.includes("Turn on dark mode")'),
    "the first practice request",
  );
  assert(bar.isVisible(), "Practice uses the real bar");
  const ask = (code) => bar.webContents.executeJavaScript(code, true);
  const key = (source, keyCode, modifiers = []) => {
    assert(source.isFocused(), `Unfocused practice key source: ${keyCode}`);
    // Chromium submits a text field on the Enter character, not on raw keyDown.
    const events =
      keyCode === "Enter" ? ["keyDown", "char", "keyUp"] : ["keyDown", "keyUp"];
    for (const type of events)
      source.webContents.sendInputEvent({ type, keyCode, modifiers });
  };
  const focusAt = async (target, element, stage) => {
    let state;
    try {
      await until(async () => {
        const [documentFocused, elementFocused] =
          await target.webContents.executeJavaScript(
            `[document.hasFocus(), document.activeElement === ${element}]`,
          );
        state = {
          barNative: bar.isFocused(),
          coachNative: coach.isFocused(),
          documentFocused,
          elementFocused,
        };
        return (
          (target === bar ? state.barNative : state.coachNative) &&
          documentFocused &&
          elementFocused
        );
      }, stage);
    } catch (error) {
      console.error(
        "Practice keyboard focus",
        JSON.stringify({ stage, ...state }),
      );
      throw error;
    }
  };
  await until(
    () =>
      ask(
        'input.getAttribute("aria-description")?.includes("Shift+Tab for Skip")',
      ),
    "practice instructions to reach the command input",
  );
  // Establish the user's source window once. Every destination must acquire
  // native, document and element focus through the app's own keyboard path.
  bar.focus();
  bar.webContents.focus();
  await focusAt(bar, "input", "practice starts at the command field");
  key(bar, "Tab");
  await focusAt(bar, '$("gear")', "Tab to Settings");
  key(bar, "Tab");
  await focusAt(
    coach,
    '$("title")',
    "Tab from Settings to the practice heading",
  );
  key(coach, "Tab");
  await focusAt(
    coach,
    '$("row").firstElementChild',
    "Tab to the practice Back button",
  );
  key(coach, "Tab", ["shift"]);
  await focusAt(bar, '$("gear")', "Shift+Tab back to Settings");
  key(bar, "Tab", ["shift"]);
  await focusAt(bar, "input", "Shift+Tab to the command field");
  key(bar, "Tab", ["shift"]);
  await focusAt(
    coach,
    '$("row").lastElementChild',
    "Shift+Tab from the bar to Skip",
  );
  assert.equal(await guide("document.activeElement.innerText"), "Skip");
  key(coach, "Space");
  await until(
    () => guide('document.body.innerText.includes("make text bigger")'),
    "Skip to advance without a request",
  );
  await focusAt(coach, '$("title")', "second practice heading after Skip");
  key(coach, "Tab");
  await focusAt(
    coach,
    '$("row").firstElementChild',
    "Tab to Back on the next card",
  );
  key(coach, "Tab");
  await focusAt(
    coach,
    '$("row").lastElementChild',
    "Tab to Skip on the next card",
  );
  key(coach, "Tab");
  await focusAt(bar, "input", "Tab from Skip to the command field");
  // Submit a harmless local command via the focused field, never the approval channel.
  await bar.webContents.insertText("label Ready");
  assert.equal(await ask("input.value"), "label Ready");
  key(bar, "Enter");
  await until(
    () => ask('input.value === ""'),
    "Enter to submit the practice command",
  );
  await until(
    () => guide('$("title").textContent === "Found the text size control?"'),
    "the coach to ask what was seen",
  );
  assert.equal(await guide('$("row").lastElementChild.innerText'), "Skip");
  const pressCoach = (label) =>
    guide(
      `[...$("row").querySelectorAll("button")].find(b => b.innerText === ${JSON.stringify(label)}).click()`,
    );
  await pressCoach("Try again");
  await until(
    () => guide('$("title").textContent.includes("make text bigger")'),
    "retry to restore the same prompt",
  );
  // Simulate the next reply; only the separate coach button records the result.
  win.webContents.send("setup", "ended", "reply");
  await until(
    () => guide('$("title").textContent === "Found the text size control?"'),
    "the next result to wait for confirmation",
  );
  // Only the work area is simulated. Read back the actual native/content size
  // and hit-test the four real controls; a correct requested size isn't proof.
  const match = screen.getDisplayMatching;
  const display = screen.getDisplayMatching(coach.getBounds());
  const geometry = () => {
    const buttons = [...document.querySelectorAll("#row button")];
    return {
      width: innerWidth,
      height: innerHeight,
      bodyHeight: document.body.offsetHeight,
      hidden: document.hidden,
      buttons: buttons.map((button) => {
        const { left, top, right, bottom, width, height } =
          button.getBoundingClientRect();
        return {
          left,
          top,
          right,
          bottom,
          hit:
            !button.disabled &&
            width > 0 &&
            height > 0 &&
            button.contains(
              document.elementFromPoint(left + width / 2, top + height / 2),
            ),
        };
      }),
    };
  };
  // Observe only this fixture window. Preserve the order across renderer IPC,
  // native size requests and actual configure events, without logging content.
  const events = [];
  const sizeEvent = (kind, ...size) => {
    if (!size.every(Number.isFinite)) return;
    events.push([kind, ...size]);
    if (events.length > 16) events.shift();
  };
  const received = (event, height) => {
    if (
      event.sender === coach.webContents &&
      event.senderFrame === coach.webContents.mainFrame
    )
      sizeEvent("height-ipc", height);
  };
  const configured = () => sizeEvent("resize", ...coach.getContentSize());
  const override = Object.getOwnPropertyDescriptor(coach, "setBounds");
  const setBounds = coach.setBounds;
  coach.setBounds = function (bounds, ...args) {
    sizeEvent("setBounds", bounds.width, bounds.height);
    return setBounds.call(this, bounds, ...args);
  };
  ipcMain.prependListener("setup:height", received);
  coach.on("resize", configured);
  try {
    for (const [width, panelWidth] of [
      [320, 304],
      [240, 224],
    ]) {
      const synthetic = {
        ...display,
        workArea: { ...display.workArea, width },
      };
      events.length = 0;
      sizeEvent("start", ...coach.getContentSize());
      screen.getDisplayMatching = () => synthetic;
      screen.emit("display-metrics-changed", {}, synthetic, ["workArea"]);
      let view;
      try {
        await until(async () => {
          view = await guide(`(${geometry})()`);
          // A fractional display scale can round the native width up by one DIP.
          const rounding = display.scaleFactor % 1 === 0 ? 0 : 1;
          return (
            view.width <= width &&
            Math.abs(view.width - panelWidth) <= rounding &&
            view.buttons.length === 4 &&
            view.buttons.every(
              (r) =>
                r.hit &&
                r.left >= 0 &&
                r.top >= 0 &&
                r.right <= view.width &&
                r.bottom <= view.height,
            )
          );
        }, `practice controls to fit on a screen ${width} wide`);
      } catch (error) {
        console.error(
          "Practice geometry",
          JSON.stringify({
            workAreaWidth: width,
            expectedWidth: panelWidth,
            scale: display.scaleFactor,
            native: coach.getBounds(),
            content: coach.getContentBounds(),
            resizable: coach.isResizable(),
            minimum: coach.getMinimumSize(),
            maximum: coach.getMaximumSize(),
            backgroundThrottling: coach.webContents.getBackgroundThrottling(),
            events,
            view,
          }),
        );
        throw error;
      }
    }
  } finally {
    screen.getDisplayMatching = match;
    ipcMain.off("setup:height", received);
    coach.off("resize", configured);
    if (override) Object.defineProperty(coach, "setBounds", override);
    else delete coach.setBounds;
  }
  await pressCoach("I saw it");
  await until(
    () =>
      guide(
        '$("title").textContent === "There it is" && $("row").lastElementChild.innerText === "Continue"',
      ),
    "confirmation to finish only this task",
  );
  await run('go("ready")');
  await title("Parachute is ready");
  await until(() => !find("coach"), "the practice panel to close");
  await until(
    () => ask('!input.hasAttribute("aria-description")'),
    "practice hints to clear",
  );
  // Closing setup here must not start it again next time.
  assert.equal(
    (await run('sky.invoke("settings")')).onboarded,
    true,
    "Setup counts as finished once the practice starts",
  );
  // This closes the window, which can happen before the click has answered.
  await run('setTimeout(() => $("next").click()); 0');
  await until(() => !find("setup"), "setup to close");
  await until(() => bar.isVisible(), "the bar");
  assert.equal(shell.opened.length, 0, "Setup must not open a page by itself");
  console.log("Setup refusals, access, practice and finish passed");
};
