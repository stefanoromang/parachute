const {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  screen,
  desktopCapturer,
  session,
  systemPreferences,
  safeStorage,
  clipboard,
  ClipboardItem,
  nativeImage,
  powerMonitor,
  shell,
} = require("electron");
// The request must survive failed session detection. Exit before registering
// provider handlers or loading saved auto-listen preferences on any fallback.
const waylandOnly = process.env.PARACHUTE_WAYLAND_LOCAL === "1";
const linux = process.platform === "linux";
const driver = linux ? require("./linux").linux() : require("./native");
const { wayland } = driver;
if (waylandOnly && !wayland) {
  console.error(
    "PARACHUTE_WAYLAND_LOCAL requires a niri or Sway Wayland session.",
  );
  return app.exit(1);
}
const {
  portalDisplay,
  portalPoint,
  portalSource,
  needsX11Relaunch,
  relaunchX11,
  hyprlandScale,
} = require("./gnome");
// Electron selects its display platform before running this file. Relaunch
// before loading providers or taking the single-instance lock so both the
// browser and GPU process start on X11, with the original environment intact.
if (needsX11Relaunch(process.env, process.argv, process.platform))
  return relaunchX11(app);
// Chromium gives a window that isn't shown yet only the time that other apps
// leave over. With every core busy, a question would never get to appear, and
// not answering means no.
app.commandLine.appendSwitch("disable-renderer-backgrounding");

const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify, isDeepStrictEqual } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const { setDefaultAutoSelectFamilyAttemptTimeout } = require("node:net");
const {
  languageCatalog,
  languageCode,
  languageInstructions,
  spokenStop,
  whisperLanguage,
} = require("./languages");
const {
  LocalCommands,
  folders,
  programs,
  rememberLine,
  validate,
} = require("./commands");
const { saveFile } = require("./save-file");
const { Activity, currentReview, batchOutcome } = require("./activity");
const { nativeActivityFiles } = require("./activity-files");
const { windowsApps, openWindowsApp } = require("./windows-apps");
const Live = require("./realtime");
const { Gemini } = require("./gemini");
const LocalVision = require("./local-vision");
const MiniCPM = require("./minicpm");
const { Vercel, CustomGateway, gatewayModels } = require("./vercel");
const { DeepSeek, deepseekModels } = require("./deepseek");
const { Anthropic, anthropicModels } = require("./anthropic");
const {
  ready,
  whisperReady,
  discover,
  transcribe,
  endpoint,
  usePackagedWhisper,
  expectLanguages,
  WhisperUnavailable,
} = require("./local-services");
const { WhisperServer } = require("./whisper");
const { Subscription, Server } = require("./codex");
const { OpenRouter, OpenRouterText, catalog } = require("./openrouter");
const { OpenAI, Google } = require("./openai");
const { TrustedRouter, trustedRouterModels } = require("./trustedrouter");
const {
  takeProviderEnvironment,
  desktopProvider,
  modelSettings,
  credentials,
  readKey,
  saveConfig,
  forgetKey,
  codexModels,
  liveModels,
  sharesNames,
  slots,
  reviewLevel,
  askLess,
  listensOnOpen,
} = require("./providers");
const { scrollCheck } = require("./controls/outcome");
const {
  WindowOnly,
  scopedBatch,
  scopedText,
  lostWindow,
  unsupported,
} = require("./window-only");
const { computerCheck, desktopCommand } = require("./diagnostics");
const { appearance, setOption } = require("./options");
const {
  controlMode,
  validMode,
  increasesControl,
  guideNotice,
  guideInstructions,
  checkMode,
  enforceMode,
} = require("./control-mode");
const {
  installAppearance,
  permitAppearanceCue,
  watchAppearanceSound,
} = require("./appearance");
const { checkKey, inspectServer, localServer } = require("./connections");
const { localModels } = require("./opencode-models");
const { trouble, unanswered, unsure } = require("./trouble");
const { serviceName, isLive, isCollectivIQ } = require("./ai");
const { Hotkey, labels } = require("./hotkey");
const { useConnectorFolder, installConnector } = require("./connector");
const codex = require("./codex");
const { OnDevice } = require("./on-device");
const { Setup } = require("./setup-window");
const { Presence } = require("./presence");
const { normalizeBaseUrl } = require("./gateway-url");
const { Updates } = require("./updates");
const { permissions, requestMicrophone, OldAccess } = require("./permissions");
const { compact, BarBounds, trim, watchDisplays } = require("./bar-bounds");
const {
  Redraw,
  Visibility,
  coverage,
  everywhere,
  letGo,
  mail,
  onTop,
  trueFocus,
  watchActiveWindow,
} = require("./visibility");
const {
  Pointer,
  Unseen,
  gridPoint,
  pictureLag,
  wheelRest,
} = require("./pointer");
const { createBrowser } = require("./browser");
const {
  browserCommand,
  browserProposal,
  browserMessage,
} = require("./browser-commands");
const browser = createBrowser();
const {
  Guard,
  needsReview,
  dryReview,
  needsFocus,
} = require("./controls/guard");
const { bindScreen, jpeg, compositorDetail } = require("./controls/detail");
const { Answer } = require("./controls/answer");
const {
  frontApp,
  frontWindow,
  keepFront,
  LastApp,
  settledWindow,
} = require("./controls/front");
const { bringForward } = require("./controls/forward-mac");
const { Numbers, numberCommand } = require("./controls/numbers");
const { platformAccess } = require("./controls/platform");
const { clickPatch, pointTarget, hit } = require("./controls/map");
const { closeLabelWorker } = require("./pointing");
const { isWorkflow, managesWorkflows, workflow } = require("./workflows");
const { learningCommand, WorkflowLesson } = require("./workflow-learning");
const { taskCommand, eligibleGoal, TaskAgenda } = require("./task-agenda");
const {
  approve: showApproval,
  patchMatches,
  leftText,
  smallChange,
  movement,
  reviewing,
  reviewCount,
} = require("./controls/review");
const { paste } = require("./paste");
const { createShare, WorkScreen } = require("./share");
const { capturesOff } = require("./windows-capture");
const { Login, LOGIN_FLAG } = require("./login");
const { trustSystem } = require("./certificates");
const { followSystemProxy, followProxy } = require("./proxy");
const {
  pointerMode,
  movedDuringAction,
  watchMovement,
  foreground,
  typeWindowsText,
  macText,
  macRest,
} = require("./input-guard");
const { typeLiterally } = require("./input-method");
const { idleSince } = require("./idle");
const { x11Idle } = require("./x11-idle");
const { language, translate } = require("./i18n");
// By default, each address of a server gets a quarter of a second to answer. On
// a slow or busy line none of them makes it, and every download and request
// fails, however often someone tries.
setDefaultAutoSelectFamilyAttemptTimeout(1000);
let locale = "en";
const tr = (text, values) => translate(locale, text, values);
let visibility;
let otherMediaPlaying = () => false;
const provider = () => desktopProvider(config, providerEnv) || "chatgpt";
// The choice may have been saved before this AI stopped getting names.
const namesShared = () =>
  config.shareControls === true && sharesNames(provider());
// Whether each of ChatGPT's models takes sound, as its own list last said.
let chatEars = new Map();
function heardBy(models) {
  chatEars = new Map(models.map((m) => [m.id, m.audio]));
  return models;
}
let auth;
async function account(login) {
  auth?.close("Sign-in cancelled.");
  const client = (auth = new Server());
  try {
    const list = async () =>
      heardBy(codexModels((await client.request("model/list")).data));
    if (await client.account(login)) return await list();
    if (!login) return [];
    const { authUrl, loginId } = await client.request("account/login/start", {
      type: "chatgpt",
    });
    const url = new URL(authUrl);
    if (url.origin !== "https://auth.openai.com")
      throw Error("Unexpected sign-in location.");
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(Error("Sign-in timed out. Try again.")),
        180000,
      );
      client.onError = (message) => {
        clearTimeout(timer);
        reject(Error(message));
      };
      client.onEvent = ({ method, params }) => {
        if (method !== "account/login/completed" || params.loginId !== loginId)
          return;
        clearTimeout(timer);
        if (params.success) resolve(true);
        else reject(Error("Sign-in was cancelled."));
      };
      shell.openExternal(authUrl).catch((e) => {
        clearTimeout(timer);
        reject(e);
      });
    });
    return await list();
  } finally {
    client.close();
    if (auth === client) auth = null;
  }
}
const localOnlyMessage = "Try scroll, screenshot, open or label.";
function setupHandler(name, fn) {
  if (!waylandOnly) ipcMain.handle(name, fn);
}
const shortcuts = new LocalCommands();
// Keep overlay bounds and input transparency under XWayland. Hyprland handles
// actual input and capture, including native Wayland clients.
// GNOME does the same through its desktop portal.
const compositor = Boolean(driver.hypr || driver.gnome);
const providerEnv = takeProviderEnvironment(process.env);
const drawnAt =
  linux &&
  process.argv.includes("--ozone-platform=x11") &&
  hyprlandScale(process.env);
if (drawnAt && !app.commandLine.hasSwitch("force-device-scale-factor"))
  app.commandLine.appendSwitch("force-device-scale-factor", String(drawnAt));
const mac = process.platform === "darwin";
const windows = process.platform === "win32";
let bar,
  overlay,
  presence,
  setup,
  hotkey,
  onDevice,
  live,
  voice = false,
  voiceSession = 0,
  readingSession,
  busy = false,
  epoch = 0,
  previous,
  escapeTime = 0,
  escapeTimer,
  idleTimer,
  waiting = false, // Somebody needs the AI's answer.
  clearMarks,
  stopActiveWatch;
// A custom port means someone runs their own speech server.
let whisper = null;
const packagedPrograms = (name) =>
  app.isPackaged
    ? path.join(process.resourcesPath, name)
    : path.join(
        __dirname,
        "../vendor",
        name,
        (mac ? "mac" : "win") + "-" + process.arch,
      );
function packagedWhisper() {
  if (linux || process.env.PARACHUTE_WHISPER_PORT) return;
  const server = new WhisperServer(packagedPrograms("whisper"), {
    translated: windows && app.runningUnderARM64Translation,
  });
  server.incomplete = !server.available();
  // From source, people may not have built it. An installed app always has it.
  if (server.incomplete && !app.isPackaged) return;
  whisper = server;
  usePackagedWhisper(server);
}
let config = {},
  configPath,
  refreshAppearance,
  shortcut,
  barReady = false,
  startedAtLogin = false;
let activity, activityFiles;
function trackActivity(category, action, signal, run, success) {
  return activity
    ? activity.track(category, action, signal, run, success)
    : run();
}
// Observe the real panel's visibility and disposition, never change its answer.
function approve(proposal, translate, options) {
  options = { ...options, bindFocus: () => bindReviewFocus(proposal) };
  const review = currentReview();
  if (!review) return showApproval(proposal, translate, options);
  return showApproval(proposal, translate, {
    ...options,
    onVisible(visible) {
      if (visible) review.visible = true;
      options.onVisible?.(visible);
    },
    onEnd(why, words) {
      review.end = why;
      options.onEnd?.(why, words);
    },
  });
}
// Called only when the global shortcut was unavailable. For a setting, file
// operation or isolated browser command the destination already belongs to
// main; it never receives OS input through the active window. External input
// needs an exact window both before showing the sheet and after dismissing it.
async function bindReviewFocus(proposal) {
  const { signal, step, batch } = proposal;
  signal.throwIfAborted();
  const local =
    proposal.browser ||
    ["remember", "change mode", "delete workflow"].includes(step.action) ||
    (step.action === "preview" &&
      batch.every((s) =>
        [
          "remember",
          "learn workflow",
          "save workflow",
          "delete workflow",
          "browser click",
          "browser type",
          "browser select",
          "open site",
          "close site",
        ].includes(s.action),
      ));
  if (local) return () => !signal.aborted;
  if (waylandOnly) {
    // Showing the focused sheet blurs the bar, invalidating its compositor
    // token. The minimal driver has no safe way to rebind a pointer target.
    return batch?.every((s) => s.action === "label")
      ? () => !signal.aborted
      : null;
  }
  if (
    driver.gnome ||
    driver.unsupported ||
    (mac && frontApp()?.pid === process.pid) ||
    guard.signal !== signal ||
    guard.concurrent ||
    guard.backgroundWindow ||
    bar.isFocused()
  )
    return null;
  const version = barFocusVersion;
  const keys =
    ["press", "type"].includes(step.action) ||
    batch?.some((s) => ["press", "type"].includes(s.action));
  const read = async () => {
    signal.throwIfAborted();
    const focused = await guard.focused();
    const native = await keyboardTarget(signal, () => signal.throwIfAborted());
    signal.throwIfAborted();
    if (
      (mac && frontApp()?.pid === process.pid) ||
      barFocusVersion !== version ||
      bar.isFocused() ||
      (!focused?.window &&
        !focused?.source &&
        (!native || (mac && native.endsWith(":0"))))
    )
      return null;
    return {
      native,
      window: focused?.window,
      source: focused?.source,
      frame: focused?.frame,
      field: focused?.field,
      screen: shared().id,
    };
  };
  const owner = await read();
  if (!owner || (keys && !owner.field?.id)) return null;
  return async (returning) => {
    // Destroying the focused panel lets the OS restore the previous window.
    // Never force an old target over a window the person chose meanwhile.
    if (returning) await delay(85, undefined, { signal });
    return isDeepStrictEqual(owner, await read());
  };
}
let toBar = (...message) => bar.webContents.send(...message);
const ui = (name, data) => bar && !bar.isDestroyed() && toBar("ui", name, data);
// What the menu says while something happens.
let doingNow = "";
const status = (text) => {
  doingNow = text;
  ui("status", text);
};
// Show how a request ended: “done”, “reply”, “paused”, “missed” or “notice”.
function end(kind, data, speechSession) {
  // On a desktop that Parachute doesn't support, its own dialogs look like the
  // person taking over. Carrying on would only bring back the same dialog.
  if (
    driver.unsupported &&
    !waylandOnly &&
    (kind === "paused" || (kind === "notice" && data.right?.act === "carry"))
  ) {
    kind = "notice";
    data = {
      title: tr("That didn’t work"),
      text: tr("Use GNOME, Hyprland or an X11 session."),
      right: { label: tr("OK"), act: "dismiss" },
    };
  }
  const act =
    kind === "paused" ? "carry" : kind === "notice" && data.right?.act;
  followUp = ["carry", "retry", "listen"].includes(act)
    ? {
        id: ++offerSequence,
        act,
        owner: request,
        epoch,
        provider: provider(),
        voiceSession,
        reviews: reviewCount(),
      }
    : undefined;
  if (request?.parkable)
    request.parkable =
      act === "carry" &&
      !request.inspect &&
      (kind === "paused" || data.title === tr("Paused"))
        ? "paused"
        : false;
  ui("end", {
    kind,
    ...(followUp && { offerId: followUp.id }),
    ...(speechSession === undefined ? {} : { voiceSession: speechSession }),
    ...(kind === "notice" ? { notice: data } : { text: data }),
  });
  // The practice in setup moves on when a request has worked.
  setup?.ended(kind);
}
// Messages reach us translated. Keep the original to tell what went wrong.
const originals = new Map();
const trace = (text, values) => {
  const out = tr(text, values);
  if (originals.size > 200) originals.clear();
  originals.set(out, text);
  return out;
};
// Remember what the words meant when submitted. With numbers on screen,
// even a bare "click" is a numbered selection. Once the badges disappear
// a retry must never turn it into a plain click or a request to the AI.
const agenda = new TaskAgenda();
let followUp,
  offerSequence = 0;
let request,
  acted = false,
  sentWithoutWords = false;
function markRequestSent() {
  if (request) request.possiblySent = true;
  else sentWithoutWords = true;
}
function rememberRequest(text, spokenTurn) {
  followUp = undefined;
  sentWithoutWords = false;
  request = {
    text,
    spokenTurn,
    number: numberCommand(text, numbers.active, config.language),
  };
}
const paused = (message) => ({
  title: tr("Paused"),
  text: message.replace(/^[^·]+· /, ""),
  left: { label: tr("Stop"), act: "dismiss" },
  right: { label: tr("Carry on"), act: "carry" },
});
function problem(message) {
  const original = originals.get(message) || message;
  if (
    original === guideNotice ||
    original === "Preview cancelled." ||
    original ===
      "Parachute can’t verify where input would return. Complete this step yourself."
  ) {
    request = null;
    return end("note", tr(original));
  }
  if (original === lostWindow || original === unsupported) {
    request = undefined;
    return end("note", tr(original));
  }
  if (original === "Action cancelled") {
    if (!answered || answered.why === "stop") return;
    return end("notice", unanswered(answered.why, answered.effect, tr));
  }
  if (original === "Paused · You took control")
    return end("paused", tr("Paused. You took over."));
  if (original === needsFocus && multiple())
    return end(
      "notice",
      paused(
        workScreen.automatic
          ? // It follows the person to that window, on any screen.
            tr("Click the window you want to use, then choose Carry on.")
          : tr(
              "Click the window you want to use on {screen}, then choose Carry on.",
              { screen: screenName() },
            ),
      ),
    );
  // There is nothing to carry on, set up or switch to in local-only mode.
  if (waylandOnly)
    return end("notice", {
      title: tr(
        original.startsWith("Paused · ") ? "Paused" : "That didn’t work",
      ),
      text: original.startsWith("Paused · ")
        ? tr(message).replace(/^[^·]+· /, "")
        : tr(message),
      right: { label: tr("OK"), act: "dismiss" },
    });
  if (original.startsWith("Paused · ") || original === "Cancelled")
    return end("notice", paused(tr(message)));
  end(
    "notice",
    trouble(message, {
      original,
      connection: provider(),
      address: config.customBaseUrl,
      platform: process.platform,
      tr,
    }),
  );
}
const primary = () => screen.getPrimaryDisplay();
const workScreen = new WorkScreen(screen, { x11: driver.x11 });
// The chosen screen by the number and size it has in Settings. The window that
// has focus may be the wrong one, so never name that as a target.
function screenName() {
  const screens = workScreen.options().filter((s) => s.id !== "auto");
  const index = screens.findIndex((s) => s.selected);
  if (index < 0) return tr("Main screen");
  const { main, width, height } = screens[index];
  const name = main
    ? tr("Main screen")
    : tr("Screen {number}", { number: index + 1 });
  return `${name} (${width} × ${height})`;
}
const windowSupported =
  !waylandOnly && !compositor && !(linux && process.env.WAYLAND_DISPLAY);
let candidate;
// The Windows helper leaves on Stop and after ten quiet minutes, and knows no
// window until it has started again. An unknown window can't be chosen, so wait.
async function focusedWindow() {
  const { signal } = guard;
  await guard.access.warm?.(signal);
  return signal.aborted ? null : guard.access.focus();
}
// A shortcut remembers the target before the bar takes focus. Releasing
// the bar to an unexpected window must never grant access to that window.
async function identifyWindow() {
  if (!windowSupported || bar?.isFocused()) return null;
  if (mac) {
    const identity = frontWindow();
    return identity && !identity.endsWith(":0") ? identity : null;
  }
  if (!linux) return frontNow()?.toString();
  return (await focusedWindow())?.window;
}
async function foregroundWindow() {
  try {
    if (!windowSupported || bar?.isFocused()) return null;
    const before = linux ? null : await identifyWindow();
    const focused = await focusedWindow();
    if (!focused?.window || !focused.frame || bar?.isFocused()) return null;
    // A sheet isn't the window they chose, and closes at any moment.
    if (focused.sheet) return null;
    const { frame } = focused;
    if (!linux && (!before || before !== (await identifyWindow()))) return null;
    const pid = mac ? Number(before.split(":")[0]) : undefined;
    if (mac && (!pid || pid === process.pid)) return null;
    const id = mac
      ? require("./controls/window-mac")(pid, frame)
      : linux
        ? focused.source
        : before;
    if (!id) return null;
    const bounds = mac || linux ? frame : screen.screenToDipRect(null, frame);
    const display = screen.getDisplayMatching(bounds);
    if (linux && display.scaleFactor !== 1) return null;
    return {
      id,
      pid,
      frame,
      token: mac ? before : focused.window,
      display: {
        id: "window:" + id + "/" + display.id,
        bounds,
        workArea: display.workArea,
        scaleFactor: display.scaleFactor,
        rotation: display.rotation,
      },
    };
  } catch {
    return null;
  }
}
const windowOnly = new WindowOnly(
  () => config.oneWindow === true,
  foregroundWindow,
  () =>
    desktopCapturer.getSources({
      types: ["window"],
      thumbnailSize: { width: 0, height: 0 },
      fetchWindowIcons: false,
    }),
);
// GNOME uses the portal's screen picker. Hyprland supports one output.
const manyScreens = !linux || driver.x11;
const multiple = () =>
  !windowOnly.active && manyScreens && workScreen.all().length > 1;
// On GNOME the person picks which display to share.
const shared = () => {
  if (windowOnly.active) return windowOnly.display();
  if (!driver.gnome) return workScreen.display();
  const display = portalDisplay(screen.getAllDisplays(), driver.portal.bounds);
  if (!display) throw Error("Can't verify the display selected in GNOME.");
  return display;
};
const apiKey = () => readKey(provider(), config, safeStorage, providerEnv);
const monitorPixels = (display) => {
  // A selected window already has a native frame. It needn't fill a monitor.
  if (windowOnly.active) {
    if (display !== windowOnly.display()) throw Error(lostWindow);
    return windowOnly.pin.frame;
  }
  return driver.monitorPixels(
    screen.dipToScreenRect(null, display.bounds),
    display.scaleFactor,
  );
};
// The shared screen in the units that windows and controls are measured in.
const sharedArea = () => areaOf(shared());
const areaOf = (display) => {
  if (windows) return monitorPixels(display);
  const scale = linux ? display.scaleFactor : 1;
  const { x, y, width, height } = display.bounds;
  return {
    x: x * scale,
    y: y * scale,
    width: width * scale,
    height: height * scale,
  };
};
// On X11, a file manager can draw the empty desktop as one window over every
// display. It says nothing about the one somebody is using.
const coversAll = (frame) =>
  workScreen.all().every((display) => {
    const { x, y, width, height } = areaOf(display);
    return (
      frame.x <= x &&
      frame.y <= y &&
      frame.x + frame.width >= x + width &&
      frame.y + frame.height >= y + height
    );
  });
// Undefined if no window in view has the keyboard. Some window managers park it
// on a dot outside every display when the last window closes.
async function x11Frame() {
  if (!driver.frame) return null;
  const frame = await driver.frame(guard.signal).catch(() => null);
  const inView = ({ x, y, width, height }) =>
    frame.x < x + width &&
    frame.y < y + height &&
    frame.x + frame.width > x &&
    frame.y + frame.height > y;
  if (frame && !workScreen.all().some((display) => inView(areaOf(display))))
    return;
  return frame;
}
// Where the window with the keyboard is. Windows and X11 can say it at once.
// Null on a Mac, where another way of asking also names the box with the keys.
// The desktop itself is on every screen, so it's on the shared one too.
async function windowFrame() {
  if (linux) {
    const frame = await x11Frame();
    // Without a window in view, keys can't reach one on another screen.
    const none = frame === undefined || (frame && coversAll(frame));
    return none ? sharedArea() : frame;
  }
  if (!windows) return null;
  const window = driver.active();
  if (driver.desktop?.(window)) return sharedArea();
  return driver.frameOf?.(window) ?? null;
}
// The window of the app in front that is on top, for a Mac app that doesn't say
// which one has the keyboard. Undefined if the app shows no window at all.
function topFrame() {
  if (!mac) return null;
  const pid = frontApp()?.pid;
  if (!pid || pid === process.pid) return null;
  try {
    const list = require("./controls/window-mac").windows(pid);
    return list && list[0]?.frame;
  } catch {
    return null;
  }
}
const guard = new Guard({
  access: platformAccess(),
  scope: windowOnly,
  scrollChanged: scrollCheck(nativeImage),
  lag: windows ? pictureLag : 0,
  barWas: () =>
    performance.now() - visibility.left < 1000
      ? coverage(bar.getBounds(), shared())
      : null,
  multiple,
  oneStep: () => provider() === "here",
  area: sharedArea,
  windowFrame,
  windowAt: () => driver.windowAt?.(guard.signal).catch(() => null),
  // Without any window in view, keys can't reach one on another screen.
  anyFrame: () => {
    const frame = topFrame();
    return frame === undefined ? sharedArea() : frame;
  },
  // GNOME can't count clicks, but it tells when somebody else presses a key or
  // a button, and that ends the request. A click elsewhere moves the mouse too.
  // X11 tells how long ago anyone used either of them. Hyprland doesn't.
  untouched: async (since) => {
    if (driver.x11) return unusedSince(since, guard.signal);
    if (!driver.gnome) return false;
    sawPointer(await cursor());
    return !driver.typing() && mouseMoved < since;
  },
  // Whether they surely pressed something since, and didn't just move the mouse.
  pressed: async (since) => {
    if (!driver.x11 || !parked) return false;
    const quiet = await unusedSince(since, guard.signal, { patient: false });
    return quiet === false && samePlace(await cursor(), parked);
  },
  bounds: () => {
    if (
      compositor ||
      (mac && !systemPreferences.isTrustedAccessibilityClient(false))
    )
      return null;
    if (windowOnly.active) return windowOnly.pin?.frame ?? null;
    const display = shared();
    if (mac) return display.bounds;
    if (linux && display.scaleFactor !== 1) return null;
    return linux ? display.bounds : monitorPixels(display);
  },
  showLabel: (step, center, verify) =>
    mode() === "dry-run"
      ? withMode(
          [step],
          async () => {
            await verify();
            mark(step, center);
          },
          { desktop: true, bind: bindPreview },
        )
      : mark(step, center),
  read: () => media("frame"),
  // Without an ID, nobody knows whether it's a terminal or a chat.
  front: () => {
    const app = frontApp();
    return app?.id ? app : null;
  },
  approve: async (proposal) => {
    const waitInput =
      !proposal.batch &&
      proposal.signal === guard.signal &&
      guard.observation?.waitInput;
    let pressed = 0,
      panelKeys = 0,
      focusedReview = false,
      clicked = false,
      touched = false;
    const spoken =
      !proposal.batch &&
      proposal.step.action !== "change mode" &&
      (await canHearAnswer(proposal.signal));
    const globalKeys = waylandOnly
      ? false
      : driver.approvalKeys
        ? await driver.approvalKeys(proposal.signal).catch(() => false)
        : !driver.gnome;
    if (proposal.signal.aborted) return false;
    const front = mac ? keepFront({ read: frontApp, delay }) : null;
    let allowed;
    try {
      if (waitInput) await waitInput();
      allowed = await approve(proposal, tr, {
        locale,
        display: proposal.panelDisplay ?? shared(),
        anchor:
          proposal.panelDisplay ||
          driver.gnome ||
          !workScreen.automatic ||
          (multiple() && barDisplay().id !== shared().id)
            ? undefined
            : layout.anchor(),
        globalKeys,
        onFocusedReview: () => {
          focusedReview = true;
        },
        listen: spoken ? listenForAnswer : undefined,
        onEnd: (why) => {
          if (why !== "allow") {
            agenda.clear();
            if (request) request.parkable = false;
          }
          answered = { why, effect: proposal.kind };
        },
        onStop: () => stop(),
        onVisible: (visible) => {
          ui("review", visible);
          visibility.review(visible);
        },
        onClick: (allow) => {
          touched = true;
          clicked = allow;
        },
        onShortcut: () => {
          pressed++;
        },
        onPanelKey: () => {
          panelKeys++;
        },
      });
      // Only a click in the question moves the keyboard. After a timeout the
      // person may be typing in the bar.
      // Clicking its text brings Parachute forward too, whatever answers it.
      const forward = () => !bar.isFocused() && frontApp()?.pid === process.pid;
      if (front && !focusedReview && (touched || forward())) {
        await front.restore(proposal.signal);
        // The bar couldn't hide again while it had the keyboard.
        visibility.review(false);
      }
    } finally {
      // Also when the question couldn't be shown.
      front?.stop();
    }
    if (
      allowed &&
      pressed &&
      driver.waitForApprovalRelease &&
      !proposal.panelDisplay
    )
      await waitKeys(driver.waitForApprovalRelease, {
        signal: proposal.signal,
      });
    // The click on Allow belongs to the review. Subsequent input still pauses.
    if (
      allowed &&
      driver.gnome &&
      !proposal.signal.aborted &&
      (!proposal.panelDisplay || driver.ready())
    )
      await driver.reviewed();
    const decision = allowed === true && {
      clicks: +clicked,
      strokes: pressed + panelKeys,
    };
    // Only the separate trusted panel knows which events answered it. Never
    // reset a wait's counters to whatever happened while the question was open.
    if (decision && waitInput) await waitInput(decision);
    return decision;
  },
  clicks: () => driver.clicks?.(),
  strokes: () => driver.strokes?.(),
  inFront: frontNow,
  reviewMode,
  patchMatches,
  leftText,
  smallChange,
  movement,
});
function reviewMode() {
  return reviewLevel(config);
}
const mode = () => controlMode(config.controlMode);
// Non-desktop commands use the same policy. `run` is the only place that may
// commit. Neither the command bar nor a model ever sees a decision or grant.
function withMode(
  steps,
  run,
  {
    signal = guard.signal,
    bind,
    check,
    desktop = false,
    workflow = false,
  } = {},
) {
  const hands = mode() === "dry-run" && guard.hands();
  const target =
    guard.capture?.goal?.item ??
    (guard.observation?.exact && guard.observation.map?.[0]);
  return enforceMode(steps, run, {
    mode,
    signal,
    bind,
    check,
    ask: async (batch) => {
      const decision = await guard.approve({
        step: { action: "preview" },
        batch,
        workflow,
        control:
          desktop && batch.length === 1 && batch[0].action === "click" && target
            ? { name: target.name, number: target.number }
            : undefined,
        signal,
        hand: true,
        panelDisplay: desktop ? undefined : primary(),
      });
      signal.throwIfAborted();
      if (decision) {
        const now = guard.hands();
        if (
          ["clicks", "strokes"].some(
            (k) => hands[k] != null && now[k] - hands[k] > decision[k],
          )
        )
          throw Error("Paused · You took control");
      }
      return decision;
    },
  });
}
async function chooseMode(value) {
  if (!validMode(value)) throw Error("That setting couldn’t be changed.");
  const from = mode();
  if (increasesControl(from, value) && !bar.isVisible())
    throw Error("That setting couldn’t be changed.");
  // Also invalidate a pending request to upgrade when Guide is chosen again.
  request = null;
  stop();
  if (from === value) return settings();
  if (increasesControl(from, value)) {
    const { signal } = guard;
    watchEscape();
    try {
      const yes = await guard.approve({
        step: { action: "change mode" },
        mode: value,
        hand: true,
        signal,
        panelDisplay: primary(),
      });
      if (!yes || signal.aborted || from !== mode())
        throw Error("That setting couldn’t be changed.");
    } finally {
      if (!signal.aborted) globalShortcut.unregister("Escape");
    }
  }
  return change("controlMode", value);
}
// The answer to a question is always recognized on this computer. Without a
// speech server here, people click or use the keys. It never goes to an AI.
let answer, answered;
async function canHearAnswer(signal) {
  if (!voice || !whisperLanguage(config.language)) return false;
  return Promise.race([
    ready("whisper", fetch, signal).then(
      () => true,
      () => false,
    ),
    delay(600).then(() => false),
  ]);
}
function listenForAnswer({ words, answer: reply, level }) {
  const language = languageCode(config.language);
  const heard = new Answer({
    rate: live?.rate || 24000,
    words,
    level,
    answer: reply,
    transcribe: (audio, signal, clip) =>
      transcribe(audio, fetch, signal, language, tr, clip),
  });
  answer = heard;
  return {
    close() {
      heard.close();
      if (answer === heard) answer = null;
    },
  };
}
const numbers = new Numbers({
  guard,
  size: () => shared().bounds,
  show: (points) => mark({ action: "numbers", points }),
  hide: clearOverlay,
  click: (step) => act([step]),
  expire: () => {
    if (!busy && !voice && readingSession === undefined)
      globalShortcut.unregister("Escape");
    if (!busy) end("note", tr("Numbers hidden."));
  },
});
let numberedEpoch;
async function navigate(command) {
  shortcuts.reset();
  if (command === "show" && voice && !live?.speech?.recognize)
    return tr("Stop live sharing before showing numbers.");
  const token = (numberedEpoch = epoch);
  try {
    await followScreen();
    if (token !== epoch) throw Error("Cancelled");
    if (command === "show" || Number.isInteger(command)) visibility.park();
    if (command === "show" || command === "hide") {
      const step = { action: command === "show" ? "numbers" : "hide numbers" };
      return tr(
        await withMode([step], () => numbers.run(command), {
          desktop: true,
          bind: bindPreview,
        }),
      );
    }
    if (Number.isInteger(command) && command > 0 && mode() === "guide") {
      numbers.clear();
      throw Error(guideNotice);
    }
    return tr(await numbers.run(command));
  } finally {
    if (numberedEpoch === token) numberedEpoch = undefined;
  }
}
const permissionState = () =>
  permissions(
    process.platform,
    systemPreferences,
    driver.hypr,
    undefined,
    undefined,
    driver.gnome,
  );
const login = new Login({ app });
const updates = new Updates({
  tr,
  app,
  shell,
  // The bar asks, so the answer is one of its two buttons.
  ask: async ({ title, text, action }) => {
    await show({ listen: false });
    if (!bar || bar.isDestroyed()) return false;
    confirmUpdate?.(false);
    return new Promise((resolve) => {
      confirmUpdate = resolve;
      end("notice", {
        updateRequest: ++updateSequence,
        title,
        text,
        ...(action && { left: { label: tr("Later"), act: "dismiss" } }),
        right: action
          ? { label: action, act: "update" }
          : { label: tr("OK"), act: "dismiss" },
      });
    });
  },
  progress: (text) => {
    updateProgress = text;
    refreshSettings();
  },
});
let updateProgress = "";
// An earlier version asked before every step. Explain the change once.
let quietOpen = false;
function tellNews() {
  if (waylandOnly || !config.onboarded || setup?.active) return;
  // They’ve read enough when setup closes. It waits for the next time.
  if (quietOpen) return void (quietOpen = false);
  if (config.asksLess === false)
    return ui("offer", {
      title: tr("Parachute asks less now"),
      text: tr(
        "It checks with you only when it matters, like before paying or deleting. You can go back to approving every step.",
      ),
      seen: "asks:seen",
      left: { label: tr("Change"), act: "settings", page: "ask" },
      right: { label: tr("OK"), act: "dismiss" },
    });
}
function checkForUpdates() {
  return updates.check(true);
}
function write(next) {
  // A full disk or a power cut must not cost anyone their keys or approvals.
  saveFile(configPath, JSON.stringify(next));
  config = next;
}
// The text of a setting's window never decides more than that setting.
function change(name, value) {
  if (manyScreens && !windowOnly.active && name === "workScreen") {
    workScreen.choose(value);
    // Discard the old stream, pending shares, context and any Carry on.
    stop();
    request = undefined;
    refreshSettings();
    return settings();
  }
  const next = setOption(config, name, value);
  const explicitTheme =
    name === "appearance" &&
    value !== "system" &&
    value !== appearance(config.appearance);
  if (name === "autoListen" && value && config.voice === false)
    throw Error("Turn on Voice first.");
  write(next);
  if (name === "activityHistory") activity?.invalidate();
  if (name === "oneWindow" || name === "shareControls") request = undefined;
  if (name === "show") applyPresence();
  if (name === "appearance" || name === "pauseMotion") refreshAppearance();
  if (name === "sound" && !value) ui("quietAppearance");
  // These shape a session, so the next request starts a new one.
  if (
    [
      "language",
      "preferences",
      "speed",
      "localVoice",
      "voice",
      "shareControls",
      "oneWindow",
    ].includes(name)
  )
    stop();
  refreshSettings();
  const saved = settings();
  // Only the initiating Settings action gets a cue, not prefs broadcasts,
  // startup, System changes or a repeat click on the selected segment.
  if (
    explicitTheme &&
    permitAppearanceCue({
      bar,
      sound: saved.sound,
      voice,
      busy,
      waiting,
      trial: setup?.trial,
      review: reviewing(),
      browserOpen: browser.isOpen(),
    })
  )
    saved.appearanceCue = value;
  return saved;
}
function settings() {
  if (waylandOnly)
    return {
      wayland: true,
      controlMode: mode(),
      locale,
      platform: process.platform,
      language: languageCode(config.language),
      languages: languageCatalog(),
    };
  // A broken autostart path must not stop the rest of Settings from loading.
  const loginStatus = login.status();
  const connection = provider();
  return {
    version: app.getVersion(),
    controlMode: mode(),
    updateProgress,
    activityHistory: config.activityHistory === true,
    provider: connection,
    configured: configured(),
    model: modelSettings(config, providerEnv)[connection] || chosen,
    models: modelSettings(config, providerEnv),
    locale,
    credentials: credentials(config, providerEnv),
    customBaseUrl: config.customBaseUrl || "",
    // Who turns speech into text: this computer or the AI itself.
    hears: hearsDirectly() ? "ai" : "here",
    ...chatHearing(),
    language: languageCode(config.language),
    languages: languageCatalog(),
    preferences: config.preferences || "",
    slow: !!config.slow,
    reviewMode: reviewMode(),
    shareControls: namesShared(),
    // Only these desktops can name their buttons, and not every AI gets them.
    controlNames: !driver.hypr && !driver.gnome && sharesNames(connection),
    pointerMode: pointerMode(config.pointerMode),
    speed: config.speed || "",
    shortcut,
    shortcutKeys: labels(shortcut),
    shortcutFixed: !!driver.gnome,
    show: config.show || "both",
    appearance: appearance(config.appearance),
    pauseMotion: config.pauseMotion === true,
    sound: config.sound !== false,
    spokenAnswers: config.spokenAnswers === true,
    screens: manyScreens && !windowOnly.active ? workScreen.options() : [],
    oneWindow: windowOnly.active,
    windowSupported,
    startAtLogin: loginStatus.enabled,
    startAtLoginAvailable: loginStatus.available,
    startAtLoginError: loginStatus.error,
    startedAtLogin,
    voice: config.voice !== false,
    autoListen: automaticVoiceAllowed(),
    packagedVoice: !!whisper,
    onboarded: !!config.onboarded,
    setupStep: config.setupStep || "",
    platform: process.platform,
    hypr: !!driver.hypr,
    gnome: !!driver.gnome,
    permissions: permissionState(),
  };
}
function hearsDirectly() {
  const id = provider();
  return (
    isLive(id) ||
    (id === "openrouter" && !!config.routerAudio) ||
    (id === "chatgpt" && !config.localVoice)
  );
}
// Not every ChatGPT model takes sound. `deaf` says that the chosen one can't,
// or null until ChatGPT was asked. Text from this computer works with all.
function chatHearing() {
  const model = modelSettings(config, providerEnv).chatgpt || chosen;
  const matters =
    provider() === "chatgpt" && !config.localVoice && configured();
  return {
    deaf: matters && (chatEars.has(model) ? !chatEars.get(model) : null),
    hearers: [...chatEars.keys()].filter((id) => chatEars.get(id)),
  };
}
function refreshSettings() {
  if (waylandOnly) return;
  const data = settings();
  ui("prefs", data);
  setup?.send("prefs", data);
}
// Handlers answer only Parachute's own bar and setup window, never a frame
// inside them.
const fromBar = (event) =>
  bar &&
  !bar.isDestroyed() &&
  event.sender === bar.webContents &&
  event.senderFrame === bar.webContents.mainFrame;
const ours = (event) => setup?.owns(event) || fromBar(event);
function handle(name, fn) {
  setupHandler(name, (event, ...args) => {
    if (!ours(event)) throw Error("Unknown window.");
    return fn(...args);
  });
}
setupHandler("set", (event, name, value, before) => {
  if (
    (!fromBar(event) &&
      (!setup?.owns(event) || !["voice", "localVoice"].includes(name))) ||
    (["preferences", "activityHistory"].includes(name) &&
      (!bar.isFocused() || !bar.isVisible())) ||
    (name === "activityHistory" && (busy || voice || reviewing())) ||
    (name === "oneWindow" && value && !windowSupported)
  )
    throw Error("That setting couldn’t be changed.");
  if (name === "preferences" && before !== (config.preferences ?? ""))
    throw Error("Instructions changed. Reopen Instructions before saving.");
  if (name === "controlMode") return chooseMode(value);
  return change(name, value);
});
setupHandler("activity", (event, ...args) => {
  if (
    !fromBar(event) ||
    !bar.isVisible() ||
    busy ||
    voice ||
    reviewing() ||
    args.length !== 1 ||
    !activity
  )
    throw Error("Activity is unavailable.");
  const [op] = args;
  if (op === "list") return { rows: activity.list(), missed: activity.missed };
  if (!bar.isFocused()) throw Error("Activity is unavailable.");
  const files = (activityFiles ??= nativeActivityFiles(
    activity,
    () => bar,
    () => locale,
    () =>
      !bar?.isDestroyed() &&
      bar?.isVisible() &&
      !busy &&
      !voice &&
      !reviewing(),
    (format) => {
      const cue = permitAppearanceCue({
        bar,
        sound: config.sound !== false,
        busy,
        voice,
        waiting,
        trial: setup?.trial,
        review: reviewing(),
        browserOpen: browser.isOpen(),
      });
      ui("activityExport", { format, cue });
    },
  ));
  return files.request(op).then((status) => ({ status }));
});
handle("account", (login) => account(login === true));
setupHandler("checkUpdates", (event) => {
  if (fromBar(event)) return checkForUpdates();
});
handle("startAtLogin", (enabled) => {
  if (typeof enabled !== "boolean") throw Error("Choose on or off.");
  login.set(enabled);
  refreshSettings();
  return settings();
});
handle("openLink", (address) => {
  const url = URL.parse(address);
  if (url?.protocol !== "https:" || url.username || url.password)
    throw Error("Parachute only opens secure web addresses.");
  return shell.openExternal(url.href);
});
// Setup is a window of its own to read and type in. Don't listen meanwhile.
function openSetup(step) {
  if (voice || busy || readingSession !== undefined) stop();
  return setup.open(step, bar);
}
handle("openSetup", openSetup);
// Setup reports where it is. Once somebody reaches the practice, Parachute is
// ready to use, so closing the window there doesn't start it over next time.
const onboard = (next) => ({
  ...next,
  onboarded: true,
  reviewMode: next.reviewMode || reviewMode(),
});
function remember(step) {
  const next = setOption(config, "setupStep", step);
  write(["practice", "ready"].includes(step) ? onboard(next) : next);
  presence?.refresh();
}
handle("setup", async (action, value) => {
  if (action === "begin") return setup.begin();
  if (action === "checkWhisper" && linux && !waylandOnly) return whisperReady();
  if (action === "card") return setup.card;
  if (action === "helperKind") return setup.kind;
  if (action === "helper" && ["ctl", "scr"].includes(value))
    return setup.showHelper(value);
  if (action === "listen") {
    if (!whisperLanguage(config.language)) throw Error("Typing only.");
    return setup.startTrial(
      (signal) => ready("whisper", fetch, signal),
      (trialId) => {
        bar.showInactive();
        ui("listen", trialId);
      },
    );
  }
  if (action === "quiet") return setup.stopTrial();
  if (action === "showBar") return show();
  if (action === "finish") {
    const next = onboard(config);
    delete next.setupStep;
    write(next);
    setup.close();
    refreshSettings();
    quietOpen = true;
    return show();
  }
});
// ChatGPT's own sign-in program. People who already have one keep it, and
// Parachute uses its own copy instead if theirs doesn't start or is too old.
handle("connector", async () => {
  const { works, outdated } = await codex.inspect();
  if (works && !outdated) return;
  let last = 0;
  await installConnector({
    progress: (done, total) => {
      if (done < total && Date.now() - last < 150) return;
      last = Date.now();
      setup.send("connector", { done, total });
    },
  }).catch((error) => {
    // An older Codex can still have a model that works.
    if (works) return;
    throw Error(
      {
        space: "There isn’t enough free space for the ChatGPT connector.",
        changed:
          "The ChatGPT connector didn’t arrive intact, so Parachute threw it away. Try again.",
        certificate:
          "Parachute couldn’t verify the server’s certificate. Check this computer’s clock, or ask whoever runs your network.",
      }[error.kind] ||
        "The ChatGPT connector couldn’t be downloaded. Check your internet connection.",
    );
  });
});
// Models that somebody already runs on this computer for OpenCode. Reading
// the list contacts nothing: a server is only asked once they choose one.
handle("localModels", () => localModels());
handle("onDevice", async (action) => {
  if (action === "download") onDevice.download();
  else if (action === "cancel") await onDevice.cancel();
  return onDevice.state();
});
handle("shortcut", async (action, value) => {
  if (action === "record") return hotkey.pause();
  let result;
  if (action === "cancel") hotkey.resume();
  else if (action === "change") {
    result = await hotkey.change(value, (next) => {
      if (next !== config.shortcut) write({ ...config, shortcut: next });
    });
  } else return;
  // A failed change or cancellation may also lose the original registration.
  if (shortcut !== hotkey.current) {
    shortcut = hotkey.current;
    refreshSettings();
  }
  return result?.error ? { ...result, keys: labels(value) } : result;
});
// Connect only after the service accepted the key. Until then, the AI that
// worked before stays in place. Only the latest choice can replace it.
let connectionRequest = 0;
setupHandler("connect", async (event, choice) => {
  const barRequest = fromBar(event);
  const ownsRequest = () =>
    barRequest ? fromBar(event) : setup?.owns(event, [setup.window]);
  if (!ownsRequest()) throw Error("Unknown window.");
  const visit = setup?.visit;
  if (!barRequest && !visit) return null;
  const request = ++connectionRequest;
  const current = () =>
    request === connectionRequest &&
    ownsRequest() &&
    (barRequest || visit === setup.visit);
  const { connection, model, key = "", address } = choice || {};
  if (typeof key !== "string" || typeof model !== "string")
    throw Error("Choose a model first.");
  const same = connection === config.provider;
  const prepare = () =>
    saveConfig(
      config,
      {
        ...config,
        provider: connection,
        model,
        key: key.trim(),
        baseUrl: address ?? config.customBaseUrl,
        preferences: config.preferences || "",
        reviewMode: reviewMode(),
        shareControls: same ? config.shareControls : false,
      },
      safeStorage,
      providerEnv,
    );
  // Check the form first, so a key is only ever sent to its own service.
  const original = config;
  let next = prepare();
  const secret = readKey(connection, next, safeStorage, providerEnv);
  // Setup chooses from the signed-in catalog. A ChatGPT shortcut in
  // Settings can name a model this account doesn't offer.
  const checkModel = same && connection === "chatgpt";
  // Setup already checked its choice. Settings lists can include untested
  // IDs, so check the newly chosen model before replacing the working one.
  const checkServerModel =
    connection === "custom" &&
    address === undefined &&
    (localServer(next.customBaseUrl) || isCollectivIQ(next.customBaseUrl)) &&
    model !== config.models?.custom;
  if (
    checkModel ||
    checkServerModel ||
    (connection === "anthropic" && model !== config.models?.anthropic) ||
    (slots[connection] && connection !== "custom" && (key || !same))
  ) {
    try {
      if (checkModel) {
        const available = await account(false);
        if (!available.some((m) => m.id === model))
          throw Error(
            (await codex.inspect()).outdated
              ? "This model needs a newer ChatGPT connector. Press Switch, then ChatGPT, and Parachute adds it."
              : "Select an available ChatGPT vision model in Settings.",
          );
      } else if (checkServerModel) {
        const { models } = await inspectServer(
          next.customBaseUrl,
          secret,
          fetch,
          model,
        );
        if (models[0]?.id !== model || !models[0].sees)
          throw Error(tr("Can’t see pictures, so it can’t help on screen."));
      } else await checkKey(connection, model, secret);
    } catch (error) {
      if (!current()) return null;
      throw error.text ? Error(tr(error.text, error.values)) : error;
    }
    if (!current()) return null;
    // Keep settings and setup progress saved during the check.
    if (config !== original) next = prepare();
  }
  // A new AI never inherits permission to be sent sound as soon as the
  // bar opens. A “no” to listening stays a no.
  if (!same && next.autoListen) delete next.autoListen;
  // Speech stays here whenever Parachute brings its own speech server.
  next.routerAudio =
    connection === "openrouter" &&
    !whisper &&
    !!routerList?.find((m) => m.id === model)?.audio;
  next.onboarded = !!config.onboarded;
  const before = reviewMode();
  write(next);
  chosen = "";
  stop();
  refreshSettings();
  // “Never ask” was a choice for the AI they had. Say that it ended.
  if (next.reviewMode !== before)
    end("notice", {
      title: tr("Parachute asks again"),
      text: tr(
        "You switched AI, so it checks with you before anything that matters.",
      ),
      left: { label: tr("Change"), act: "settings", page: "ask" },
      right: { label: tr("OK"), act: "dismiss" },
    });
  return settings();
});
handle("forgetKey", () => {
  const slot = slots[provider()];
  if (!slot) return settings();
  connectionRequest++;
  const next = forgetKey(config, slot);
  if (next.autoListen) delete next.autoListen;
  write(next);
  stop();
  refreshSettings();
  return settings();
});
handle("inspectServer", (address, key, name) =>
  inspectServer(
    address,
    typeof key === "string" && key ? key.trim() : readSavedServerKey(address),
    fetch,
    name,
  ).catch((error) => {
    throw error.text ? Error(tr(error.text, error.values)) : error;
  }),
);
// A saved key belongs to one address and is never sent to another.
function readSavedServerKey(address) {
  const next = { ...config, customBaseUrl: normalizeBaseUrl(address) };
  return readKey("custom", next, safeStorage, providerEnv) || "";
}
let routerList;
// Everything the current service offers, for people who want another model.
handle("models", async () => {
  const id = provider();
  const list = {
    anthropic: () =>
      anthropicModels(readKey("anthropic", config, safeStorage, providerEnv)),
    openrouter: async () => (routerList = await catalog()),
    trustedrouter: trustedRouterModels,
    vercel: gatewayModels,
    deepseek: async () =>
      deepseekModels(readKey("deepseek", config, safeStorage, providerEnv)),
    chatgpt: () => account(false),
    ollama: async () =>
      (await discover("ollama", fetch, false)).models.map((id) => ({ id })),
    custom: async () =>
      (
        await inspectServer(
          config.customBaseUrl,
          readSavedServerKey(config.customBaseUrl),
        )
      ).models.filter((m) => m.sees !== false && !m.busy),
  }[id];
  return list ? (await list()).map((m) => ({ id: m.id })) : [];
});
const openMicrophone = () =>
  shell.openExternal(
    windows
      ? "ms-settings:privacy-microphone"
      : "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
  );
const microphoneOff = () =>
  ["settings", "restricted"].includes(permissionState().mic);
const oldAccess =
  mac && app.isPackaged
    ? new OldAccess(path.join(process.resourcesPath, "../Info.plist"))
    : null;
handle("permissions", async (action) => {
  // Only for something that's off, and only after a press on its button.
  const off = { input: "allow", screen: "allow", mic: "settings" }[action];
  const cleared =
    off && oldAccess && permissionState()[action] === off
      ? await oldAccess.clear(action)
      : false;
  if (action === "input" && mac) {
    systemPreferences.isTrustedAccessibilityClient(true);
    if (!systemPreferences.isTrustedAccessibilityClient(false))
      shell.openExternal(
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
      );
  }
  // GNOME grants input and screen access through the same portal.
  if (driver.gnome && (action === "input" || action === "screen"))
    await testSharing();
  if (action === "screen" && linux && !driver.gnome) {
    if ((!driver.hypr && !driver.x11) || windowOnly.active || !canCheck())
      throw Error("Stop the current task and check again.");
    checkingComputer = true;
    const { signal } = guard;
    try {
      if (!(await testFrame(signal)))
        throw Error("Parachute couldn’t see the screen.");
      signal.throwIfAborted();
    } finally {
      checkingComputer = false;
    }
  }
  if (action === "screen" && mac)
    shell.openExternal(
      "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
    );
  // Ask with the system's own prompt. A “no” comes back as the new state.
  if (action === "askMic" && mac)
    await requestMicrophone(systemPreferences, null).catch(() => {});
  if (action === "mic" && mac)
    // With the old entry gone, macOS can ask again in its own window.
    await requestMicrophone(
      systemPreferences,
      cleared && permissionState().mic === "allow" ? null : openMicrophone,
    ).catch(() => {});
  if (action === "mic" && windows) openMicrophone();
  if (action === "help" && linux)
    shell.openExternal(
      "https://github.com/stefanoromang/parachute/blob/main/docs/linux.md",
    );
  return permissionState();
});
// Both setup and Computer check discard the picture locally. Hyprland
// needs no stream. Release Electron's stream even if decoding fails.
let checkingComputer = false;
function canCheck() {
  return (
    !busy &&
    !voice &&
    !reviewing() &&
    !checkingComputer &&
    !numbers.active &&
    !setup?.trial
  );
}
async function testFrame(signal) {
  if (driver.hypr) {
    await capture(signal);
    return true;
  }
  const token = epoch;
  try {
    const frame = await media("frame");
    signal.throwIfAborted();
    return !nativeImage.createFromDataURL(frame).isEmpty();
  } finally {
    if (token === epoch && !busy && !voice) releaseScreen();
  }
}
// Only the bar can request the full report.
setupHandler("testAccess", async (event) => {
  if (!fromBar(event) || !canCheck())
    throw Error("Stop the current task and check again.");
  const { signal } = guard;
  // Without a chosen screen, any of them will do. Take the one with the pointer.
  if (multiple() && workScreen.automatic) workOn(pointerDisplay());
  checkingComputer = true;
  let portalMonitor, portalPointer;
  try {
    const report = await computerCheck({
      signal,
      permissions: permissionState(),
      restricted: windowOnly.active,
      capture: async () => {
        if (driver.gnome) {
          await testSharing(async () => {
            // These facts disappear when we release the portal. Either
            // check can fail without discarding a successful test image.
            const { bounds } = driver.portal;
            portalMonitor = portalDisplay(screen.getAllDisplays(), bounds);
            portalPointer = portalPoint(
              await driver.cursor().catch(() => null),
              bounds,
              portalMonitor,
            );
          });
          return true;
        }
        return testFrame(signal);
      },
      display: () =>
        windowOnly.active || driver.hypr
          ? primary()
          : driver.gnome
            ? portalMonitor
            : shared(),
      focus: compositor
        ? undefined
        : () =>
            mac
              ? frontWindow()?.match(/:[1-9]\d*$/)
              : linux
                ? driver.keyboardTarget?.(signal)
                : driver.active?.(),
      pointer: driver.gnome ? () => portalPointer : cursor,
      voice:
        config.voice === false ? "off" : hearsDirectly() ? "remote" : "local",
      speech: async () => {
        await ready("whisper", fetch, signal);
        return true;
      },
    });
    signal.throwIfAborted();
    refreshSettings();
    return report;
  } finally {
    checkingComputer = false;
  }
});
const layout = new BarBounds();
const trimBar = () => {
  if (!windows || !layout.last) return;
  const { scaleFactor } = screen.getDisplayMatching(bar.getBounds());
  trim(bar, layout.last, scaleFactor, driver.resize);
};
function position(size) {
  const bounds = bar.getBounds();
  const next = layout.fit(screen, bounds, size);
  if (Object.keys(next).some((key) => next[key] !== bounds[key])) {
    bar.setBounds(next);
    trimBar();
  }
  // macOS draws the shadow from the shape of the window's contents.
  if (mac) bar.invalidateShadow();
}
// The icon, the shortcut and a second launch all lead here.
function open() {
  if (waylandOnly || config.onboarded) return show();
  if (setup.active) return setup.returnToWindow();
  return setup.open(config.setupStep || "welcome");
}
// What the menu says. Trouble comes first, with the way to fix it.
function presenceState() {
  const state = {
    tr,
    keys: labels(shortcut),
    busy: busy || readingSession !== undefined || reviewing(),
    listening: waylandOnly || config.voice === false ? undefined : voice,
    updates: !waylandOnly,
    settings: !waylandOnly,
    text: tr("Ready"),
  };
  if (waylandOnly) return state;
  const off = (text, label, id) =>
    Object.assign(state, { kind: "warn", text: tr(text), fix: { id, label } });
  const { mic, input, screen } = permissionState();
  if (reviewing())
    Object.assign(state, { kind: "warn", text: tr("Waiting for you") });
  else if (readingSession !== undefined)
    Object.assign(state, { kind: "busy", text: tr("Reading answer") });
  else if (busy)
    Object.assign(state, { kind: "busy", text: doingNow || tr("Working") });
  else if (voice) Object.assign(state, { kind: "busy", text: tr("Listening") });
  else if (!config.onboarded)
    off("Setup isn’t finished", tr("Finish setup"), "setup");
  else if (config.voice !== false && ["settings", "restricted"].includes(mic)) {
    off("Microphone is off", tr("Turn on microphone"), "mic");
    state.listening = undefined;
  } else if (mac && (input !== "ready" || screen !== "ready"))
    off("Some access is off", tr("Turn on access"), "access");
  return state;
}
function applyPresence() {
  presence.apply(config.show || "both");
}
function choose(id) {
  if (id === "stop") return stop();
  if (id === "quit") return app.quit();
  if (id === "updates") return checkForUpdates();
  if (id === "setup") return open();
  if (id === "access") return setup.open("access");
  if (id === "mic") return openMicrophone();
  if (id === "show") return open();
  // Settings has boxes to type in, such as for a key. While Parachute listens,
  // the bar would give the keyboard back to another app at the first sound.
  if (id === "settings" && (voice || readingSession !== undefined)) stop();
  show({ listen: false });
  if (id === "listen") ui("listen");
  if (id === "settings") ui("open", "main");
}
// Opening the bar starts listening. Coming back to one that was only out of
// the way, or opening it for something else, doesn't.
async function show({ listen = true } = {}) {
  if (!bar || bar.isDestroyed()) return;
  const opened =
    listen && !bar.isVisible() && !visibility?.parked && !setup?.active;
  const away = !bar.isVisible() && !visibility?.parked;
  visibility?.cancelFocus?.();
  if (visibility) visibility.parked = false;
  if (!bar.isFocused()) {
    candidate = undefined;
    if (windowOnly.active && windowSupported && !busy) {
      const token = epoch;
      // On Windows the UI Automation token includes process start time.
      // A recycled handle alone cannot authorize a new selection, and neither
      // can a window that came to the front in the meantime.
      const intended = await (
        windows
          ? foregroundWindow().then((window) => window?.token)
          : identifyWindow()
      ).catch(() => null);
      // They may have pressed the shortcut again, and the bar is already open.
      if (bar.isDestroyed() || token !== epoch || bar.isFocused()) return;
      candidate = intended;
    }
    if (waylandOnly) {
      if (busy) stop();
      const { signal } = guard;
      const target = await wayland.target(signal).catch((error) => ({ error }));
      if (signal.aborted || bar.isDestroyed()) return;
      previous = target;
    } else noteWindow();
  }
  // With one display there's nothing to find out, so it shows at once.
  if (away && manyScreens && workScreen.all().length > 1) await bringBar();
  if (bar.isDestroyed()) return;
  // Hyprland gives the keyboard to a window that appears, not to one that asks.
  if (driver.hypr && bar.isVisible() && !bar.isFocused()) bar.hide();
  bar.show();
  bar.focus();
  guard.access.warm?.();
  ui("focus");
  if (waylandOnly && previous?.error) problem(previous.error.message);
  tellNews();
  if (opened && !busy && !voice && !windowOnly.active) {
    // The microphone's switch can have changed since the bar was last open.
    if (windows) refreshSettings();
    ui("opened");
  }
}
// The app that gets the keyboard back on a Mac.
const lastApp =
  mac &&
  new LastApp({
    read: frontApp,
    top: () => require("./controls/window-mac").topApp(process.pid),
    delay,
  });
// Without this, the keyboard stays with Parachute after somebody clicked the bar.
function hideBar(restoreFocus = true) {
  // Only a deliberate hide declines the open notice. Capture also hides the bar temporarily.
  if (confirmUpdate) {
    confirmUpdate(false);
    confirmUpdate = null;
    ui("dismissUpdate", updateSequence);
  }
  bar.hide();
  if (mac && restoreFocus) lastApp.restore(guard.signal, 1).catch(() => {});
}
// The window that gets the keyboard back. A click on Parachute's icon puts the
// taskbar in front, and text typed there would go to Windows Search. People mean
// the window from before, unless that's gone.
function noteWindow() {
  const window = driver.active?.();
  if (!driver.passing?.(window)) previous = window;
  else if (!driver.standing(previous)) previous = undefined;
}
// Start and Windows Search close when the bar opens. If they got the keyboard,
// they'd open again and take the text. Left to choose, Windows takes the taskbar.
function origin() {
  if (!previous || driver.cloaked?.(previous))
    previous = driver.latest?.() ?? undefined;
  return previous;
}
// It opens on the screen in use, unless the person dragged it somewhere.
async function bringBar() {
  try {
    // show() has just noted the window. A click on the icon in the taskbar
    // makes the taskbar the one in front.
    const display =
      (await windowDisplay(guard.signal, true)) ?? pointerDisplay();
    const place = layout.open(display.workArea, bar.getBounds());
    if (!place) return;
    bar.setBounds(place);
    // Between displays with another scale, Windows sizes it for the old one.
    if (windows) bar.setBounds(place);
    trimBar();
  } catch {
    // It opens where it was.
  }
}
// The bar stays above other windows, so it would cover GNOME's dialog.
async function share() {
  if (!driver.gnome) return;
  const token = epoch;
  if (!driver.ready() && bar.isVisible()) {
    visibility.parked = true;
    bar.hide();
  }
  try {
    await driver.open();
  } finally {
    // After Stop, the bar may be hidden for the next request instead.
    if (token === epoch) visibility.restore();
  }
}
// Checking the permission isn't a reason to keep sharing.
async function testSharing(inspect) {
  const token = epoch;
  try {
    await share();
    if (token !== epoch) throw Error("Cancelled");
    await capture();
    if (token !== epoch) throw Error("Cancelled");
    if (inspect) await inspect();
  } finally {
    if (token === epoch) {
      if (!busy && !voice) driver.close();
      show({ listen: false });
    }
  }
}
// While Parachute waits for the first words, the bar keeps the keyboard, so
// people can type instead. It hands it back as soon as they speak.
let holding = false;
// They're still speaking, so there's no work to pause yet.
let hearing = false;
// When a window gets the keyboard back, the ring around its text box fades in
// again. The first picture waits for that, or the next one looks different.
let handedBack = -Infinity;
const rested = () => delay(Math.max(0, handedBack + 250 - performance.now()));
let barFocusVersion = 0;
let voiceHandoff;
// Windows can report the destination before Electron reports the blur. Wait
// within the usual foreground deadline and only for this handoff.
async function voiceReleased(target, version, token) {
  const current = () =>
    token === epoch && version === barFocusVersion && !bar.isDestroyed();
  const active = () => {
    const window = driver.active();
    // Opened from an empty desktop, the bar has no window to go back to. Then
    // it only has to let go.
    const waits = !target || window === target;
    return waits && bar.isFocused() ? null : window;
  };
  try {
    const window = await foreground(
      active,
      () => {
        if (!current()) throw Error("Cancelled");
      },
      delay,
      { expected: target, passing: driver.passing },
    );
    return (
      current() &&
      !bar.isFocused() &&
      (!target || (window === target && driver.active() === target))
    );
  } catch {
    return false;
  }
}
function handBack() {
  if (!holding || holding === "interrupted") return;
  holding = false;
  if (!bar || bar.isDestroyed()) return;
  // macOS doesn't always tell Parachute that a click brought it forward.
  if (!bar.isFocused() && !(mac && lastApp.forward)) return;
  handedBack = performance.now();
  const version = barFocusVersion;
  if (driver.hypr) voiceHandoff = hyprlandReleased(version, guard.signal);
  else if (linux || mac) voiceHandoff = barReleased(version, epoch);
  else if (letGo(bar, origin(), driver.focus) && bar.isFocused())
    voiceHandoff = voiceReleased(previous, version, epoch);
}
// A Mac, X11 and GNOME give it back the way they do for a typed request.
async function barReleased(version, token) {
  const current = () =>
    token === epoch && version === barFocusVersion && !bar.isDestroyed();
  try {
    await release();
    for (let i = 0; i < 10 && current() && bar.isFocused(); i++)
      await delay(40);
    return current() && !bar.isFocused();
  } catch {
    return false;
  }
}
// Hyprland can report success before XWayland delivers the blur. Never
// release focus for a stale turn or dispatch a key on a successful exit
// code alone. The batch still checks its own target before each key.
async function hyprlandReleased(version, signal) {
  const current = () =>
    !signal.aborted && version === barFocusVersion && !bar.isDestroyed();
  try {
    const active = await driver.activeWindow(signal);
    if (!current() || !bar.isFocused() || active?.pid !== process.pid)
      return false;
    await driver.release(signal);
    for (let i = 0; i < 10 && current() && bar.isFocused(); i++)
      await delay(40);
    if (!current() || bar.isFocused()) return false;
    const target = await driver.activeWindow(signal);
    return (
      current() && !bar.isFocused() && !!target && target.pid !== process.pid
    );
  } catch {
    return false;
  }
}
// People can click the bar between two spoken requests, or while they speak.
// Nothing is running then, so it isn't a takeover. The bar keeps the keyboard
// until they speak again, or until the request they're saying starts. If
// they typed in it, such as in Settings, it stays there. Their next letters must
// not end up in another app, so the request pauses instead.
function barFocused() {
  // Hyprland did this while the bar came back, and it's being undone.
  if (visibility?.handoff?.expected) return;
  barFocusVersion++;
  // Refocusing during work must pause it. Remember the click for the
  // *next* spoken request only, if the person hasn't started typing.
  if (voice) holding = busy && !hearing ? "interrupted" : "clicked";
}
function barTyped({ type }) {
  if (driver.hypr && voiceHandoff && type === "keyDown") barFocusVersion++;
  if (
    type === "keyDown" &&
    (holding === "clicked" || holding === "interrupted")
  )
    holding = false;
}
async function release() {
  await share();
  if (!bar || bar.isDestroyed()) return;
  const focused = bar.isFocused();
  if (mac && (focused || lastApp.forward)) {
    handedBack = performance.now();
    if (focused) bar.blur();
    await lastApp.restore(guard.signal, 3);
    // macOS can take a while, and the ring only starts to fade in after that.
    handedBack = performance.now();
    return;
  }
  if (!focused) {
    if (driver.gnome) await driver.release();
    return;
  }
  handedBack = performance.now();
  if (driver.hypr) {
    await driver.release();
    // The bar hears about it a little later. Until then, it wouldn't hide, and
    // it would be in the picture.
    for (let i = 0; i < 25 && !bar.isDestroyed() && bar.isFocused(); i++)
      await delay(10);
    return;
  }
  if (linux) {
    bar.hide();
    bar.showInactive();
    if (driver.gnome) await driver.release();
    return;
  }
  // Remember the window only if Windows agreed to give it the keyboard.
  let window;
  const forced = letGo(bar, origin(), (target) => {
    window = driver.focus?.(target) ? target : undefined;
  });
  return { forced, window };
}
function watchEscape() {
  if (!globalShortcut.isRegistered("Escape"))
    globalShortcut.register("Escape", () => {
      const now = Date.now();
      if (now - escapeTime < 1000) {
        stop();
        hideBar();
      } else {
        stop();
        watchEscape();
        clearTimeout(escapeTimer);
        escapeTimer = setTimeout(() => {
          if (
            !busy &&
            !voice &&
            readingSession === undefined &&
            !numbers.active
          )
            globalShortcut.unregister("Escape");
        }, 1050);
        end("note", tr("Stopped. Press Esc again to hide."));
      }
      escapeTime = now;
    });
}
function clearOverlay() {
  clearTimeout(clearMarks);
  clearTimeout(pointerTimer);
  if (overlay && !overlay.isDestroyed()) {
    overlay.hide();
    if (pointing) overlay.setContentProtection(false);
    pointing = false;
    overlay.webContents.send("clear");
  }
}
const screenSource = (sources) =>
  workScreen.source(
    sources,
    windows
      ? (display) =>
          display.id === screen.getPrimaryDisplay().id
            ? driver.primaryScreen()
            : driver.screenNumber(monitorPixels(display))
      : undefined,
  );
const sharing = createShare(async () => {
  if (windowOnly.active) return windowOnly.source();
  const selected = driver.gnome && driver.portal.bounds;
  if (driver.gnome && !selected) return null;
  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: { width: 0, height: 0 },
  });
  if (!driver.gnome) return screenSource(sources);
  return selected === driver.portal.bounds
    ? portalSource(sources, screen.getAllDisplays(), selected)
    : null;
});
// Without a chosen screen, a request works on the one with the window the person
// is in, or with their pointer if there is none. It stays there until it ends,
// so the picture, the checks and the input are always about the same screen.
// Between requests, live video follows the window, and never the pointer alone.
let placed,
  displayVersion = 0;
const pointerDisplay = () =>
  screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
const barDisplay = () => screen.getDisplayMatching(bar.getBounds());
// Undefined without a window, and null if it's unclear which screen it's on.
async function windowDisplay(signal = guard.signal, noted = false) {
  let frame;
  if (windows) {
    const window =
      noted || bar.isFocused()
        ? previous
        : await inFront(() => signal.throwIfAborted());
    frame = window && driver.frameOf?.(window);
    // Only the desktop and the taskbar say nothing about a display.
    if (
      window &&
      !frame &&
      !driver.desktop?.(window) &&
      !driver.passing?.(window)
    )
      return null;
  } else if (mac) {
    frame = topFrame();
    if (frame === null) return null;
  } else {
    frame = await x11Frame();
    if (frame === null) return null;
    if (frame && coversAll(frame)) return;
  }
  if (!frame) return;
  // Compare in the window's own units, also when two screens have different
  // scales. More than half of it must be on one screen.
  const [found] = workScreen.all().filter((display) => {
    const rect = areaOf(display);
    const overlap = (start, size) =>
      Math.max(
        0,
        Math.min(frame[start] + frame[size], rect[start] + rect[size]) -
          Math.max(frame[start], rect[start]),
      );
    return (
      2 * overlap("x", "width") * overlap("y", "height") >
      frame.width * frame.height
    );
  });
  return found ?? null;
}
// A command at the pointer is about what's under it, whatever has the keyboard.
const atPointer = (steps) =>
  steps.length === 1 &&
  steps[0].x == null &&
  (steps[0].action === "scroll" || steps[0].action.includes("click"));
const idleDisplay = () => !busy && executing === undefined && !reviewing();
// Run this on the right screen, unless the request ends first.
async function inPlace(run) {
  const token = epoch;
  await followScreen();
  if (token !== epoch) throw Error("Cancelled");
  return run();
}
async function followScreen({ pointer = false, idle = false } = {}) {
  if (!multiple() || !workScreen.automatic || numbers.active) return;
  const token = epoch;
  if (!idle && placed === token) return;
  const { signal } = guard;
  if (voiceHandoff && !(await voiceHandoff)) return;
  // When it's unclear, stay where it was. The checks before each input still
  // decide.
  let display = pointer
    ? undefined
    : await windowDisplay(signal).catch(() => null);
  if (display === undefined && !idle) display = pointerDisplay();
  if (
    signal.aborted ||
    token !== epoch ||
    numbers.active ||
    reviewing() ||
    (idle && !idleDisplay())
  )
    return;
  if (display) workOn(display);
  if (!idle) placed = token;
}
// The last two pictures for an AI, and the last two of the display before. A
// live conversation can still answer one of those.
let pictures = [];
let left = { pictures };
function workOn(display) {
  const from = shared();
  if (!workScreen.follow(display.id)) return false;
  displayVersion++;
  left = { pictures, display: from };
  pictures = [];
  // An open picture, and anything read from it, is about the other screen.
  guard.moved();
  sharing.end();
  releaseScreen();
  clearOverlay();
  return true;
}
// An app can open on another screen, or a link can bring a window forward there.
// Parachute did that itself, so it goes on there, unless the person did something.
// It never opens or clicks anything again.
async function followedStep(action, { hand, atApp }) {
  const from = shared().id;
  const touched = () => {
    const now = guard.hands();
    return ["clicks", "strokes"].some(
      (k) => hand[k] != null && now[k] - hand[k] > (hand.own[k] ?? 0),
    );
  };
  // Linux doesn't say what the person clicked. Only an app that Parachute just
  // opened is surely its own doing.
  if (hand.clicks == null && action !== "open") return false;
  const { signal } = guard;
  // An app can take a moment to come forward.
  for (let i = 0; i < (action === "open" ? 12 : 1); i++) {
    if (i) await delay(100);
    signal.throwIfAborted();
    if (touched()) return false;
    if (atApp && !atApp()) continue;
    const display = await windowDisplay(signal);
    signal.throwIfAborted();
    if (display && display.id !== from)
      return !touched() && !bar.isFocused() && workOn(display);
    if (atApp) return false;
  }
  return false;
}
function cancel({ keepWarm = true } = {}) {
  followUp = undefined;
  if (request) request.spokenTurn = undefined;
  readingSession = undefined;
  clearThinkingBar();
  browser.cancel();
  // Words can interrupt before we know the whole command.
  guard.reset(numbers.active, { keepWarm });
  disarm();
  voiceHandoff = undefined;
  epoch++;
  placed = undefined;
  ui("cancel");
  if (!numbers.active) clearOverlay();
}
function stop(message = "") {
  // A takeover is a pause, not the user's Stop. Keep older parked goals only
  // across an ordinary pause, never across a cancelled/expired review or error.
  const original = originals.get(message) || message;
  if (!original.startsWith("Paused · ") || guard.blocked) {
    agenda.clear();
    if (request) request.parkable = false;
  }
  endSession(message);
}
// Snapshot the result *before* teardown forgets the observation. No frame,
// target or grant survives. A failed inspection is not another retry offer.
function interruptedOutcome(message) {
  // No words exist to replay; this particular handoff only re-shows the
  // still-open mic. Do not turn an unverified result into a success.
  const uncertain =
    guard.blocked ||
    guard.unverified ||
    guard.unverifiedClick ||
    guard.unverifiedLaunch;
  if (!message && request === undefined && voice && !uncertain) return;
  if (!(
    uncertain ||
    request?.possiblySent ||
    sentWithoutWords ||
    request?.readOnly
  ))
    return;
  const inspect =
    !!request &&
    !request.readOnly &&
    !guard.blocked &&
    !windowOnly.active &&
    !lesson &&
    !ranHere(request) &&
    !shortcuts.peek(request.text, config.language);
  if (inspect) {
    request.inspect = true;
    request.parkable = false;
  } else request = null;
  const notice = unsure(tr, guard.reason, inspect);
  if (
    !inspect &&
    (originals.get(message) || message) ===
      "Paused · The target changed. Ask again."
  )
    notice.text = tr("Paused · The target changed. Ask again.");
  return notice;
}
function endSession(message = "") {
  const outcome = message && interruptedOutcome(message);
  sentWithoutWords = false;
  // Null discards Carry and Retry; undefined would let a retry open the mic.
  if (!message) request = null;
  windowOnly.clear();
  candidate = undefined;
  forgetLesson();
  setup?.stopTrial();
  numbers.clear();
  shortcuts.reset();
  clearTimeout(idleTimer);
  clearTimeout(escapeTimer);
  cancel({ keepWarm: false });
  sharing.end();
  pictures = [];
  left = { pictures };
  const closing = live;
  live = null;
  closing?.close();
  if (!message) answered = undefined;
  // Ends GNOME's screen sharing. Only a new command or voice session opens it.
  driver.close?.();
  // Release the OCR pool with the session; a new one is built on demand.
  closeLabelWorker();
  voice = busy = waiting = holding = false;
  visibility?.cancelFocus?.();
  visibility?.restore(false);
  presence?.setToolTip("Parachute");
  globalShortcut.unregister("Escape");
  ui("reset");
  if (outcome) end("notice", outcome);
  else if (message) problem(message);
}
function listeningTip() {
  return liveModels[provider()] || provider() === "minicpm"
    ? tr("Parachute · Sharing screen and microphone")
    : tr("Parachute · Listening");
}
// Ran without the AI.
const ranHere = (request) =>
  !!request && (request.number !== undefined || isWorkflow(request.text));
// A Hyprland remap may still be looking up the foreground window. Observe only
// the existing handoff: playback must never show or focus a window itself.
async function offerSpokenAnswer(id, turn, handoff) {
  const restored =
    !handoff ||
    (handoff.owner === id &&
      (await handoff.promise) &&
      visibility?.handoff === handoff);
  if (id !== readingSession) return;
  if (
    restored &&
    id === voiceSession &&
    request === turn &&
    live &&
    !live.speech?.unclear &&
    !voice &&
    !busy &&
    !waiting &&
    !lesson &&
    !setup?.active &&
    !setup?.trial &&
    !reviewing() &&
    config.voice !== false &&
    !hearsDirectly() &&
    config.spokenAnswers === true &&
    config.sound !== false &&
    bar &&
    !bar.isDestroyed() &&
    bar.isVisible() &&
    !bar.isMinimized?.() &&
    !browser.isOpen() &&
    !otherMediaPlaying()
  )
    ui("readAnswer", id);
  else ui("skipReading", id);
}
function finish(message, kind = "done", spoken = false) {
  clearThinkingBar();
  const here =
    lesson || request === null || (!request && voice) || ranHere(request);
  if (guard.doubtful || (here && guard.unverified)) {
    kind = "notice";
    // It held the rest back, because the keys would have gone somewhere else.
    if (here) request = null;
    else if (request) request.inspect = true;
    message =
      guard.lost && !here
        ? paused(tr("Paused · The target changed. Ask again."))
        : unsure(tr, guard.reason, !here);
  } else if (guard.unverifiedLaunch) {
    kind = "note";
    message = tr("Did that work?");
  }
  if (lesson && !lesson.editor) {
    request = null;
    if (
      guard.unverifiedLaunch ||
      kind === "notice" ||
      kind === "paused" ||
      (kind === "missed" && message)
    )
      forgetLesson();
    else if (lesson.failed) {
      forgetLesson();
      kind = "reply";
      message += "\n" + tr("Draft discarded. Use up to eight supported steps.");
    } else showProgress();
  }
  guard.reset(numbers.active, { keepWarm: true });
  restPointer();
  // An opted-in local reply ends capture even when playback is refused. Never
  // make releasing the device conditional on visibility or a compositor timer.
  const read =
    spoken &&
    kind === "reply" &&
    voice &&
    config.sound !== false &&
    config.spokenAnswers === true;
  const interrupted = read && live?.speech?.unclear;
  if (read) {
    readingSession = voiceSession;
    voice = holding = false;
    live.speech?.reset();
    sharing.end();
    driver.close?.();
  }
  presence?.setToolTip(
    read ? tr("Reading answer") : voice ? listeningTip() : "Parachute",
  );
  disarm();
  voiceHandoff = undefined;
  placed = undefined;
  busy = waiting = false;
  if (holding === "interrupted") holding = "clicked";
  if (read) end(kind, message, readingSession);
  visibility?.restore(
    true,
    read ? readingSession : voice ? voiceSession : undefined,
  );
  if (read) {
    if (interrupted) ui("skipReading", readingSession);
    else void offerSpokenAnswer(readingSession, request, visibility?.handoff);
  } else end(kind, message);
  ui("busy", false);
  if (!voice) {
    if (!numbers.active && !read) globalShortcut.unregister("Escape");
    releaseScreen();
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      live?.close();
      live = null;
    }, 90000);
  }
}
// Only monitor physical input while a model is deciding what to do.
const cursor = () =>
  compositor ? driver.cursor() : screen.getCursorScreenPoint();
// On a Mac and on Windows, Parachute has its own pointer, so people can keep
// using their mouse. On Linux it still drives the only one there is. It waits
// until that rests, and a hand on the mouse during a click takes over.
const ownPointer = !linux;
const pointer = new Pointer({
  driver,
  cursor: () =>
    windows ? driver.cursorPixels() : screen.getCursorScreenPoint(),
});
const tookMouse = (from, to) =>
  !ownPointer && movedDuringAction(config.pointerMode, from, to);
// When the person last moved the shared pointer, as far as we saw.
let mouseMoved = -Infinity;
let strayed;
// Where the shared pointer was right after Parachute's last click.
let parked = null;
const samePlace = (a, b) => a.x === b.x && a.y === b.y;
// On X11, whether nobody used the mouse or keyboard since then.
const unusedSince = idleSince({
  exact: x11Idle(),
  seconds: () => powerMonitor.getSystemIdleTime(),
  delay,
});
// Its next move counts from here. Parachute's own moves aren't the person's.
function watchPointer(place) {
  strayed = watchMovement(config.pointerMode);
  strayed(place);
}
function sawPointer(place) {
  // A first look can't tell a resting pointer from a moving one.
  if (strayed && !strayed(place)) return;
  mouseMoved = performance.now();
  watchPointer(place);
}
// Somebody can be dragging a file, and Linux doesn't say if a button is down.
// Parachute takes the pointer only once it rests, and gives up after 5 seconds.
async function pointerRests(check) {
  const deadline = performance.now() + 5000;
  for (;;) {
    const place = await check();
    const now = performance.now();
    if (now - mouseMoved >= 250) return place;
    if (now >= deadline) throw Error("Paused · You took control");
    await delay(40);
  }
}
let monitor, voiceStrokes;
// A whole keystroke can fit between two timer ticks. Only compare counts
// while the model is working, never across our own keys or an approval.
const typedDuringVoice = () =>
  voiceStrokes != null && driver.strokes() !== voiceStrokes;
function disarm() {
  clearInterval(monitor);
  monitor = null;
  voiceStrokes = null;
  hearing = false;
}
function arm() {
  handBack();
  disarm();
  if (voice && ownPointer) {
    countInput();
    voiceStrokes = driver.strokes?.();
  }
  let reading = false;
  const id = (monitor = setInterval(
    async () => {
      if (reading) return;
      reading = true;
      let typing, failed;
      try {
        if (voiceHandoff) failed = !(await voiceHandoff);
        if (id !== monitor) return;
        const place = !ownPointer && (await cursor());
        if (id !== monitor) return;
        if (place) sawPointer(place);
        if (visibility?.handoff) {
          const attempt = visibility.handoff;
          failed ||= !(await attempt.promise);
          if (id !== monitor) return;
          if (attempt !== visibility.handoff) return;
          if (failed) visibility.cancelFocus();
        }
        if (bar.isDestroyed()) return disarm();
        typing = driver.typing() || typedDuringVoice();
        if (typing && ownPointer && !bar.isFocused()) {
          // Keep following the request, but reserve the keyboard for the
          // person until the turn ends, including gaps between keystrokes.
          const separate =
            guard.concurrent ||
            (voice
              ? (await guard.focused())?.frame
              : multiple() && (await guard.otherScreen()) === true);
          if (separate) {
            if (id !== monitor) return;
            guard.concurrent = true;
            typing = false;
          }
        }
      } catch (e) {
        if (id === monitor) stop(e.message);
        return;
      } finally {
        reading = false;
      }
      if (id !== monitor) return;
      if (bar.isDestroyed()) return disarm();
      if (failed || typing || bar.isFocused()) {
        // A local lookup can still be waiting before a client exists.
        const outcome = interruptedOutcome();
        if (live) live.interrupt();
        else cancel();
        if (outcome) finish(outcome, "notice");
        else if (typing && !bar.isFocused() && driver.keyStuck?.())
          finish(
            paused(
              tr(
                "A key is still held down. Press Ctrl, Shift and Alt once, then choose Carry on.",
              ),
            ),
            "notice",
          );
        else finish(tr("Paused. You took over."), "paused");
      }
    },
    driver.hypr ? 140 : 45,
  ));
}
// GNOME's latest picture can still show the bar after it's gone.
function barLeaves(seen) {
  let area = null;
  try {
    area = coverage(bar.getBounds(), shared());
    if (!area) return; // It's on another display.
  } catch {
    // Without its place, the next picture only waits for a moment.
  }
  driver.leaving(seen ? area : null);
}
let requestId = 0;
const requests = new Map();
ipcMain.on("result", (event, id, value, error) => {
  if (fromBar(event)) requests.get(id)?.(value, error);
});
async function capture(signal) {
  const output = await driver.monitor(signal);
  signal?.throwIfAborted();
  const shot = await driver.screenshot(output.name, signal);
  signal?.throwIfAborted();
  const img = driver.gnome
    ? nativeImage.createFromBitmap(shot.image, {
        width: shot.width,
        height: shot.height,
      })
    : nativeImage.createFromBuffer(shot);
  if (img.isEmpty()) throw Error("No screen image from the desktop.");
  return img;
}
// Every picture of the screen, without Parachute's own pointer in it.
const media = (kind, arg) =>
  unseen && kind !== "record"
    ? unseen.read(() => takeMedia(kind, arg))
    : takeMedia(kind, arg);
async function takeMedia(kind, arg) {
  if (!windowOnly.active) return captureMedia(kind, arg);
  if (kind !== "frame" && kind !== "zoom") throw Error(unsupported);
  return windowOnly.read(() => captureMedia(kind, arg));
}
// Windows 11 26H2 can refuse live video of the screen to an app like this one,
// even if its settings allow it. Until the screen is released, take a new
// picture each time instead. Never go around somebody's own choice there.
const refused =
  "Parachute couldn’t see the screen. Check screen capture in Windows Settings.";
let stills = false;
function releaseScreen() {
  stills = false;
  ui("release");
}
async function still() {
  const display = shared();
  const { width, height } = monitorPixels(display);
  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: { width, height },
  });
  if (shared().id !== display.id) throw Error("Display changed. Ask again.");
  const img = screenSource(sources)?.thumbnail;
  if (!img || img.isEmpty()) throw Error(refused);
  return img;
}
async function captureMedia(kind, arg) {
  if (driver.gnome && kind === "record") shared();
  if (kind === "record") return fromStream(kind, arg);
  if (compositor) return part(await capture(), kind, arg);
  if (stills) return part(await still(), kind, arg);
  try {
    return await fromStream(kind, arg);
  } catch (error) {
    if (error.message !== refused || windowOnly.active || capturesOff())
      throw error;
    const token = epoch;
    const img = await still();
    if (token === epoch) stills = true;
    return part(img, kind, arg);
  }
}
function part(img, kind, arg) {
  if (kind === "zoom") return compositorDetail(img, arg);
  if (kind !== "crop") return jpeg(img);
  const { width, height } = img.getSize();
  return img
    .crop({
      x: Math.floor((width * arg.x) / 1000),
      y: Math.floor((height * arg.y) / 1000),
      width: Math.max(1, Math.floor((width * arg.w) / 1000)),
      height: Math.max(1, Math.floor((height * arg.h) / 1000)),
    })
    .toDataURL();
}
function fromStream(kind, arg) {
  return new Promise((resolve, reject) => {
    const id = ++requestId;
    // Don't say that it timed out. That would read like a lost connection.
    const timer = setTimeout(
      () => requests.get(id)?.(null, "Parachute couldn’t see the screen."),
      25000,
    );
    requests.set(id, (value, error) => {
      clearTimeout(timer);
      requests.delete(id);
      if (error) reject(Error(error));
      else resolve(value);
    });
    ui("media", {
      id,
      kind,
      arg,
      windowOnly: windowOnly.active,
      fresh: driver.gnome && kind === "record",
    });
  });
}
// The overlay needs only the offset on its own screen. Keep the native
// desktop origin and any accessibility data in the main process.
function sendMark(step, point, bounds) {
  if (!point) return overlay.webContents.send("mark", step);
  const x = point.x - bounds.x,
    y = point.y - bounds.y;
  if (!(x >= 0 && y >= 0 && x < bounds.width && y < bounds.height))
    throw Error("Display changed. Ask again.");
  overlay.webContents.send("mark", step, { x, y });
}
// Marks from an earlier request can still be up on another screen.
function coverScreen() {
  const { bounds } = shared();
  const now = overlay.isVisible() && overlay.getBounds?.();
  if (now && ["x", "y"].every((k) => now[k] === bounds[k])) return;
  overlay.setBounds(bounds);
  // Between displays with another scale, Windows sizes a window for the old one.
  if (windows && multiple()) overlay.setBounds(bounds);
}
function mark(s, center) {
  if (!overlay || overlay.isDestroyed()) return;
  redraw?.leave();
  coverScreen();
  overlay.showInactive();
  if (windows && s.action === "label") {
    const bounds = monitorPixels(shared());
    sendMark(s, center ?? gridPoint(bounds, s), bounds);
  } else sendMark(s);
  clearTimeout(clearMarks);
  clearTimeout(pointerTimer);
  if (s.action !== "numbers") clearMarks = setTimeout(clearOverlay, 7000);
}
// Parachute's own pointer glides to where it's about to act. It's kept out of
// screenshots, or the check that nothing changed there would see it.
let pointing = false,
  pointerTimer,
  redraw,
  unseen;
async function showPointer({ x, y }, point, bounds) {
  if (!overlay || overlay.isDestroyed()) return;
  redraw?.leave();
  clearTimeout(pointerTimer);
  clearTimeout(clearMarks);
  coverScreen();
  if (!pointing && overlay.isVisible()) unseen?.leave();
  pointing = true;
  overlay.setContentProtection(true);
  unseen?.show();
  overlay.showInactive();
  const slow = !!config.slow;
  sendMark({ action: "pointer", x, y, slow }, windows && point, bounds);
  await delay(slow ? 720 : 220);
}
function tapPointer() {
  if (!pointing) return;
  unseen?.show();
  overlay.webContents.send("mark", { action: "tap" });
}
// It stays between steps and leaves soon after the work ends.
function restPointer() {
  if (!pointing) return;
  clearTimeout(pointerTimer);
  pointerTimer = setTimeout(clearOverlay, 900);
}
async function openProgram(name) {
  if (folders.includes(name)) {
    const error = await shell.openPath(app.getPath(name));
    if (error) throw Error("Could not open the " + name + " folder.");
    return;
  }
  if (linux) {
    await driver.launch(name);
    return;
  }
  if (process.platform === "win32" && windowsApps.includes(name))
    return openWindowsApp(name);
  const target = programs[name][mac ? 0 : 1];
  if (mac) {
    await promisify(execFile)("/usr/bin/open", ["-a", target]);
    return target + ".app";
  }
  if (target.endsWith(".exe")) {
    await new Promise((resolve, reject) => {
      const child = require("node:child_process").spawn(target, [], {
        detached: true,
        stdio: "ignore",
      });
      child.once("error", reject);
      child.once("spawn", () => {
        child.unref();
        resolve();
      });
    });
    // calc.exe hands off to a packaged app with a different executable.
    if (target !== "calc.exe") return target;
  } else await shell.openExternal(target);
}
function programInFront(expected) {
  const app = frontApp();
  return mac
    ? app?.file === expected
    : app?.id.toLowerCase() === expected.toLowerCase();
}
// A browser link, folder or Store app can be handed off without identifying
// the receiving app. Don't take a screenshot to confirm a local command.
async function openLocal(name, signal) {
  const expected = await openProgram(name);
  signal.throwIfAborted();
  // Give a cold start a moment. Only re-read the app in front, never launch
  // again or send input to find out whether the handoff worked.
  for (let i = 0; expected && i < 6; i++) {
    await delay(200);
    signal.throwIfAborted();
    if (programInFront(expected)) return;
  }
  guard.unverifiedLaunch = true;
}
// Whether opening this app brings back a window that's in front already. On
// Windows, most apps open another one, and text has to wait for that.
function alreadyThere(name) {
  const target = programs[name]?.[mac ? 0 : 1];
  const app = target && frontApp();
  if (!app) return false;
  if (mac) return app.file === target + ".app";
  return (
    app.id.toLowerCase() === target.replace(/:$/, ".exe") && /:$/.test(target)
  );
}
// What the bar says while something happens. Never the words being typed.
function doing({ action, text }) {
  if (action === "open")
    return tr("Opening {name}", {
      name: text.replace(/^\w/, (c) => c.toUpperCase()),
    });
  return tr(
    {
      move: "Moving the mouse",
      click: "Clicking",
      double_click: "Clicking",
      right_click: "Clicking",
      type: "Typing",
      press: "Pressing keys",
      scroll: "Scrolling",
      copy_region: "Taking a screenshot",
      record: "Recording",
    }[action] || "Working",
  );
}
// Connections report these steps in English. Anything else is a reply that
// is still being written.
const steps = {
  "Transcribing locally…": "Working",
  "Looking…": "Looking at your screen",
  "Thinking…": "Thinking",
  "Thinking locally…": "Thinking",
  "Checking…": "Checking the result",
  "Connecting to ChatGPT…": "Connecting to ChatGPT",
};
function progress(text) {
  if (text === "Listening…") return ui("listening");
  if (Object.hasOwn(steps, text)) return status(tr(steps[text]));
  ui("answering", text);
}
let executing;
// A foreground capture can hide Stop for the entire model round trip. Give
// quick replies a chance to finish, then restore only a bar we parked.
let thinkingTimer, beforeNextStep;
function clearThinkingBar() {
  clearTimeout(thinkingTimer);
  beforeNextStep = undefined;
}
function hideThinkingBar() {
  const hide = beforeNextStep;
  clearThinkingBar();
  return hide?.();
}
// Count the person's clicks and keys as they come, from the first picture until
// nothing is running and the microphone is off. A Mac does that itself. Windows forgets a short click that
// brought another window to the front.
let counting;
function countInput() {
  if (counting || process.platform !== "win32") return;
  counting = setInterval(() => {
    driver.clicks?.();
    driver.strokes?.();
    if (busy || voice || executing !== undefined) return;
    clearInterval(counting);
    counting = undefined;
  }, 10);
  counting.unref?.();
}
async function act(steps, localOnly = false, checkCapture) {
  validate(steps);
  if (!steps.every((s) => ["label", "line", "box", "wait"].includes(s.action)))
    acted = true;
  const current = lesson;
  if (!current || current.editor)
    return runBatch(steps, localOnly, undefined, checkCapture);
  const token = epoch;
  try {
    const result = await runBatch(steps, localOnly, undefined, checkCapture);
    if (current === lesson && token === epoch) {
      if (guard.unverified || guard.unverifiedClick || guard.skipped)
        current.failed = true;
      else current.add(steps);
    }
    return result;
  } catch (error) {
    current.failed = true;
    throw error;
  }
}
// A workflow resolves names as the desktop changes. Keep ownership of the
// desktop and the expected pointer for the entire sequence, including waits.
function runBatch(steps, localOnly, resolveStep, checkCapture) {
  const run = () => dispatchBatch(steps, localOnly, resolveStep, checkCapture);
  // Replay is tracked as a whole, including a failed named-control check.
  if (currentReview() || resolveStep) return run();
  return trackActivity(
    "Desktop",
    steps.length === 1 ? steps[0].action : "group",
    guard.signal,
    run,
    () => batchOutcome(guard),
  );
}
async function dispatchBatch(steps, localOnly, resolveStep, checkCapture) {
  if (request?.readOnly) throw Error("Look again only checks the result.");
  if (executing === epoch || reviewing())
    throw Error("Paused · Another action is pending.");
  const token = (executing = epoch);
  countInput();
  try {
    checkMode(mode(), steps);
    const hiding = hideThinkingBar();
    if (hiding) await hiding;
    if (token !== epoch || reviewing()) throw Error("Cancelled");
    const progress = { index: 0, result: "" };
    try {
      // Only a local, originally unpositioned command is about the person's
      // pointer. Preserve that origin outside the action data when pinning it.
      const fromPointer = localOnly && atPointer(steps);
      if (mode() === "dry-run") {
        if (windowOnly.active) scopedBatch(steps);
        steps.forEach(dryReview);
        steps = await previewPoints(steps, !!resolveStep);
        if (token !== epoch) throw Error("Cancelled");
        if (windowOnly.active) scopedBatch(steps);
      }
      return await withMode(
        steps,
        (batch, target) =>
          execute(
            batch,
            localOnly,
            resolveStep,
            checkCapture,
            progress,
            target,
            fromPointer,
          ),
        {
          desktop: true,
          check: checkCapture,
          workflow: !!resolveStep,
          bind: (batch) => bindPreview(batch, checkCapture, fromPointer),
        },
      );
    } catch (error) {
      // Only an AI that looks at the result can decide again.
      const ai = !localOnly && !resolveStep && checkCapture;
      const again =
        ai && mode() !== "dry-run" && token === epoch && !reviewing();
      const ran = steps.slice(0, progress.index);
      const said = again && (await guard.lookAgain(error, ran));
      if (!said || token !== epoch) throw error;
      // What it learned about the steps before still counts.
      return [progress.result, said].filter(Boolean).join(" ");
    }
  } finally {
    if (executing === token) executing = undefined;
  }
}
async function previewPoints(steps, workflow) {
  const implicit = (s) =>
    (s.action.includes("click") || s.action === "scroll") &&
    s.x == null &&
    !(workflow && s.text);
  if (!steps.some(implicit)) return steps;
  const bounds = compositor
    ? await driver.monitor()
    : windows
      ? monitorPixels(shared())
      : shared().bounds;
  const point = await (windows ? pointer.cursor() : cursor());
  let at = contains(bounds, point) && {
    x: (1000 * (point.x - bounds.x)) / bounds.width,
    y: (1000 * (point.y - bounds.y)) / bounds.height,
  };
  return steps.map((step) => {
    if (implicit(step)) {
      if (!at) throw Error(needsFocus);
      return { ...step, ...at };
    }
    if (
      step.action === "move" ||
      (!ownPointer &&
        (step.action.includes("click") || step.action === "scroll"))
    )
      at = step.x != null && { x: step.x, y: step.y };
    return step;
  });
}
// A review can take 24 seconds. A new field in the same window, the same
// pixels in a different window, and a changed control at a point are not the
// target that was previewed. Reads are local and the ordinary per-step Guard
// still runs. If the desktop cannot identify the target, do not guess.
async function bindPreview(batch, checkCapture, fromPointer = false) {
  const { signal } = guard;
  const version = barFocusVersion;
  const changed = () => {
    throw Error("Paused · The target changed. Ask again.");
  };
  const check = () => {
    signal.throwIfAborted();
    checkCapture?.();
    if (version !== barFocusVersion || bar.isFocused()) changed();
    if (driver.gnome)
      throw Error(
        "Parachute can’t verify where input would return. Complete this step yourself.",
      );
  };
  if (voiceHandoff && !(await voiceHandoff)) changed();
  check();
  if (windowOnly.active) await windowOnly.verify();
  if (visibility.park()) await delay(windows ? pictureLag : 55);
  check();
  const at = async () => {
    const focused = await guard.focused();
    const native = await keyboardTarget(signal, check);
    // The GNOME portal supplies pixels and takeover events, not a window ID.
    // A picture alone cannot distinguish identical windows. Fail closed.
    check();
    if (
      !focused?.window &&
      !focused?.source &&
      (!native || (mac && native.endsWith(":0")))
    )
      changed();
    const { id, bounds, scaleFactor, rotation } = shared();
    return {
      native,
      window: focused?.window,
      source: focused?.source,
      field: focused?.field,
      frame: focused?.frame,
      display: [id, { ...bounds }, scaleFactor, rotation],
    };
  };
  if (typedDuringVoice()) guard.concurrent = true;
  disarm();
  const target = await at();
  const points = batch.filter(
    (s) =>
      s.x != null &&
      (s.action.includes("click") ||
        s.action === "move" ||
        s.action === "scroll"),
  );
  // Inspect the actual pointer position without claiming a background native
  // button. A wheel uses a pinned pixel, not the foreground keyboard window.
  const pointerOnly =
    fromPointer &&
    driver.x11 &&
    multiple() &&
    workScreen.automatic &&
    (await guard.otherScreen()) === true;
  const controls = async () => {
    if (!points.length) return [];
    const map = pointerOnly
      ? await guard.map({
          at: gridPoint(shared().bounds, points[0]),
          previewOnly: true,
        })
      : await guard.map();
    return points.map((s) => hit(map, s.x, s.y)?.target ?? null);
  };
  const items = await controls();
  check();
  const frame = await guard.read();
  check();
  if (!frame) changed();
  return async () => {
    await delay(windows ? pictureLag : 85);
    check();
    const now = await guard.read();
    if (
      !patchMatches(frame, now, { action: "wait" }) ||
      !isDeepStrictEqual(items, await controls()) ||
      !isDeepStrictEqual(target, await at())
    )
      changed();
    check();
    return async (step, dispatch = false) => {
      // A control already activated may redraw. Only the current pointer
      // step needs its control; every step still needs the original window.
      const item = items[points.indexOf(step)];
      if (
        item &&
        !guard.access.pending &&
        (await guard.access.run("matches", item)) !== true
      )
        changed();
      if (
        pointerOnly &&
        dispatch &&
        !patchMatches(frame, await guard.read(), {
          action: "click",
          x: step.x,
          y: step.y,
        })
      )
        changed();
      check();
      if (!isDeepStrictEqual(target, await at())) changed();
      if (pointerOnly && dispatch) {
        const landed = await cursor();
        check();
        if (
          driver.typing() ||
          !samePlace(landed, gridPoint(shared().bounds, step))
        )
          changed();
      }
    };
  };
}
const contains = ({ x, y, width, height }, point) =>
  point.x >= x && point.y >= y && point.x < x + width && point.y < y + height;
// The middle of the window in use, as a step has it. Null if that isn't clear.
async function windowMiddle(bounds) {
  const at = await guard.focused();
  const frame = at?.frame;
  if (!frame) return null;
  const middle = (from, size) =>
    (Math.max(0, from) + Math.min(1000, from + size)) / 2;
  const x = middle(frame.x, frame.w),
    y = middle(frame.y, frame.h);
  return contains(bounds, gridPoint(bounds, { x, y })) ? { x, y } : null;
}
const needsAccess = "Allow Accessibility in Settings to control apps.";
const trusted = () => systemPreferences.isTrustedAccessibilityClient(false);
// The same without waiting, or null. Only Windows can tell at once.
function frontNow() {
  const window = process.platform === "win32" && driver.active();
  return window && !driver.passing?.(window) ? window : null;
}
// The window that has the keyboard, once Windows has finished moving it.
const inFront = (check, expected) =>
  foreground(driver.active, check, delay, {
    expected,
    passing: driver.passing,
  });
async function keyboardTarget(signal, check, expected) {
  signal.throwIfAborted();
  let target;
  if (process.platform === "win32") target = await inFront(check, expected);
  else if (mac) target = await settledWindow(frontWindow, expected, delay);
  else if (driver.keyboardTarget) target = await driver.keyboardTarget(signal);
  else return null;
  signal.throwIfAborted();
  if (!target) throw Error("Paused · The target changed. Ask again.");
  return target;
}
// Choosing a screen or pausing ends the previous Windows reader. A picture
// can't wait for a cold reader, but an input must get a fresh answer. Pausing
// immediately would close the new reader on every attempt to carry on.
async function screenForInput(signal) {
  const starting = windows && guard.access.warm?.(signal);
  // The reader is needed only if Windows can't tell by itself.
  if (!starting || (await windowFrame())) return guard.otherScreen();
  const version = barFocusVersion;
  const before = guard.hands();
  const target = await inFront(() => signal.throwIfAborted());
  const ready = await starting;
  signal.throwIfAborted();
  if (!ready) throw Error(needsFocus);
  const away = await guard.otherScreen();
  signal.throwIfAborted();
  const now = guard.hands();
  if (
    bar.isFocused() ||
    version !== barFocusVersion ||
    !target ||
    target !== driver.active() ||
    now.clicks !== before.clicks ||
    driver.pressing()
  )
    throw Error("Paused · You took control");
  if (now.strokes !== before.strokes || driver.typing()) {
    if (!voice) throw Error("Paused · You took control");
    guard.concurrent = true;
  }
  return away;
}
// Something was heard, and it could be “stop” or a door. Find out before the
// next step. A clip ends by itself, and so does turning it into text.
async function soundsClear(signal) {
  while (live?.speech?.unclear) {
    await delay(25);
    signal.throwIfAborted();
  }
}
async function execute(
  steps,
  localOnly,
  resolveStep,
  checkCapture,
  progress,
  previewTarget,
  fromPointer,
) {
  checkCapture?.();
  if (windowOnly.active) scopedBatch(steps);
  if (typedDuringVoice()) guard.concurrent = true;
  disarm();
  if (!localOnly) shortcuts.reset();
  const token = epoch;
  const { signal } = guard;
  if (voiceHandoff) {
    const ready = await voiceHandoff;
    signal.throwIfAborted();
    if (!ready) throw Error("Paused · You took control");
  }
  // A helper can send input and then lose its reply, or its first verification
  // frame can fail. No subsequent provider error may turn that into a replay.
  const owner = request;
  const markSent = () => {
    signal.throwIfAborted();
    if (owner !== request) throw Error("Cancelled");
    markRequestSent();
  };
  const usePixels =
    windows &&
    (!!resolveStep ||
      steps.some(
        ({ action }) =>
          action.includes("click") || action === "move" || action === "scroll",
      ));
  let inputDisplay = usePixels && shared();
  const area = () =>
    inputDisplay ? monitorPixels(inputDisplay) : shared().bounds;
  let bounds = compositor ? await driver.monitor() : area();
  const position = inputDisplay ? pointer.cursor : cursor;
  const checkDisplay = () => {
    if (!inputDisplay) return;
    const current = shared();
    const now = monitorPixels(current);
    if (
      current.id !== inputDisplay.id ||
      current.scaleFactor !== inputDisplay.scaleFactor ||
      current.rotation !== inputDisplay.rotation ||
      ["x", "y", "width", "height"].some((k) => bounds[k] !== now[k])
    )
      throw Error("Display changed. Ask again.");
  };
  const split = multiple();
  // “Click” and “scroll down” are about what's under the pointer. No keys are
  // sent, so it doesn't matter which screen the keyboard is on.
  const pointed = split && workScreen.automatic && fromPointer;
  const checkPoint = (point) => {
    if (!contains(bounds, point)) throw Error(needsFocus);
  };
  let background = false,
    physical = false,
    away = false,
    // On Linux, the shared pointer is Parachute's until this step is done.
    steering = false;
  let atApp,
    typedIn,
    returned,
    previewStep,
    last = await position(),
    result = "";
  let waitInput;
  const check = async (reviewed = false) => {
    checkCapture?.();
    if (token !== epoch) throw Error("Cancelled");
    // The question just closed. Its app may not have the keyboard back yet.
    if (reviewed && process.platform === "win32") await inFront(() => check());
    if (windowOnly.active) await windowOnly.verify();
    if (split && physical && !pointed && (await guard.otherScreen()) !== away)
      throw Error(needsFocus);
    if (physical && previewTarget) await previewTarget(previewStep);
    // Read the pointer after any pending release, then verify which window
    // owns the keyboard. Both compositor lookups can take time.
    const attempt = visibility?.handoff;
    if (attempt) {
      await attempt.promise;
      signal.throwIfAborted();
    }
    const current = await position();
    checkDisplay();
    if (attempt !== visibility?.handoff)
      throw Error("Paused · You took control");
    if (attempt || returned) {
      const ready = await visibility.returned(signal, returned);
      signal.throwIfAborted();
      if (!ready) {
        if (attempt && attempt === visibility.handoff) visibility.cancelFocus();
        throw Error("Paused · You took control");
      }
      if (ready !== true) returned = ready;
    }
    if (!ownPointer && (reviewed || !steering)) last = current;
    if (!ownPointer && !steering) sawPointer(current);
    checkCapture?.();
    if (token !== epoch) throw Error("Cancelled");
    if (
      (steering && tookMouse(last, current)) ||
      bar.isFocused() ||
      (driver.typing() && !background && (physical || !guard.concurrent))
    )
      throw Error("Paused · You took control");
    if (waitInput) {
      await waitInput();
      signal.throwIfAborted();
    }
    return current;
  };
  // The work went on to another screen. An AI hasn't seen it yet, so it looks
  // before the next step. A workflow finds its next button there by itself.
  const relocated = (index) => {
    if (inputDisplay) inputDisplay = shared();
    bounds = area();
    if (!checkCapture) return false;
    result =
      "The window is on another display now, and the next image shows that display." +
      (index + 1 < steps.length ? " Remaining actions were skipped." : "");
    return true;
  };
  for (const [index, step] of steps.entries()) {
    waitInput = null;
    Object.assign(progress, { index, result });
    await soundsClear(signal);
    away = background = physical = false;
    if (steering) watchPointer(last);
    steering = false;
    let s = step;
    previewStep = step;
    if (previewTarget) await previewTarget(step);
    if (resolveStep) {
      await check();
      s = await resolveStep(step, check);
      await check();
      if (!s) continue;
      validate([s]);
      if (windowOnly.active) scopedBatch([s]);
    }
    const a = s.action;
    // A workflow wait can finish long before the next key or pointer dispatch.
    const beforeInput =
      resolveStep &&
      !["label", "line", "box"].includes(a) &&
      guard.observation?.beforeInput;
    if (beforeInput) waitInput = guard.observation.waitInput;
    if (token !== epoch) throw Error("Cancelled");
    const pointerInput = a.includes("click") || a === "scroll";
    physical = pointerInput || ["press", "type", "move", "open"].includes(a);
    if (voice && ownPointer && driver.typing()) guard.concurrent = true;
    // Without a place, it means where the person is pointing.
    if (!ownPointer && pointerInput && s.x == null) {
      await pointerRests(check);
      steering = true;
    }
    if (split && physical) {
      // Without it, a Mac can't say which window has the keyboard either.
      if (mac && a !== "open" && !trusted()) throw Error(needsAccess);
      away = !pointed && (await screenForInput(signal));
      signal.throwIfAborted();
      // On Linux there's only one pointer, and no way to press a button in a
      // window behind the one in use.
      if (away == null || (away && linux)) throw Error(needsFocus);
      if (pointerInput && s.x == null) {
        // The AI can ask to scroll while the pointer rests on another screen.
        const middle =
          !localOnly && a === "scroll" && !contains(bounds, last)
            ? await windowMiddle(bounds)
            : null;
        if (middle) s = { ...s, ...middle };
        else checkPoint(last);
      }
    }
    if (physical && (away || guard.concurrent || guard.backgroundWindow)) {
      if (windowOnly.active || localOnly || a !== "click" || s.x == null)
        throw Error(needsFocus);
      background = true;
    }
    if (
      (driver.hypr && a === "open") ||
      !["label", "line", "box", "open", "record"].includes(a)
    )
      await check();
    status(doing(s));
    // Approval may move the pointer. Preserve the original destination for
    // model clicks that omitted a position. Explicit built-in commands keep
    // their existing behavior, including the local scroll shortcut.
    if (!localOnly && a.includes("click") && s.x == null) {
      const x = ((last.x - bounds.x) * 1000) / bounds.width,
        y = ((last.y - bounds.y) * 1000) / bounds.height;
      if (!(x >= 0 && y >= 0 && x < 1000 && y < 1000))
        throw Error("Pointer outside the shared display.");
      s = { ...s, x, y };
      steering = false;
    }
    // Bind each key step before review. An earlier click may legitimately
    // select a window, but approval must never transfer to another one.
    const target =
      a === "type" || a === "press"
        ? await keyboardTarget(signal, check)
        : null;
    // The late strict control read can outlive a field change within the same
    // native window. Pin the focus seen for this action, before any approval.
    const keyFocus =
      beforeInput &&
      ["press", "type"].includes(a) &&
      (await guard.observation.focus);
    if (
      beforeInput &&
      ["press", "type"].includes(a) &&
      (!target || !keyFocus?.window || (a === "type" && !keyFocus.field?.id))
    )
      throw Error("Paused · The target changed. Ask again.");
    // An AI's text there would open Windows Search.
    if (!localOnly && a === "type" && driver.passing?.(target))
      throw Error(needsFocus);
    // A redraw or wait after typing must not hand the next key to a new
    // X11 window. A click, launch or key can intentionally change focus.
    if (typedIn && target && target !== typedIn)
      throw Error("Paused · The target changed. Ask again.");
    if (a.includes("click") || a === "open" || a === "press") typedIn = null;
    // A wait or a workflow lookup can separate the launch from the first
    // input. Check the app again once that input has its own target.
    if (physical && atApp) {
      if (!atApp()) throw Error("Paused · The target changed. Ask again.");
      atApp = null;
    }
    const checkKeys = async () => {
      const changed = "Paused · The target changed. Ask again.";
      if (
        target &&
        process.platform !== "win32" &&
        (await keyboardTarget(signal, check, target)) !== target
      )
        throw Error(changed);
      await stays?.();
      // A focus lookup can itself await a helper. Check takeover again.
      await check();
      // The window can be away for a moment. A click meanwhile still counts.
      const both = async () => {
        await check();
        await stays?.();
      };
      if (
        process.platform === "win32" &&
        (await inFront(both, target)) !== target
      )
        throw Error(changed);
      await stays?.();
      checkCapture?.();
    };
    const finalKeys = async () => {
      await beforeInput();
      await checkKeys();
      const now = await guard.focused();
      if (
        !now ||
        now.window !== keyFocus.window ||
        now.source !== keyFocus.source ||
        !isDeepStrictEqual(now.frame, keyFocus.frame) ||
        !isDeepStrictEqual(now.field, keyFocus.field)
      )
        throw Error("Paused · The target changed. Ask again.");
      if ((await keyboardTarget(signal, check, target)) !== target)
        throw Error("Paused · The target changed. Ask again.");
      await waitInput();
      signal.throwIfAborted();
    };
    // It arrives while the target is checked, and before any question.
    const p =
      s.x != null && (a === "move" || pointerInput) && gridPoint(bounds, s);
    const shown = ownPointer && p ? showPointer(s, p, bounds) : null;
    const dry = mode() === "dry-run";
    const before =
      localOnly && !(dry && dryReview(s))
        ? {}
        : await guard.before(s, check, {
            requireReview: !!resolveStep,
            reviewCost: dry,
            background,
            onDispatch: markSent,
          });
    if (token !== epoch) throw Error("Cancelled");
    if (windowOnly.active && a === "click" && !before.pressed)
      throw Error(unsupported);
    if (background && !before.pressed) throw Error(needsFocus);
    let arrived = false,
      still;
    // What the person does from here on isn't part of this step. `own` is what
    // Parachute is about to add to the counts. A Mac counts its shortcuts too.
    let hand;
    const starts = (own = {}) => {
      hand = {
        ...guard.hands(),
        scroll:
          a === "scroll"
            ? {
                x: s.x ?? ((last.x - bounds.x) * 1000) / bounds.width,
                y: s.y ?? ((last.y - bounds.y) * 1000) / bounds.height,
                // The person's own, which can be in the pictures too.
                mouse: ownPointer
                  ? () => {
                      const at = pointer.cursor();
                      return {
                        x: ((at.x - bounds.x) * 1000) / bounds.width,
                        y: ((at.y - bounds.y) * 1000) / bounds.height,
                      };
                    }
                  : undefined,
              }
            : null,
        own,
        window: frontNow(),
        there: a === "open" && alreadyThere(s.text),
        // The next keys, if any. They must not go where the person just clicked.
        keys: steps
          .slice(index + 1)
          .find(({ action }) => action === "type" || action === "press"),
      };
    };
    const finalPointer = async (place) => {
      const current = await check();
      if (driver.pressing?.() || !samePlace(current, p || place))
        throw Error("Paused · You took control");
      signal.throwIfAborted();
    };
    const clicking = async (place) => {
      if (beforeInput) {
        await beforeInput();
        await guard.recheck(before, s);
      }
      if (before.confirm) await before.confirm(place);
      if (previewTarget) await previewTarget(step, true);
      if (waitInput) {
        await finalPointer(place);
        waitInput = null;
      }
      signal.throwIfAborted();
      checkCapture?.();
      const double = a === "double_click" ? 2 : 1;
      // Windows tells that a button went down, not how often.
      starts({ clicks: mac ? double : 1 });
      markSent();
      await driver.click(place, a === "right_click" ? "right" : "left", double);
      hand.at = performance.now();
      // Look once, so the next press counts by itself.
      driver.clicks?.();
    };
    starts({ strokes: mac && a === "press" ? 1 : 0 });
    const stays = !localOnly && target ? guard.stays() : null;
    const verify = async () => {
      if (localOnly) return;
      if (token !== epoch) throw Error("Cancelled");
      if (a === "move") return guard.hover(s, before);
      const feedback = await guard.after(s, steps[index + 1], {
        arrived,
        handed: !!before.pressed,
        settle: true,
        hand,
        target: before.target,
        // Another window can get the keyboard while the page still moves. So it
        // can between a click and the text for it.
        checkTakeover:
          !ownPointer &&
          (a === "scroll" || (a.includes("click") && hand.keys && still))
            ? check
            : null,
        still,
      });
      if (feedback) result = [result, feedback].filter(Boolean).join(" ");
    };
    if (before.pressed) {
      returned = null;
      Object.assign(hand, before.hands);
      tapPointer();
      await delay(55);
      await verify();
      if (guard.unverified) break;
      continue;
    }
    if (["label", "box", "line"].includes(a)) {
      mark(s);
      continue;
    }
    if (a === "copy_region") {
      if (visibility.park()) await delay(55);
      await check();
      const data = await media("crop", s);
      await check();
      const prefix = "data:image/png;base64,";
      if (!data.startsWith(prefix)) throw Error("Expected a PNG screenshot");
      const image = new Blob(
        [Buffer.from(data.slice(prefix.length), "base64")],
        {
          type: "image/png",
        },
      );
      if (beforeInput) await beforeInput();
      if (previewTarget) await previewTarget();
      if (waitInput) await check();
      signal.throwIfAborted();
      markSent();
      await clipboard.write([new ClipboardItem({ "image/png": image })]);
      result = localOnly ? tr("Screenshot copied") : "Screenshot copied";
      continue;
    }
    if (a === "record") {
      if (beforeInput) await beforeInput();
      if (previewTarget) await previewTarget();
      if (waitInput) await check();
      signal.throwIfAborted();
      markSent();
      ui("record", s.seconds);
      const data = await media("record", s.seconds);
      if (token !== epoch) return;
      const file = path.join(
        app.getPath("videos"),
        "Parachute-" + Date.now() + ".webm",
      );
      await fs.promises.writeFile(file, Buffer.from(data));
      result = localOnly
        ? tr(mac ? "Saved to Movies" : "Saved to Videos")
        : "Saved " + path.basename(file);
      continue;
    }
    if (a === "open") {
      if (!localOnly) await check();
      if (beforeInput) await beforeInput();
      if (previewTarget) await previewTarget();
      if (waitInput) await check();
      signal.throwIfAborted();
      markSent();
      if (localOnly) {
        await openLocal(s.text, signal);
        returned = null;
        continue;
      }
      const expected = await openProgram(s.text);
      returned = null;
      if (expected) {
        atApp = () => programInFront(expected);
        hand.atApp = atApp;
      }
      await delay(220);
      if (
        split &&
        workScreen.automatic &&
        (await followedStep(a, { hand, atApp }))
      ) {
        if (relocated(index)) break;
        continue;
      }
      await verify();
      if (guard.unverified) break;
      continue;
    }
    if (a === "wait") {
      await delay(400);
      if (windowOnly.active) await check();
      continue;
    }
    if (mac && !trusted()) throw Error(needsAccess);
    if (ownPointer && (a === "move" || pointerInput)) {
      // Without a place, it means where the person is pointing.
      const at = p || (await check());
      if (p) last = p;
      await shown;
      await check();
      if (
        pointerInput &&
        visibility.park(windows ? screen.screenToDipPoint(at) : at)
      )
        await delay(35);
      if (a.includes("click") && !localOnly) {
        await guard.recheck(before, s);
        if (mac) {
          // Nothing comes forward while they are dragging.
          await pointer.free(before.verify ?? check);
          markSent(); // Bringing a window forward is itself visible input.
          if (await bringForward(at, { signal, delay }))
            await guard.cameForward(before, s);
        }
      }
      const send = async (place) => {
        if (a === "scroll" && beforeInput) await beforeInput();
        if (previewTarget) await previewTarget(step);
        checkCapture?.();
        checkDisplay();
        if (a === "scroll") {
          if (waitInput) await finalPointer(place);
          signal.throwIfAborted();
          waitInput = null;
          markSent();
          return driver.scroll(s.dy);
        }
        tapPointer();
        return clicking(place);
      };
      if (p && pointerInput) {
        await pointer.borrow(
          at,
          before.verify ?? check,
          send,
          windows && a === "scroll" ? wheelRest : undefined,
          markSent,
        );
        arrived = true;
      } else {
        await pointer.free(check);
        // A command at the pointer can outlive a screen check or a drag.
        // Check the click position and the pointer that receives the wheel.
        if (split && pointerInput) {
          checkPoint(at);
          checkPoint(pointer.cursor());
        }
        // Hovering only works while the real pointer stays there.
        if (pointerInput) await send(pointer.toScreen(at));
        else {
          markSent();
          await driver.move(pointer.toScreen(at));
        }
      }
    } else if (p) {
      steering = false;
      const start = await pointerRests(check);
      steering = true;
      const frames = config.slow ? 16 : 1;
      const verifyClick = a.includes("click") && !localOnly;
      if (pointerInput && visibility.park(p)) await delay(35);
      for (let i = 1; i <= frames; i++) {
        const next = {
          x: Math.round(start.x + ((p.x - start.x) * i) / frames),
          y: Math.round(start.y + ((p.y - start.y) * i) / frames),
        };
        // Finish a checked click in one move across the comparison area.
        // An intermediate hover can otherwise light up the button before
        // we compare it. Still catch replacements during the approach.
        const landing =
          verifyClick &&
          (i === frames ||
            (Math.abs(p.x - next.x) <= clickPatch.width / 2 &&
              Math.abs(p.y - next.y) <= clickPatch.height / 2));
        if (landing) await guard.recheck(before, s);
        await check();
        last = landing ? p : next;
        markSent();
        await driver.move(compositor ? last : screen.dipToScreenPoint(last));
        if (landing) break;
        if (frames > 1) await delay(12);
      }
      if (a.includes("click")) await delay(15);
      if (a.includes("click")) await check();
    }
    if (!ownPointer && pointerInput) {
      if (!p && visibility.park(last)) {
        await delay(35);
        await check();
      }
      if (a.includes("click")) {
        if (!p && !localOnly) {
          await guard.recheck(before, s);
          await check();
        }
        await clicking(last);
        // Without a hand on the mouse meanwhile, that's where the click went.
        // Then typing can follow into a box that was selected already.
        const clicked = performance.now();
        const there = await position();
        parked = there;
        arrived = !tookMouse(last, there);
        still = async () => {
          if (driver.x11 && (await unusedSince(clicked, signal))) return true;
          const place = await position();
          sawPointer(place);
          if (mouseMoved >= clicked) return false;
          // GNOME tells when somebody else presses a key, and that ends the
          // request. Hyprland doesn't tell. On X11, only the mouse can have moved
          // a little, or it was something else.
          if (driver.gnome) return true;
          return driver.x11 && samePlace(place, there) ? "used" : null;
        };
      }
      if (a === "scroll") {
        await check();
        if (beforeInput) await beforeInput();
        if (previewTarget) await previewTarget(step, true);
        if (waitInput) await finalPointer(last);
        signal.throwIfAborted();
        // The X server counts this wheel as activity. Keep normal outcome and
        // takeover checks, not the idle interval that ended at this dispatch.
        waitInput = null;
        markSent();
        await driver.scroll(s.dy);
      }
      // It arrived. Where the mouse goes now makes no difference to it.
      steering = false;
      watchPointer(last);
    }
    if (a === "press") {
      await checkKeys();
      if (beforeInput) await finalKeys();
      waitInput = null;
      // Otherwise our global stop shortcut intercepts Escape before it
      // reaches the active app (e.g. leaving a text box in Excalidraw).
      const sendEscape =
        s.text.trim().toLowerCase() === "escape" &&
        globalShortcut.isRegistered("Escape");
      if (sendEscape) globalShortcut.unregister("Escape");
      try {
        markSent();
        await driver.press(s.text, signal, target);
        // A text expander or a keyboard remapper looks at each key first and
        // passes it on a moment later. Until then, our shortcut would catch it
        // and end this request.
        if (sendEscape) await delay(150);
      } finally {
        if (sendEscape && token === epoch && (busy || voice)) watchEscape();
      }
    }
    // Recheck immediately before the first text event, not once per character.
    // Existing focus, field and Stop checks still guard the rest of the text.
    let beforeText = beforeInput;
    const checkText = async () => {
      await finalKeys();
      beforeText = null;
      waitInput = null;
    };
    if (a === "type" && driver.gnome && !(await driver.typable(s.text)))
      // Terminals paste from the selection, other apps from the clipboard.
      await paste(s.text, {
        places: [clipboard, clipboard.selection],
        ClipboardItem,
        signal,
        onWrite: markSent,
        beforeSend: async () => {
          await delay(60);
          await checkKeys();
        },
        send: async () => {
          if (beforeText) await checkText();
          await driver.paste();
          await delay(250);
        },
      });
    else if (a === "type" && process.platform === "win32")
      await typeWindowsText(
        s.text,
        driver,
        async () => {
          await check();
          await stays?.();
          checkCapture?.();
          if (beforeText) await checkText();
        },
        (ms) => {
          if (!localOnly && token === epoch) live?.typingPause?.(ms);
          return delay(ms);
        },
        target,
        markSent,
      );
    else if (a === "type" && linux && driver.keyboardTarget) {
      // These desktops deliver each key to the current window. Never
      // queue the rest of the text while a focus change could redirect it.
      const gap = 12;
      await checkKeys();
      await typeLiterally(driver, delay, async () => {
        await driver.letters?.(s.text);
        for (const character of s.text) {
          const start = performance.now();
          await checkKeys();
          const first = beforeText;
          if (first) await finalKeys();
          signal.throwIfAborted();
          // X11 can wait again to prepare a keymap. Keep the strict checks
          // through its last callback; its own first key then ends the wait.
          markSent();
          await driver.type(
            character,
            signal,
            target,
            first ? finalKeys : check,
          );
          if (first) beforeText = waitInput = null;
          if (!localOnly && token === epoch)
            live?.typingPause?.(performance.now() - start + gap);
          await delay(gap);
        }
      });
      // A switch during the last key must stop even a single-character step.
      await checkKeys();
      typedIn = target;
    } else if (a === "type") {
      for (const chunk of windowOnly.active
        ? scopedText(s.text, mac)
        : mac
          ? macText(s.text)
          : driver.gnome
            ? s.text.match(/.{1,60}/gsu)
            : [s.text]) {
        await checkKeys();
        if (beforeText) await checkText();
        markSent();
        await driver.type(chunk, signal);
        await delay(mac ? macRest(chunk) : 12);
      }
    }
    // Release the bar handoff, never the target bound to this Dry run batch.
    if (a.includes("click") || a === "press") returned = null;
    if (a === "type") {
      guard.wrote(s.text);
      // On X11, Parachute's own keys count as use too.
      hand.at = performance.now();
    }
    if (!localOnly) await delay(config.slow ? 250 : 55);
    await verify();
    if (
      split &&
      workScreen.automatic &&
      !localOnly &&
      !background &&
      !guard.concurrent &&
      (a.includes("click") || a === "press") &&
      (await followedStep(a, { hand })) &&
      relocated(index)
    )
      break;
    if (guard.unverified) break;
  }
  return result;
}
// The model ChatGPT picked when nobody chose one.
let chosen = "";
function configured() {
  return Boolean(desktopProvider(config, providerEnv));
}
// Whether the private AI needs long for a picture on this computer. It stays
// true when the connection closes and opens again.
const privatePace = { slow: false };
function connect() {
  if (waylandOnly) throw Error(tr(localOnlyMessage));
  if (!configured())
    throw Error(
      tr(
        "Choose a connection in Settings and save before sharing your screen.",
      ),
    );
  clearTimeout(idleTimer);
  if (live) return live;
  const mode = provider();
  const key = apiKey();
  if (slots[mode] && mode !== "custom" && !key)
    throw Error("Check your " + serviceName(mode) + " API key.");
  const Client = {
    anthropic: Anthropic,
    chatgpt: Subscription,
    openai: OpenAI,
    google: Google,
    api: Live,
    gemini: Gemini,
    routerlive: Gemini,
    here: LocalVision,
    ollama: LocalVision,
    studio: LocalVision,
    minicpm: MiniCPM,
    openrouter: config.routerAudio ? OpenRouter : OpenRouterText,
    trustedrouter: TrustedRouter,
    vercel: Vercel,
    deepseek: DeepSeek,
    custom: CustomGateway,
  }[mode];
  let settled;
  // Only when a request is on its way. While somebody is still talking, the
  // bar stays, with Stop in reach.
  function prepare() {
    if (!reviewing() && visibility.park()) {
      presence?.setToolTip(voice ? listeningTip() : tr("Parachute · Working"));
      // A button's name shows below it, in a window of its own. Hyprland fades
      // that out for 0.15 seconds after the bar is gone.
      const named =
        driver.hypr && contains(bar.getBounds(), screen.getCursorScreenPoint());
      // Windows still sends pictures with the bar for a moment. Parachute would
      // take it for a change on the screen and not send the step.
      settled = delay(named ? 200 : windows ? pictureLag : 55);
      // By then the system has let go of the bar.
      redraw?.soon(30);
    }
  }
  // The image stays bound to its original target while the bar is visible.
  // A click on the bar, even if focus later moves away, stops this request.
  function showStop() {
    if (!visibility?.parked || reviewing()) return;
    const token = epoch;
    const version = barFocusVersion;
    visibility.restore(true, voice ? voiceSession : undefined);
    const { handoff } = visibility;
    return async () => {
      // The bar can have the keyboard for a moment until Hyprland returns it.
      const returned = !handoff || (await handoff.promise);
      const check = () => {
        if (token !== epoch || bar.isDestroyed() || reviewing())
          throw Error("Cancelled");
        if (!returned || bar.isFocused() || version !== barFocusVersion)
          throw Error("Paused · You took control");
      };
      check();
      prepare();
      await settled;
      check();
    };
  }
  // The AI can answer before its last click shows. Hide the bar as for any other
  // picture, and look again.
  async function lookLate(token) {
    await hideThinkingBar();
    if (token !== epoch || reviewing()) return;
    prepare();
    await settled;
    if (token === epoch) await guard.late();
  }
  function offerStop(token) {
    if (token !== epoch || !visibility?.parked) return;
    clearTimeout(thinkingTimer);
    thinkingTimer = setTimeout(() => {
      if (token === epoch && !reviewing() && executing !== token)
        beforeNextStep = showStop();
    }, 600);
  }
  const sessionMode = controlMode(config.controlMode);
  const guide = sessionMode === "guide";
  // A late callback from a closed connection must never bind or act on the
  // next connection's identical-looking desktop.
  let client;
  const currentClient = () => {
    if (!client || live !== client) throw Error("Cancelled");
  };
  client = new Client(key, {
    prepare,
    tr: trace,
    provider: mode,
    controlMode: sessionMode,
    model: modelSettings(config, providerEnv)[mode],
    ...(mode === "custom" ? { baseUrl: config.customBaseUrl } : {}),
    ...(mode === "here"
      ? {
          server: () => onDevice.start(),
          restart: (url) => onDevice.server.restart(url),
          pace: privatePace,
          smaller: (frame) =>
            jpeg(nativeImage.createFromDataURL(frame), 78, 1024),
        }
      : {}),
    speed: config.speed,
    selected: (model, models) => {
      // A client can report its initial model synchronously in its constructor.
      if (client && live !== client) return;
      chosen = model;
      heardBy(models);
      refreshSettings();
    },
    audioEnabled: !!config.routerAudio,
    localVoice: mode === "chatgpt" && !!config.localVoice,
    language: languageCode(config.language),
    preferences: [
      languageInstructions(config.language),
      config.preferences,
      // Request/response clients build their own Guide system prompt. Live
      // connections and the subscription take the same rule as an instruction.
      guide && (isLive(mode) || mode === "chatgpt") && guideInstructions,
      sessionMode === "dry-run" &&
        "Dry run: the user reviews each proposed group before it runs. A proposal is not a completed action. Wait for the tool result before describing what happened.",
      windowOnly.active &&
        (guide
          ? "Only the selected window is shared."
          : "Only the selected window is shared. Use single native buttons at their centers, plain text or navigation keys. Use Page Up and Page Down to scroll. No global shortcuts, pointer gestures, app launches, clipboard or recording."),
    ]
      .filter(Boolean)
      .join("\n"),
    cancel: () => {
      if (live === client) cancel();
    },
    working: () => busy,
    shortcuts,
    // Only current, final local transcripts reach this hook. Consume Stop
    // before remembering a request, running a workflow or taking a picture.
    workflow: (text, spokenTurn) => {
      // Fixed bar-only advice is safe even for a late transcript. Only its
      // owning client may clear the request or reach an operational command.
      const barOnly = taskCommand(text)
        ? "Type task commands in the bar."
        : learningCommand(text)
          ? "Type workflow learning commands in the bar."
          : desktopCommand(text)
            ? "Type computer commands in the bar."
            : browserCommand(text)
              ? "Type browser commands in the bar."
              : "";
      if (barOnly) {
        if (live === client) {
          request = null;
          followUp = undefined;
        }
        return tr(barOnly);
      }
      if (live !== client) return tr("Cancelled");
      if (spokenStop(text)) {
        stop();
        return tr("Stopped");
      }
      const line = rememberLine(text);
      if (line !== undefined) {
        if (live !== client || !voice || hearsDirectly())
          return tr("Cancelled");
        return rememberInstruction(line);
      }
      rememberRequest(
        text,
        voice && live === client && !hearsDirectly() ? spokenTurn : undefined,
      );
      acted = false;
      if (!isWorkflow(text)) return undefined;
      return inPlace(() => runWorkflow(text, true));
    },
    controlRefs: !guide && namesShared(),
    observe: (frame, share = true) => {
      currentClient();
      return guard.observe(frame, share && namesShared(), { pointOnly: guide });
    },
    bind: (frame) => {
      currentClient();
      return bindScreen(frame, {
        display: left.pictures.includes(frame) ? left.display : shared(),
        guard,
        act,
        shared,
        reviewing,
        reviewCount,
        previewRead:
          controlMode(config.controlMode) === "dry-run"
            ? (step, crop) =>
                withMode([step], crop, { desktop: true, bind: bindPreview })
            : undefined,
        media,
        patchMatches,
      });
    },
    zoom: async (box, _frame, bound) => {
      currentClient();
      const token = epoch;
      const hiding = hideThinkingBar();
      if (hiding) await hiding;
      if (token !== epoch || reviewing()) throw Error("Cancelled");
      const shot = await bound.zoom(box);
      offerStop(token);
      return shot;
    },
    point: (text) => {
      currentClient();
      return inPlace(() => guard.point(text, config.language));
    },
    partial: (text) => {
      if (client && live === client) ui("partial", text);
    },
    numbers: (text) => {
      currentClient();
      const command = numberCommand(text, numbers.active, config.language);
      if (command !== undefined) return navigate(command);
      numbers.clear();
    },
    act: async (steps, localOnly) => {
      currentClient();
      if (!localOnly) return act(steps);
      checkMode(controlMode(config.controlMode), steps);
      const token = epoch;
      await followScreen({ pointer: atPointer(steps) });
      if (token !== epoch) throw Error("Cancelled");
      if (!steps.some(needsReview)) return act(steps, true);
      // A sensitive spoken command goes straight to the desktop checks,
      // without a model frame to move the bar out of the review picture.
      prepare();
      await settled;
      if (token !== epoch) throw Error("Cancelled");
      return act(steps);
    },
    done: (message, spokenTurn) => {
      if (
        live !== client ||
        (spokenTurn &&
          (spokenTurn.aborted || request?.spokenTurn !== spokenTurn))
      )
        return;
      const spoken = !!spokenTurn;
      if (request) request.spokenTurn = undefined;
      waiting = false;
      // Provider prose is data, not a host pause signal. A local workflow can
      // return the host's pause as its result; it still has no model retry.
      if (
        request &&
        isWorkflow(request.text) &&
        message.startsWith("Paused · ")
      )
        return stop(message);
      // It ended without a word although a step is still missing.
      if (guard.unfinished && /^done[.!]?$/i.test(message))
        return stop("Paused · The target changed. Ask again.");
      // After doing something, a few words are enough. An answer stays open.
      const end = () =>
        finish(
          tr(message),
          acted && message.length <= 48 && !/[\n?]|^Paused\b/.test(message)
            ? "done"
            : "reply",
          spoken,
        );
      // A workflow stopped at the step it couldn't confirm. That stays so.
      if (!guard.uncertain || lesson || ranHere(request)) return end();
      const token = epoch;
      return lookLate(token)
        .catch(() => {})
        .then(() => token === epoch && end());
    },
    // A door or a cough isn't a request that went wrong.
    missed: (brief) => {
      if (live === client)
        finish(brief ? "" : tr("Didn’t catch that. Try again?"), "missed");
    },
    preview: () => visibility?.restore(true, voice ? voiceSession : undefined),
    // Local models already request Stop immediately.
    showStop: () => {
      // Inspecting the picture may have taken long enough to show it already.
      // Keep the original focus check, including any click since then.
      const hide = beforeNextStep;
      clearThinkingBar();
      return hide ?? showStop();
    },
    error: (message) => {
      if (live !== client) return;
      if (waiting || voice) return stop(message);
      // Nothing was asked of it. An answer stays, and the next request
      // connects again.
      if (live === client) live = null;
    },
    status: (text) => {
      if (live !== client) return;
      // Somebody says something new in a live conversation. There are no words
      // to keep, and what was typed before must not stand in for them.
      if (request && hearsDirectly() && (text === "Listening…" || !busy))
        request = undefined;
      if (text === "Listening…") {
        // New speech interrupts the previous task before it can finish and
        // return the bar. Restore it without taking the keyboard back.
        handBack();
        visibility?.restore(true, voice ? voiceSession : undefined);
        hearing = true;
      }
      busy = waiting = true;
      ui("busy", true);
      watchEscape();
      progress(text);
    },
    displayVersion: () => displayVersion,
    frame: async (background = false, working = false) => {
      if (live !== client) return "";
      const token = epoch;
      // A live conversation follows the person too, but only between requests.
      if (background !== true) await followScreen();
      else if (!working && idleDisplay()) await followScreen({ idle: true });
      if (token !== epoch || reviewing()) return "";
      const version = displayVersion;
      // Keep the sharing indicator and Stop button visible between commands.
      if (background !== true) {
        const hiding = hideThinkingBar();
        if (hiding) await hiding;
        if (token !== epoch || reviewing()) return "";
        prepare();
      }
      await settled;
      if (background !== true) {
        await voiceHandoff;
        await rested();
      }
      if (token !== epoch || reviewing()) return "";
      const count = reviewCount();
      countInput();
      // Only a continuous Live session has idle samples before a request.
      let phase;
      if (
        windows &&
        background === true &&
        liveModels[mode] &&
        !windowOnly.active
      )
        phase = working ? "request" : "listening";
      // A picture from a moment ago comes with the counts from back then.
      const { frame, hands } = (!windowOnly.active &&
        background !== true &&
        guard.takeFrame()) || {
        hands: guard.hands(),
        frame: await media("frame", phase),
      };
      if (version !== displayVersion) return "";
      if (token === epoch && (background !== true || working))
        guard.saw(frame, hands);
      if (token !== epoch || count !== reviewCount() || reviewing()) return "";
      if (background !== true) offerStop(token);
      pictures = [frame, ...pictures].slice(0, 2);
      return frame;
    },
    arm,
  });
  return (live = client);
}
ipcMain.handle("settings", (event) => {
  if (ours(event)) return settings();
});
const links = {
  anthropic: "https://platform.claude.com/keys/api-keys",
  openai: "https://platform.openai.com/api-keys",
  google: "https://aistudio.google.com/apikey",
  openrouter: "https://openrouter.ai/settings/keys",
  vercel:
    "https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai-gateway%2Fapi-keys&title=AI+Gateway+API+Keys",
  deepseek: "https://platform.deepseek.com/api_keys",
  trustedrouter: "https://trustedrouter.com/console/api-keys",
  voiceGuide:
    "https://github.com/stefanoromang/parachute/blob/main/docs/local.md#add-voice-with-whisper",
};
handle("getKey", (id) => {
  if (Object.hasOwn(links, id)) return shell.openExternal(links[id]);
});
ipcMain.on("resize", (event, width, height) => {
  if (
    !bar ||
    bar.isDestroyed() ||
    event.sender !== bar.webContents ||
    !Number.isFinite(width) ||
    !Number.isFinite(height)
  )
    return;
  position({ width, height });
});
ipcMain.on("stop", (event, reason) => {
  if (setup?.trial)
    return setup.failedTrial(microphoneOff() ? "microphone" : "");
  if (event.sender === bar?.webContents && reason === "microphone")
    return stop("Voice stopped. Check your microphone and try again.");
  stop();
});
ipcMain.on("answerSpeechEnded", (event, id) => {
  if (!fromBar(event) || !Number.isSafeInteger(id) || id !== readingSession)
    return;
  readingSession = undefined;
  if (!busy && !voice && !numbers.active) globalShortcut.unregister("Escape");
  presence?.setToolTip("Parachute");
});
ipcMain.on("quit", (event) => {
  if (event.sender === bar?.webContents) app.quit();
});
ipcMain.on("hide", () => {
  // Don't briefly restore a parked window on an explicit hide.
  visibility?.cancelFocus?.();
  if (visibility) visibility.parked = false;
  stop();
  if (!bar.isDestroyed()) hideBar();
});
ipcMain.on("audio", (event, bytes) => {
  if (setup?.trial) return setup.audio(bytes);
  if (!fromBar(event) || !voice) return;
  // While a question is open, nothing said reaches the AI.
  if (reviewing()) answer?.audio(bytes);
  else live?.audio(bytes);
});
function automaticVoiceAllowed() {
  return (
    configured() &&
    listensOnOpen(config, { voiceHere: !!whisper, direct: hearsDirectly() }) ===
      true
  );
}
function voiceOfferCurrent(offer, event, id, sameMicrophone = false) {
  return (
    !!offer &&
    offer.id === id &&
    offer.epoch === epoch &&
    offer.owner === request &&
    offer.provider === provider() &&
    offer.voiceSession === voiceSession &&
    offer.reviews === reviewCount() &&
    fromBar(event) &&
    bar.isVisible() &&
    bar.isFocused() &&
    !busy &&
    !waiting &&
    voice === sameMicrophone &&
    !reviewing() &&
    readingSession === undefined &&
    executing === undefined &&
    !lesson &&
    !confirmUpdate &&
    !setup?.active &&
    !setup?.trial &&
    !windowOnly.active &&
    config.voice !== false &&
    configured()
  );
}
ipcMain.handle("voice", async (event, automatic = false, trialId, retryId) => {
  if (event.sender !== bar?.webContents || typeof automatic !== "boolean")
    return;
  if (
    automatic &&
    (!fromBar(event) ||
      !bar.isVisible() ||
      !bar.isFocused() ||
      !config.onboarded ||
      busy ||
      voice ||
      waiting ||
      reviewing() ||
      setup?.active ||
      setup?.trial ||
      followUp ||
      !automaticVoiceAllowed() ||
      !["ready", "test"].includes(permissionState().mic))
  )
    return;
  // A delayed trial request must never open a regular voice session.
  if (trialId !== undefined && (!setup?.trial || trialId !== setup.trialId))
    return;
  if (retryId !== undefined) {
    if (
      !fromBar(event) ||
      followUp?.act !== "startingVoice" ||
      followUp.id !== retryId
    )
      return;
    const offer = followUp;
    followUp = undefined;
    if (
      automatic !== false ||
      trialId !== undefined ||
      !voiceOfferCurrent(offer, event, retryId)
    )
      return;
  }
  followUp = undefined; // A different start also retires an older retry.
  if (readingSession !== undefined) {
    if (automatic === true) return;
    // Retire the old grant before permission or device startup can await.
    ui("skipReading", readingSession);
    readingSession = undefined;
  }
  // Trying the voice in setup uses the same microphone, and nothing else.
  if (setup?.trial) {
    if (mac) {
      const { trial } = setup;
      const allowed = await requestMicrophone(systemPreferences, null).then(
        () => true,
        () => false,
      );
      if (setup.trial !== trial) return;
      if (!allowed) return setup.failedTrial("microphone");
    }
    return { capture: false, rate: 16000 };
  }
  // Setup already sent “listen”, which silences the cue before its trial.
  // A regular start from the bar need not have received that event.
  ui("quietAppearance");
  const requested = epoch;
  try {
    return await startListening(requested, automatic === true);
  } catch (error) {
    if (requested === epoch) stop(error.message);
  }
});
async function startListening(requested, automatic) {
  if (requested !== epoch || (automatic && !automaticVoiceAllowed())) return;
  if (instructionReview && !instructionReview.aborted) return;
  if (windowOnly.active) {
    if (!automatic)
      end("note", tr("Type your request while One window only is on."));
    return;
  }
  if (lesson) return;
  if (waylandOnly) throw Error(localOnlyMessage);
  if (config.voice === false) return;
  if (!configured()) {
    setup.open("ai");
    return;
  }
  if (!hearsDirectly() && !whisperLanguage(config.language))
    throw Error(
      "Parachute can’t turn this language into text on this computer yet. Type instead, or choose another language.",
    );
  if (mac)
    await requestMicrophone(systemPreferences, null).catch((error) => {
      // Opening at login shouldn't greet anyone with a problem.
      if (automatic) return Promise.reject(Error("Cancelled"));
      throw error;
    });
  // Don't wait for the speech program first, only to be refused.
  if (windows && microphoneOff()) {
    if (automatic) return;
    throw Error("Voice stopped. Check your microphone and try again.");
  }
  if (requested !== epoch || (automatic && !automaticVoiceAllowed())) return;
  request = undefined;
  sentWithoutWords = false;
  driver.beginInput?.();
  guard.access.warm?.();
  waiting = true;
  const client = connect();
  const stillWanted = () => {
    if (requested !== epoch || live !== client) return false;
    if (!automatic || automaticVoiceAllowed()) return true;
    stop(); // Permission changed while this client was becoming ready.
    return false;
  };
  if (requested !== epoch) return;
  if (!client.speech?.recognize) numbers.clear();
  if (client.voiceReady) {
    watchEscape();
    busy = true;
    ui("busy", true);
    status(
      hearsDirectly()
        ? tr("Connecting to {service}", {
            service: serviceName(provider(), config.customBaseUrl),
          })
        : tr("Starting voice…"),
    );
    try {
      await client.voiceReady();
    } catch (error) {
      if (!stillWanted()) return;
      // The voice handler reports other failures only while this request is
      // current. Stopping here would make the failure look like a cancellation.
      if (!(error instanceof WhisperUnavailable)) throw error;
      stop();
      end("notice", {
        title: tr("Voice couldn’t start"),
        text: tr(error.text, { url: endpoint("whisper") }),
        left: { label: tr("Type instead"), act: "dismiss" },
        right: { label: tr("Try again"), act: "listen" },
      });
      return;
    }
    // A newer request may be running by now.
    if (!stillWanted()) return;
    busy = false;
  }
  const target = origin();
  holding = automatic && !linux && !hearsDirectly() && bar.isFocused();
  const version = barFocusVersion;
  let released = true;
  try {
    if (!holding && (await release())?.forced)
      released = await voiceReleased(target, version, requested);
  } catch (e) {
    // Stop closes the GNOME session that release() was waiting for.
    if (requested === epoch) throw e;
  }
  if (!stillWanted()) return;
  // Windows wouldn't let go of the bar at first. Make sure that the window
  // people came from has the keyboard. A later refocus still interrupts.
  if (!released) {
    stop("Paused · Click the window you want to use, then try again.");
    return;
  }
  voice = true;
  ui("busy", false);
  presence?.setToolTip(listeningTip());
  watchEscape();
  return {
    capture: !compositor,
    rate: client.rate || 24000,
    voiceSession: ++voiceSession,
  };
}
// Prepare the local CLI during typing. No microphone, frames or prompt are sent.
ipcMain.on("warm", () => {
  if (lesson || waylandOnly) return;
  // Stop ended the reader that tells where keys go. Starting it reads nothing.
  guard.access.warm?.();
  if (!configured() || provider() !== "chatgpt" || live || busy || voice)
    return;
  try {
    const candidate = connect();
    idleTimer = setTimeout(() => {
      if (live === candidate) {
        candidate.close();
        live = null;
      }
    }, 90000);
  } catch {
    // Reported when they send the request.
  }
});
function writeWorkflow(step, save) {
  const { signal } = guard;
  return withMode(
    [step],
    async () => {
      if (mode() === "dry-run" && step.action === "delete workflow") {
        const allowed = await guard.approve({
          step,
          signal,
          kind: "delete",
          hand: true,
          panelDisplay: primary(),
        });
        signal.throwIfAborted();
        if (!allowed) throw Error("Preview cancelled.");
      }
      return save();
    },
    { signal },
  );
}
function runWorkflow(input, voice, failed) {
  shortcuts.reset();
  numbers.clear();
  const perform = () =>
    workflow(input, {
      directory: app.getPath("userData"),
      tr,
      voice,
      guard,
      write: writeWorkflow,
      run: (steps, resolveStep) => {
        // The bar can retain focus on Windows when no other window is open.
        // Pure labels use the same validated path as a direct overlay command.
        // Even one non-label step requires takeover checks from the start.
        if (steps.every((step) => step.action === "label")) return act(steps);
        return runBatch(steps, false, resolveStep);
      },
    });
  // File management replies can contain workflow names. Track replay only.
  const result = managesWorkflows(input)
    ? perform()
    : trackActivity("Workflow", "run", guard.signal, perform, () =>
        batchOutcome(guard, "Completed"),
      );
  return result.catch((error) => {
    failed?.();
    return error.message;
  });
}
// Only direct bar submissions can run these commands. Never fall through
// to model requests, numbered controls or the normal desktop driver.
async function waylandCommand(event, input) {
  if (!bar?.isFocused() || event.sender !== bar.webContents) return;
  const step = shortcuts.match(input, config.language);
  if (!["scroll", "copy_region", "open", "label"].includes(step?.action))
    return end("note", tr(localOnlyMessage));
  cancel();
  const token = epoch;
  busy = true;
  ui("busy", true);
  try {
    validate([step]);
    const target = previous;
    const { signal } = guard;
    const stillInBar = () => {
      if ((step.action !== "label" && previous !== target) || !bar.isFocused())
        throw Error("Paused · The target changed. Ask again.");
    };
    await withMode(
      [step],
      async () => {
        if (step.action === "open" || step.action === "label") {
          bar.hide();
          if (mode() === "dry-run" && step.action === "open") {
            await delay(50, undefined, { signal });
            if (!isDeepStrictEqual(target, await wayland.target(signal)))
              throw Error("Paused · The target changed. Ask again.");
            signal.throwIfAborted();
          }
          if (step.action === "open") {
            markRequestSent();
            await openLocal(step.text, guard.signal);
          } else mark(step);
        } else {
          if (previous?.error) throw previous.error;
          if (!previous)
            throw Error("Focus a window before opening Parachute.");
          markRequestSent();
          await wayland.send(step, previous, guard.signal, () => {
            if (!bar.isFocused() || !previous)
              throw Error("Paused · The target changed. Ask again.");
            bar.hide();
          });
        }
      },
      { signal, check: stillInBar },
    );
    if (token !== epoch) return;
    shortcuts.completed(step);
    finish(tr(step.action === "copy_region" ? "Screenshot copied" : "Done"));
  } catch (e) {
    if (token === epoch) stop(e.message);
  }
}
// Wait until the keys that started this are up and a window has the keyboard.
// Windows can name none for a moment, or the taskbar, but another one, or
// anything else the person presses, is a takeover. `window` is the one that was
// given the keyboard. Without it, the first one that shows up has to stay.
async function waitKeys(lifted, { signal, window, releasing, ...options }) {
  const origin = screen.getCursorScreenPoint();
  // A forced Windows handoff may be acknowledged by the OS before Electron
  // reports the blur. Nothing can run until both agree. A new focus event
  // always wins, even if it comes between samples.
  let waitingForBlur = releasing !== undefined;
  const interrupted = () => {
    if (bar?.isDestroyed()) return true;
    const focused = bar?.isFocused();
    if (!focused) waitingForBlur = false;
    let now = driver.active();
    if (now && now !== window && driver.passing?.(now)) now = null;
    window ||= now;
    return (
      (focused && !waitingForBlur) ||
      (releasing !== undefined && releasing !== barFocusVersion) ||
      (!!now && now !== window) ||
      tookMouse(origin, screen.getCursorScreenPoint())
    );
  };
  await lifted({
    ...options,
    signal,
    interrupted,
    ready: () => !waitingForBlur,
  });
  const now = await inFront(() => {
    signal.throwIfAborted();
    if (interrupted() || driver.typing() || driver.pressing())
      throw Error("Paused · You took control");
  }, window);
  if (!now || (window && now !== window))
    throw Error("Paused · The target changed. Ask again.");
}
// These commands are typed directly into the bar. They never enter the
// model conversation, workflow files, or the bar's retry path.
async function runBrowser(command) {
  if (reviewing()) return;
  request = undefined;
  stop();
  const { signal } = guard;
  const token = epoch;
  busy = true;
  ui("busy", true);
  watchEscape();
  countInput();
  let closedWindow = false;
  let hands = guard.hands();
  const check = () => {
    signal.throwIfAborted();
    const now = guard.hands();
    return (
      token === epoch &&
      hands.clicks === now.clicks &&
      hands.strokes === now.strokes
    );
  };
  try {
    if (command.action === "invalid")
      return finish(tr(browserMessage("refused")), "reply");
    await trackActivity(
      "Browser",
      command.action,
      signal,
      async () => {
        const step = {
          ...command,
          action:
            { open: "open site", close: "close site" }[command.action] ||
            "browser " + command.action,
        };
        checkMode(mode(), [step]);
        if (["open", "close"].includes(command.action)) {
          const target = mode() === "dry-run" ? browser.target() : null;
          if (command.action === "close" && Array.isArray(target))
            step.origin = new URL(target[1]).origin;
          await withMode(
            [step],
            () => {
              if (command.action === "open")
                return browser.open(command.url, { signal });
              closedWindow = browser.isOpen();
              browser.close();
            },
            {
              signal,
              bind: () => {
                return () => {
                  if (!isDeepStrictEqual(target, browser.target()))
                    throw Error("Paused · The target changed. Ask again.");
                };
              },
            },
          );
        } else
          await browser.perform(command, {
            signal,
            check,
            preview:
              mode() !== "dry-run"
                ? undefined
                : async ({ origin, signal: local }) => {
                    try {
                      return await withMode(
                        [{ ...step, origin }],
                        () => {
                          hands = guard.hands();
                          return true;
                        },
                        { signal: local },
                      );
                    } catch {
                      return false;
                    }
                  },
            approve: async (control) => {
              const globalKeys = driver.approvalKeys
                ? await driver.approvalKeys(signal).catch(() => false)
                : !driver.gnome;
              if (!check()) return false;
              const accepted = await approve(browserProposal(control), tr, {
                locale,
                display: primary(),
                anchor: layout.anchor(),
                globalKeys,
                onStop: () => stop(),
                onVisible: (visible) => {
                  ui("review", visible);
                  visibility.review(visible);
                },
              });
              // The answer belongs to this review. Any click or key after it
              // invalidates the approval before dispatch in the isolated page.
              hands = guard.hands();
              return accepted === true && !signal.aborted;
            },
          });
      },
      () =>
        command.action === "close"
          ? closedWindow
            ? "Completed"
            : "No change"
          : ["select", "open"].includes(command.action)
            ? "Completed"
            : "Sent",
    );
    if (token === epoch && !signal.aborted) finish(tr("Done"));
  } catch (error) {
    if (token !== epoch || signal.aborted) return;
    if (
      [
        guideNotice,
        "Preview cancelled.",
        "Paused · The target changed. Ask again.",
        "Paused · You took control",
      ].includes(error.message)
    )
      return finish(tr(error.message), "note");
    finish(
      tr(browserMessage(error?.code)),
      error?.code === "cancelled" ? "note" : "reply",
    );
  }
}
// Learning is scoped to explicit typed tasks. Stop, a failed task and
// inactivity all discard the current lesson, including its retry request.
let lesson, lessonTimer;
let editorSequence = 0;
function forgetLesson() {
  if (!lesson) return;
  clearTimeout(lessonTimer);
  lesson = undefined;
  request = null;
  ui("lesson", null);
}
function showProgress() {
  ui("lesson", { count: lesson.lines.length });
  clearTimeout(lessonTimer);
  lessonTimer = setTimeout(
    () => {
      if (busy) return;
      forgetLesson();
      end("note", tr("Workflow draft discarded."));
    },
    5 * 60 * 1000,
  );
  lessonTimer.unref?.();
}
async function saveLesson(input, current) {
  current.saving = true;
  try {
    const saved = await workflow(input, {
      directory: app.getPath("userData"),
      tr,
      draft: true,
      write: (step, save) =>
        withMode([step], save, {
          check: () => {
            if (current !== lesson) throw Error("Cancelled");
          },
        }),
    });
    if (current !== lesson) return;
    forgetLesson();
    end("done", saved);
  } catch (error) {
    if (current !== lesson) return;
    current.saving = false;
    if (error.message === guideNotice || error.message === "Preview cancelled.")
      return end("note", tr(error.message));
    end(
      "reply",
      error.message === "This workflow already exists."
        ? tr(
            "That name is taken. Change it or press Escape to discard the draft.",
          )
        : error.code
          ? tr(
              "Couldn’t save the workflow. Check that Parachute can write to its data folder.",
            )
          : tr(
              "Check the name and steps. Use {{text}} for typing. Escape discards the draft.",
            ),
    );
  }
}
function manageLearning(input, editor) {
  // An edit in flight during Stop must never become a new task or a
  // submission for another draft, even if the entire prefix was deleted.
  if (editor !== lesson?.editor || lesson?.saving) return true;
  const command = learningCommand(input);
  if (!command && !lesson) return false;
  if (command?.action === "cancel") {
    request = null;
    stop();
    end("note", tr("Workflow draft discarded."));
    return true;
  }
  if (busy || reviewing()) return true;
  if (lesson?.editor) return saveLesson(input, lesson);
  if (!command && !isWorkflow(input)) return false;
  request = null;
  if (windowOnly.active && command?.action === "learn") {
    end("note", tr("Workflow learning is unavailable in One window only."));
    return true;
  }
  if (!lesson && command?.action === "learn") {
    stop();
    if (mode() === "guide") {
      end("note", tr(guideNotice));
      return true;
    }
    if (mode() === "dry-run") {
      const { signal } = guard;
      watchEscape();
      return withMode(
        [{ action: "learn workflow", name: command.name }],
        () => startLesson(command.name),
        { signal },
      ).catch((error) => {
        if (!signal.aborted) stop(error.message);
      });
    }
    startLesson(command.name);
  } else if (lesson && command?.action === "review") {
    const draft = lesson.draft();
    if (!draft) {
      end("reply", tr("Try a command like “scroll down” first."));
      return true;
    }
    const list = lesson.lines.map((line) => "- " + line).join("\n");
    stop();
    lesson = { editor: ++editorSequence };
    end(
      "reply",
      tr("Edit the command above. Enter saves it. Escape discards it.") +
        "\n" +
        list,
    );
    ui("lesson", { draft, editor: lesson.editor });
  } else {
    end(
      "reply",
      lesson
        ? tr("Type “review workflow” or “cancel workflow” first.")
        : tr("Type “learn workflow” followed by a short name."),
    );
  }
  return true;
}
function startLesson(name) {
  lesson = new WorkflowLesson(name);
  showProgress();
  const help = tr(
    "Type commands, then “review workflow”. Text and clicks become placeholders. Escape discards the draft.",
  );
  end(
    "reply",
    configured()
      ? help +
          "\n" +
          tr("Other requests can share your screen with {service}.", {
            service: tr(serviceName(provider(), config.customBaseUrl)),
          })
      : help,
  );
}
async function computerCommand(task) {
  if (reviewing()) return;
  const intended = candidate;
  stop();
  request = undefined;
  if (task === "check") return ui("open", "access");
  if (task !== "window")
    return end("note", tr("Type “use this window” or “check my computer”."));
  if (!windowOnly.active)
    return end("note", tr("Turn on One window only in Settings → More."));
  if (!intended || !windowSupported) return end("note", tr(lostWindow));
  const token = epoch;
  busy = true;
  watchEscape();
  ui("busy", true);
  try {
    await release();
    await rested();
    if (token !== epoch) return;
    await windowOnly.select(intended);
    if (token === epoch) finish(tr("Using this window only."), "note");
  } catch {
    if (token === epoch) {
      stop();
      end("note", tr(lostWindow));
    }
  }
}
// This is a settings change, not a desktop action. End sharing first; neither
// the preview nor the answer belongs to a provider, retry or activity history.
let instructionReview;
async function rememberInstruction(line) {
  request = null;
  stop();
  const originalMode = mode();
  if (originalMode === "guide")
    return end(
      "note",
      tr("To save an instruction, switch from Guide to Dry run or Drive."),
    );
  const { signal } = guard;
  const step = { action: "remember", text: line };
  const before = config.preferences ?? "";
  if (!line.trim())
    return end("reply", tr("Follow “remember” with one line of text."));
  if (typeof before !== "string")
    return end("reply", tr("That setting couldn’t be changed."));
  if (before.split(/\r\n?|\n/).includes(line))
    return end("note", tr("Already in Instructions."));
  const next = before + (before && !/[\r\n]$/.test(before) ? "\n" : "") + line;
  if (next.length > 3000)
    return end(
      "reply",
      tr(
        "Instructions can hold 3,000 characters in total. Shorten the line or edit Instructions.",
      ),
    );
  instructionReview = signal;
  busy = true;
  ui("busy", true);
  watchEscape();
  try {
    const globalKeys = driver.approvalKeys
      ? await driver.approvalKeys(signal).catch(() => false)
      : !driver.gnome;
    if (signal.aborted) return;
    const allowed = await withMode(
      [step],
      () =>
        approve(
          {
            step,
            signal,
            hand: true,
            app: {
              name: configured()
                ? tr(serviceName(provider(), config.customBaseUrl))
                : "",
            },
          },
          tr,
          {
            locale,
            display: barDisplay(),
            anchor: layout.anchor(),
            globalKeys,
            onStop: () => stop(),
            onVisible: (visible) => ui("review", visible),
          },
        ),
      { signal },
    );
    if (signal.aborted || originalMode !== mode()) return;
    if (allowed !== true) return finish(tr("Instruction not saved."), "note");
    if ((config.preferences ?? "") !== before)
      return finish(
        tr("Instructions changed. Try the command again."),
        "reply",
      );
    change("preferences", next);
    end("done", tr("Instruction saved."));
  } catch (error) {
    if (signal.aborted) return;
    if (error.message === "Preview cancelled.")
      return finish(tr("Instruction not saved."), "note");
    finish(tr("Couldn’t save the instruction. Try again."), "reply");
  } finally {
    if (instructionReview === signal) instructionReview = undefined;
  }
}
const carryPrompt = (text) =>
  "Carry on with this request. Part of it may already be done, so look at the screen first: " +
  text;

function taskNotice(text) {
  // A status about the stack is not completion of the current task, nor a new
  // offer to repeat it. In particular, do not replace a pending review.
  followUp = undefined;
  ui("end", {
    kind: "reply",
    text,
    canStop: !!request || busy || !!agenda.size,
  });
}

function manageTask(action) {
  if (action === "invalid")
    return taskNotice(
      tr(
        "Type “pause task”, “list paused tasks”, “resume task” or “discard paused task”.",
      ),
    );
  if (action === "list") {
    const tasks = agenda.list();
    return taskNotice(
      tasks.length
        ? tr("Paused tasks, newest first:") +
            "\n" +
            tasks.map((text, i) => `${i + 1}. ${text}`).join("\n")
        : tr("No paused tasks."),
    );
  }
  if (action === "discard")
    return taskNotice(
      agenda.pop() ? tr("Paused task discarded.") : tr("No paused tasks."),
    );
  if (
    windowOnly.active ||
    waylandOnly ||
    lesson ||
    voice ||
    readingSession !== undefined ||
    checkingComputer ||
    numbers.active ||
    driver.unsupported
  )
    return taskNotice(tr("Task switching is unavailable here."));
  if (action === "pause") {
    if (
      !request?.parkable ||
      (!busy && request.parkable !== "paused") ||
      request.inspect ||
      request.readOnly ||
      acted ||
      guard.blocked ||
      guard.doubtful
    )
      return taskNotice(tr("No eligible typed task to pause."));
    if (!agenda.push(request.text))
      return taskNotice(tr("Eight tasks are paused. Discard one first."));
    endSession(); // Drop the client, review, number targets and screen, but not the stack.
    return taskNotice(
      tr("Task paused. Type another request or “resume task”."),
    );
  }
  if (!agenda.size) return taskNotice(tr("No paused tasks."));
  if (busy || executing !== undefined || request?.parkable === "paused")
    return taskNotice(tr("Pause or finish the current task first."));
  if (!configured())
    return taskNotice(tr("Task switching is unavailable here."));
  const text = agenda.pop();
  if (!text) return taskNotice(tr("No paused tasks."));
  endSession(); // B's conversation and one-use targets must not accompany A.
  rememberRequest(text);
  request.parkable = true;
  return run(carryPrompt(text));
}

ipcMain.on("command", (event, input, editor) => {
  if (!fromBar(event) || typeof input !== "string") return;
  if (!input.trim()) return;
  const management = taskCommand(input);
  if (management) {
    if (editor !== undefined || !bar.isFocused() || !bar.isVisible()) return;
    if (reviewing() || (instructionReview && !instructionReview.aborted)) {
      stop(); // Cancel the old decision, never interpret this as permission to resume.
      return taskNotice(tr("Review cancelled. No task resumed."));
    }
    if (confirmUpdate || setup?.active || setup?.trial || lesson?.editor)
      return;
    return manageTask(management);
  }
  // A new submission owns the next decision, even on a route (such as the
  // browser) that normally refuses to interrupt a separate approval window.
  if (
    editor === undefined &&
    ((instructionReview && !instructionReview.aborted) ||
      (mode() === "dry-run" && reviewing()))
  ) {
    request = null;
    stop();
  }
  followUp = undefined; // Submissions that route locally also retire the old bar buttons.
  if (waylandOnly) return waylandCommand(event, input);
  const handled = manageLearning(input, editor);
  if (handled) return handled;
  const line = rememberLine(input);
  if (line !== undefined) {
    if (bar.isFocused() && bar.isVisible() && !reviewing())
      return rememberInstruction(line);
    return;
  }
  const task = desktopCommand(input);
  if (task) return computerCommand(task);
  const command = browserCommand(input);
  if (command) {
    if (windowOnly.active && command.action !== "close") {
      request = undefined;
      return end("note", tr(unsupported));
    }
    return runBrowser(command);
  }
  rememberRequest(input);
  request.parkable =
    bar.isFocused() &&
    bar.isVisible() &&
    !reviewing() &&
    !voice &&
    !setup?.active &&
    !setup?.trial &&
    !confirmUpdate &&
    !checkingComputer &&
    !lesson &&
    !windowOnly.active &&
    !isLive(provider()) &&
    request.number === undefined &&
    eligibleGoal(input) &&
    !shortcuts.peek(input, config.language);
  return run(input, request.number);
});
// Buttons in the bar only name a step. They never carry a request or approve.
let confirmUpdate;
let updateSequence = 0;
ipcMain.on("next", (event, act, noticeId) => {
  if (event.sender !== bar?.webContents || typeof act !== "string") return;
  if (act === "dismissTask") {
    if (fromBar(event) && followUp?.id === noticeId) followUp = undefined;
    return;
  }
  if (act === "update" || act === "dismiss") {
    if (!fromBar(event) || noticeId !== updateSequence) return;
    const answer = confirmUpdate;
    confirmUpdate = null;
    return answer?.(act === "update");
  }
  if (waylandOnly) return;
  if (act === "asks:seen") return write({ ...config, asksLess: true });
  if (act === "practice" || act === "practice:last") {
    if (
      event.senderFrame === bar.webContents.mainFrame &&
      bar.isFocused() &&
      !busy &&
      !voice &&
      !reviewing()
    )
      setup.focusCoach(act === "practice:last");
    return;
  }
  if (act.startsWith("setup:")) return openSetup(act.slice(6));
  if (!["retry", "carry", "listen"].includes(act)) return;
  if (
    !fromBar(event) ||
    !followUp ||
    noticeId !== followUp.id ||
    act !== followUp.act ||
    followUp.owner !== request
  )
    return;
  if (act === "listen" || (!lesson && request === undefined)) {
    const offer = followUp;
    followUp = undefined;
    if (act !== "listen" && voice) {
      if (voiceOfferCurrent(offer, event, noticeId, true))
        ui("continueListening", voiceSession);
      return;
    }
    if (!voiceOfferCurrent(offer, event, noticeId)) return;
    // Carry the same decision across the renderer round trip; Stop or changing
    // providers before voice IPC arrives still prevents access to the mic.
    followUp = { ...offer, act: "startingVoice" };
    return ui("listen", { retry: noticeId });
  }
  if (reviewing() || (mode() !== "drive" && (busy || executing !== undefined)))
    return;
  followUp = undefined;
  // A stale retry for a local lesson must not reopen the microphone.
  if (lesson || !request) return;
  request.parkable = false; // A continuation is not a new direct bar submission.
  const { text, number } = request;
  if (request.inspect) {
    // Look again is a read-only turn. Never replay a workflow or numbered
    // choice, even if the request was originally routed locally.
    if (
      number !== undefined ||
      isWorkflow(text) ||
      browserCommand(text) ||
      desktopCommand(text) ||
      shortcuts.match(text, config.language)
    )
      return;
    request.readOnly = true;
    return run(
      "Check the visible result of this request. Describe what you can verify without taking any action: " +
        text,
    );
  }
  const local =
    number !== undefined ||
    shortcuts.match(text, config.language) ||
    isWorkflow(text);
  return run(act === "retry" || local ? text : carryPrompt(text), number);
});
async function run(input, command) {
  if (taskCommand(input))
    return end("note", tr("Type task commands in the bar."));
  if (desktopCommand(input))
    return end("note", tr("Type computer commands in the bar."));
  if (windowOnly.active && !windowOnly.pin) {
    request = undefined;
    return end("note", tr(lostWindow));
  }
  if (browserCommand(input))
    return end("note", tr("Type browser commands in the bar."));
  acted = false;
  if (command === undefined) numbers.clear();
  const step =
    command === undefined
      ? shortcuts.match(input, config.language)
      : { action: "numbers", command };
  const target = !step && pointTarget(input, config.language);
  const saved = isWorkflow(input);
  // File operations stay local on GNOME. Replay still requests sharing.
  const localWorkflow = driver.gnome && saved && managesWorkflows(input);
  if (!saved && !step && !configured() && !target) {
    ui("draft", input);
    setup.open("ai");
    return;
  }
  if (live) live.interrupt();
  else cancel();
  watchEscape();
  clearTimeout(idleTimer);
  const token = epoch;
  busy = true;
  waiting = false;
  ui("busy", true);
  try {
    // Only grant a release window to Enter already held at submission.
    if (step)
      checkMode(mode(), [
        step.action === "numbers" && Number.isInteger(command) && command > 0
          ? { action: "click" }
          : step,
      ]);
    // A button submit or a later keypress must use the normal input guard.
    driver.beginInput?.();
    const enterHeld = driver.enterHeld?.();
    const keys = enterHeld ? driver.heldKeys?.() : [];
    let window, forced;
    const focusVersion = barFocusVersion;
    // Wayland has no local control map. Don't open GNOME's screen-sharing
    // dialog just to report that a number command has no matching control.
    if (!localWorkflow && (command === undefined || !compositor))
      ({ window, forced } = (await release()) ?? {});
    if (token !== epoch) return;
    // Keys must reach the window people came from, however they sent this.
    if (
      enterHeld ||
      (window && (forced || ["press", "type"].includes(step?.action)))
    ) {
      await waitKeys(driver.waitForEnterRelease, {
        signal: guard.signal,
        window,
        releasing: forced && window ? focusVersion : undefined,
        keys,
      });
      if (token !== epoch) return;
    }

    await followScreen({ pointer: !!step && atPointer([step]) });
    if (token !== epoch) return;
    if (windowOnly.active) {
      await rested();
      if (token !== epoch) return;
      await windowOnly.verify();
      if (token !== epoch) return;
    }
    if (saved) {
      await delay(35);
      if (token !== epoch) return;
      const { signal } = guard;
      let kind = "done";
      const result = await runWorkflow(input, false, () => (kind = "reply"));
      if (token !== epoch || signal.aborted) return;
      // Taking over pauses a workflow like any other request.
      if (result.startsWith("Paused · ")) stop(result);
      else finish(tr(result), kind);
    } else if (step) {
      if (!["label", "open", "record"].includes(step.action)) await delay(35);
      if (token !== epoch) return;
      const result =
        step.action === "numbers"
          ? await navigate(step.command)
          : await act([step], true);
      if (token === epoch) {
        shortcuts.completed(step);
        const done = tr("Done");
        // Advice about the numbers isn't a success. It goes in the bar.
        const note = step.action === "numbers" && result && result !== done;
        finish(
          result || (step.action === "scroll" ? tr("Scroll sent") : done),
          note ? "note" : "done",
        );
      }
    } else {
      if (target) {
        arm();
        status(tr("Looking at your screen"));
      }
      if (await guard.point(input, config.language)) {
        if (token === epoch) finish(tr("Marked"));
        return;
      }
      if (token !== epoch) return;
      if (!configured()) {
        finish(tr("Couldn’t find that on your screen."), "reply");
        return;
      }
      const client = connect();
      waiting = true;
      const request = client.ask(input);
      // Realtime starts its own epoch synchronously inside ask().
      const requestEpoch = epoch;
      await request.catch((e) => {
        if (requestEpoch === epoch) client.fail(e.message);
      });
    }
  } catch (e) {
    if (token === epoch) stop(e.message);
  }
}
function windowFor(file, options) {
  const type = mac ? "panel" : driver.windowTypes?.[file];
  const win = new BrowserWindow({
    frame: false,
    transparent: true,
    resizable: false,
    hasShadow: false,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    ...(type && { type }),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      sandbox: true,
      contextIsolation: true,
      backgroundThrottling: false,
    },
    ...options,
  });
  onTop(win);
  everywhere(win);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, file + ".html"));
  return win;
}
function cleanup() {
  agenda.clear();
  request = null;
  followUp = undefined;
  activity?.close();
  clearThinkingBar();
  visibility?.cancelFocus?.();
  browser.close();
  numbers.clear();
  guard.reset();
  epoch++;
  disarm();
  stopActiveWatch?.();
  stopActiveWatch = null;
  clearTimeout(idleTimer);
  clearTimeout(escapeTimer);
  clearTimeout(clearMarks);
  confirmUpdate?.(false);
  confirmUpdate = null;
  driver.close?.();
  closeLabelWorker();
  live?.close();
  live = null;
  auth?.close();
  auth = null;
  whisper?.close();
  onDevice?.close();
  setup?.close();
}
if (
  !app.requestSingleInstanceLock({ waylandOnly }) ||
  process.argv.includes("--stop")
)
  app.quit();
else
  app.whenReady().then(() => {
    startedAtLogin = login.launchedAtLogin();
    if (!waylandOnly) login.repair();
    const systemLanguages = app.getPreferredSystemLanguages();
    locale = language(systemLanguages[0] || app.getLocale());
    expectLanguages(systemLanguages);
    configPath = path.join(app.getPath("userData"), "preferences.json");
    if (driver.gnome) {
      const file = path.join(app.getPath("userData"), "gnome-session");
      driver.portal.token = {
        load: () => {
          try {
            return fs.readFileSync(file, "utf8");
          } catch {
            return null;
          }
        },
        save: (token) => fs.writeFileSync(file, token, { mode: 0o600 }),
        clear: () => fs.rmSync(file, { force: true }),
      };
      // GNOME has its own stop button. Stop listening too, not just sharing.
      driver.portal.ended = (message) => {
        if (busy || voice) stop(message);
      };
    }
    if (fs.existsSync(configPath)) {
      try {
        const saved = JSON.parse(fs.readFileSync(configPath, "utf8"));
        if (saved && typeof saved === "object" && !Array.isArray(saved))
          config = waylandOnly
            ? {
                language: saved.language,
                controlMode: controlMode(saved.controlMode),
                appearance: appearance(saved.appearance),
                pauseMotion: saved.pauseMotion === true,
              }
            : askLess(saved);
        else throw Error();
      } catch {
        config = { controlMode: "guide" };
        console.warn("Could not read preferences. Desktop control is off.");
      }
    }
    activity = new Activity(
      app.getPath("userData"),
      () => !waylandOnly && config.activityHistory === true,
    );
    powerMonitor.on("resume", () => activity.sweep());
    refreshAppearance = installAppearance(
      session.defaultSession,
      ipcMain,
      () => BrowserWindow.getAllWindows(),
      () => ({
        appearance: appearance(config.appearance),
        pauseMotion: config.pauseMotion === true,
      }),
    );
    packagedWhisper();
    useConnectorFolder(path.join(app.getPath("userData"), "connector"));
    // Voice works with every model here. Keep the choice of anyone who made one.
    if (whisper) config = { localVoice: true, ...config };
    session.defaultSession.setDisplayMediaRequestHandler((req, callback) => {
      if (waylandOnly || req.frame !== bar.webContents.mainFrame)
        return callback(null);
      sharing.answer(callback);
    });
    overlay = windowFor("overlay", {
      focusable: false,
      ...primary().bounds,
    });
    overlay.setIgnoreMouseEvents(true);
    if (windows)
      unseen = new Unseen({
        win: overlay,
        leftOut: () => driver.leftOut(overlay.getNativeWindowHandle()),
        showing: () => pointing,
      });
    if (mac) redraw = new Redraw(overlay, coverScreen);
    bar = windowFor("bar", compact);
    otherMediaPlaying = watchAppearanceSound(app, bar, () =>
      ui("quietAppearance"),
    );
    if (windows) trueFocus(bar, () => driver.active());
    toBar = mail(bar.webContents);
    visibility = new Visibility(bar, driver, driver.leaving && barLeaves);
    if (waylandOnly)
      bar.on("blur", () => {
        previous = undefined;
      });
    bar.on("focus", barFocused);
    if (linux && !waylandOnly)
      bar.on("show", () => {
        position();
        layout.appeared();
      });
    // Dragged to another display, Windows sizes it again.
    if (windows) bar.on("moved", trimBar);
    bar.webContents.on("before-input-event", (_, input) => barTyped(input));
    bar.setBounds(layout.place(primary().workArea, null));
    trimBar();
    driver.steady?.().catch(() => {});
    if (mac)
      systemPreferences.subscribeWorkspaceNotification(
        "NSWorkspaceDidActivateApplicationNotification",
        () => lastApp.look(),
      );
    if (process.platform === "win32")
      stopActiveWatch = watchActiveWindow(bar, () => {
        if (!setup?.coach?.isFocused()) noteWindow();
      });
    if (!waylandOnly) {
      // Before the first connection, while the windows load.
      trustSystem();
      followSystemProxy(session.defaultSession);
      // Somebody who comes back from their VPN program may have just turned it
      // on or off. ChatGPT and live conversations don't ask before they connect.
      const refresh = () => followProxy(provider());
      refresh();
      app.on("browser-window-focus", refresh);
      onDevice = new OnDevice({
        programs: packagedPrograms("llama"),
        translated: windows && app.runningUnderARM64Translation,
        folder: path.join(app.getPath("userData"), "models"),
        changed: (state) => setup?.send("onDevice", state),
      });
      setup = new Setup({
        permissions: permissionState,
        transcribe: (audio, signal, clip) => {
          const language = languageCode(config.language);
          return transcribe(audio, fetch, signal, language, tr, clip);
        },
        isScroll: (text) =>
          shortcuts.match(text, config.language)?.action === "scroll",
        stopListening: () => {
          ui("reset");
          bar.hide();
        },
        showBar: show,
        guideBar: (card) =>
          ui(
            "practice",
            card && {
              title: card.title,
              text: card.text,
              button: card.done ? card.next : card.skip,
            },
          ),
        focusBar: (last) => {
          if (bar.isDestroyed() || busy || voice || reviewing()) return;
          bar.show();
          bar.focus();
          ui("focus", last ? "last" : undefined);
        },
        remember,
      });
    }
    const toggle = () => {
      if (!bar.isVisible() && setup?.pressed()) return;
      if (bar.isVisible() && bar.isFocused()) {
        stop();
        hideBar();
      } else {
        open();
      }
    };
    hotkey = new Hotkey(globalShortcut, toggle, {
      needsShift: driver.needsShift,
    });
    // GNOME and the Wayland-only mode set their shortcut in the desktop.
    if (!driver.gnome && !waylandOnly)
      hotkey.start(config.shortcut).then((value) => {
        shortcut = value;
        refreshSettings();
        presence.refresh();
      });
    presence = new Presence({ state: presenceState, choose, tr });
    applyPresence();
    // macOS activates the app on its first launch. That must not reveal a
    // login start; a later Dock click still opens the bar.
    app.on("activate", (_, visible) => {
      if (setup?.active) return visible ? undefined : setup.returnToWindow();
      if (!startedAtLogin || barReady) open();
    });
    app.on("second-instance", (_, argv, _cwd, data) => {
      if (argv.includes("--stop")) {
        stop();
        if (!bar.isDestroyed()) hideBar(false);
      } else if (argv.includes("--settings") && !waylandOnly)
        choose("settings");
      else if (
        !argv.includes(LOGIN_FLAG) &&
        Boolean(data?.waylandOnly) === waylandOnly
      )
        open();
    });
    const unchanged = watchDisplays(screen, mac);
    function displayChanged(_, display, metrics) {
      if (bar.isDestroyed()) return;
      if (unchanged(display, metrics)) return position();
      if (
        busy ||
        voice ||
        reviewing() ||
        numbers.active ||
        numberedEpoch === epoch ||
        windowOnly.pin
      )
        stop(tr("Display changed. Ask again."));
      if (manyScreens) refreshSettings();
      position();
    }
    screen.on("display-metrics-changed", displayChanged);
    screen.on("display-removed", (event, display) => {
      workScreen.removed(display.id);
      displayChanged(event, display);
    });
    if (manyScreens || waylandOnly) screen.on("display-added", displayChanged);
    // A login launch waits in the tray; the shortcut and tray menu still work.
    bar.once("ready-to-show", () => {
      barReady = true;
      if (startedAtLogin) return;
      if (!waylandOnly && !config.onboarded)
        return setup.open(config.setupStep || "welcome");
      if (process.argv.includes("--settings") && !waylandOnly)
        return choose("settings");
      visibility.showOnReady(show, voice);
    });
    bar.on("closed", () => {
      cleanup();
      app.quit();
    });
  });
app.on("will-quit", () => {
  cleanup();
  globalShortcut.unregisterAll();
});
