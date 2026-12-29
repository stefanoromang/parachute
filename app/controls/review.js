const path = require("node:path");
const {
  BrowserWindow,
  ipcMain,
  globalShortcut,
  screen,
  nativeImage,
} = require("electron");
const { question } = require("./question");
const { clickPatch } = require("./map");
const { everywhere, onTop } = require("../visibility");
const { visionSettled } = require("../rust-core");

// Compare the same patch of the proposed and current view. This catches a
// moving target even when the app offers no usable accessibility metadata.
// `area` is the place that gets the keys, in thousandths of the screen like a
// step. Its edge is included, where a ring or a warning would be drawn.
const edge = 4;
function placeOf({ width, height }, step, area) {
  if (area) {
    const left = Math.max(0, Math.floor((area.x * width) / 1000) - edge),
      top = Math.max(0, Math.floor((area.y * height) / 1000) - edge);
    const right = Math.ceil(((area.x + area.w) * width) / 1000) + edge,
      bottom = Math.ceil(((area.y + area.h) * height) / 1000) + edge;
    return {
      x: left,
      y: top,
      width: Math.min(width, right) - left,
      height: Math.min(height, bottom) - top,
    };
  }
  return step.action.includes("click")
    ? around({ width, height }, step, clickPatch)
    : null;
}
// A patch of this size with the point in its middle, as far as the edges allow.
function around({ width, height }, { x, y }, patch) {
  const w = Math.min(patch.width, width),
    h = Math.min(patch.height, height);
  const at = (middle, length, most) =>
    Math.min(most - length, Math.max(0, Math.round(middle - length / 2)));
  return {
    x: at((x * width) / 1000, w, width),
    y: at((y * height) / 1000, h, height),
    width: w,
    height: h,
  };
}
function region(frame, step, marker, area) {
  const image = nativeImage.createFromDataURL(frame);
  const { width, height } = image.getSize();
  if (!width || !height) throw Error("Cannot check the current screen.");
  const place = placeOf({ width, height }, step, area);
  if (!place) return image;
  if (marker) {
    marker.x =
      Math.min(width - 1, Math.round((step.x * width) / 1000)) - place.x;
    marker.y =
      Math.min(height - 1, Math.round((step.y * height) / 1000)) - place.y;
  }
  return image.crop(place);
}
// A text box is small, so it gets what a click's patch gets.
const few = 78;
// About a button and what lights up around it.
const beside = { width: 360, height: 108 };
// With `except`, whether everything but what's around that click is the same.
function patchMatches(old, current, step, area, except, { settling } = {}) {
  if (!old || !current) return false;
  if (old === current) {
    if (nativeImage.createFromDataURL(old).isEmpty()) return false;
    if (!settling) return true;
    const image = region(old, step, null, area);
    return quietThumbnails(image, image);
  }
  const a = region(old, step, null, area);
  const b = region(current, step, null, area);
  const size = a.getSize(),
    other = b.getSize();
  if (size.width !== other.width || size.height !== other.height) return false;
  const first = a.toBitmap(),
    second = b.toBitmap();
  if (!first.length || first.length !== second.length) return false;
  // Ignore small JPEG fluctuations and a blinking caret, not a new button.
  let different = 0;
  const limit = Math.min(
    320,
    Math.max(area ? few : 0, Math.ceil((first.length / 4) * 0.003)),
  );
  const own = except && around(size, except, beside);
  const known = (i) => {
    const x = (i % size.width) - own.x,
      y = Math.floor(i / size.width) - own.y;
    return x >= 0 && y >= 0 && x < own.width && y < own.height;
  };
  for (let i = 0; i < first.length; i += 4)
    if (
      differs(first, second, i) &&
      !(own && known(i / 4)) &&
      ++different > limit
    )
      return false;
  // Only the optional fresh look asks about a fade; it can veto this match,
  // never excuse a full-resolution mismatch or establish an action outcome.
  return !settling || quietThumbnails(a, b);
}

function quietThumbnails(a, b) {
  const sample = (image) => image.resize({ width: 96, height: 54 }).toBitmap();
  let before, after;
  try {
    before = sample(a);
    after = a === b ? before : sample(b);
    return visionSettled(before, after) === true;
  } catch {
    // A missing thumbnail or a failed comparison isn't a quiet reading.
    return false;
  } finally {
    before?.fill(0);
    after?.fill(0);
  }
}
const apart = (a, b, i) =>
  Math.abs(a[i] - b[i]) +
  Math.abs(a[i + 1] - b[i + 1]) +
  Math.abs(a[i + 2] - b[i + 2]);
const differs = (a, b, i) => apart(a, b, i) > 84;

// A game, a video or a lively page never stands still, so its picture can't stay
// the same. Give the returned function one picture after the other. It answers
// null if the place came to rest, as it does after a notification slid in, and
// undefined if it needs another picture. Otherwise it tells what can still be
// compared:
// `spot` is the inside of the control or text box. Without one, it's what is
// right at the pointer. `rest` is everything that stood still meanwhile.
// `itself` means that the spot moves too, such as a button that glows.
const small = { width: 32, height: 16 };
const block = 8;
function movement(step, area, box) {
  let size, place, inSpot, limit, first, second;
  let rounds = 0,
    lively = 0,
    itself = false;
  const moved = new Set();
  const pixels = (frame) => {
    if (!frame) return null;
    const image = nativeImage.createFromDataURL(frame);
    const { width, height } = image.getSize();
    if (!width || !height) return null;
    if (!size) {
      size = { width, height };
      place = placeOf(size, step, area);
      if (!place) return null;
      const spot = box ? inside(size, box) : around(size, step, small);
      const right = spot.x + spot.width,
        bottom = spot.y + spot.height;
      inSpot = (i) => {
        const x = place.x + (i % place.width),
          y = place.y + Math.floor(i / place.width);
        return x >= spot.x && x < right && y >= spot.y && y < bottom;
      };
      let own = 0;
      for (let i = 0; i < place.width * place.height; i++) if (inSpot(i)) own++;
      if (!own) return null;
      // A cursor can blink in a text box, but not on a button.
      limit = area ? few : Math.min(few, Math.ceil(own * 0.05));
    }
    if (!place || width !== size.width || height !== size.height) return null;
    return image.crop(place).toBitmap();
  };
  const blockOf = (i) =>
    Math.floor(i / place.width / block) * place.width +
    Math.floor((i % place.width) / block);
  const same = (old, now, counts, most) => {
    const [a, b] = [pixels(old), pixels(now)];
    if (!a || !b) return false;
    let different = 0;
    for (let i = 0; i < a.length / 4; i++)
      if (counts(i) && differs(a, b, i * 4) && ++different > most) return false;
    return true;
  };
  return (frame) => {
    const now = pixels(frame);
    if (!now) return null;
    // Three pictures make a round, and the last one starts the next.
    if (!first || !second) {
      if (first) second = now;
      else first = now;
      return undefined;
    }
    let any = 0,
      all = 0,
      own = 0;
    for (let i = 0; i < now.length / 4; i++) {
      const gap = Math.max(
        apart(first, second, i * 4),
        apart(second, now, i * 4),
      );
      if (gap) any++;
      if (gap <= 8) continue;
      moved.add(blockOf(i));
      all++;
      if (inSpot(i)) own++;
    }
    first = now;
    second = null;
    rounds++;
    if (!any) return null;
    if (all > few) lively++;
    itself ||= own > limit;
    // Something that swings back looks almost the same for a moment, so one calm
    // round is fine.
    if (rounds - lively > 1) return null;
    if (lively < 3) return undefined;
    return {
      itself,
      spot: (old, now) => same(old, now, inSpot, limit),
      rest: (old, now) => same(old, now, (i) => !moved.has(blockOf(i)), few),
    };
  };
}
// Without its edge and its round corners, where the page behind it shows.
function inside(size, { x, y, w, h }) {
  const width = (w * size.width) / 1000,
    height = (h * size.height) / 1000;
  const trim = Math.min(width, height) * 0.15;
  return {
    x: (x * size.width) / 1000 + trim,
    y: (y * size.height) / 1000 + trim,
    width: width - 2 * trim,
    height: height - 2 * trim,
  };
}
// Whether typing left something in this box. In a large one, a short sentence
// changes fewer pixels than patchMatches lets through. It's always wider than
// the blinking cursor though, by at least 1.5 pixels for each letter. It's also
// at least two pixels high, even on a large screen, and never right at the upper
// or lower edge. A line or a ring is drawn there when a box gets the keyboard.
function leftText(old, current, area, text) {
  if (!old || !current || old === current) return false;
  const step = { action: "type" };
  // Signs such as a dash can be as thin as a line.
  const thin = !/[\p{L}\p{N}]/u.test(text);
  if (thin && !patchMatches(old, current, step, area)) return true;
  const a = region(old, step, null, area),
    b = region(current, step, null, area);
  const { width, height } = a.getSize(),
    other = b.getSize();
  if (width !== other.width || height !== other.height) return false;
  const full = nativeImage.createFromDataURL(old).getSize();
  const y = (area.y * full.height) / 1000 - placeOf(full, step, area).y,
    h = (area.h * full.height) / 1000;
  const trim = thin ? -edge : Math.min(3, Math.floor(h * 0.15));
  const top = Math.max(0, Math.floor(y) + trim),
    bottom = Math.min(height, Math.ceil(y + h) - trim);
  const first = a.toBitmap(),
    second = b.toBitmap();
  const letters = [...text.replace(/\s/g, "")].length;
  const wide = Math.max(4, Math.min(40, letters * 1.5, width / 2));
  const columns = new Set(),
    rows = new Set();
  for (let i = top * width * 4; i < bottom * width * 4; i += 4)
    if (differs(first, second, i)) {
      columns.add((i / 4) % width);
      rows.add(Math.floor(i / 4 / width));
      if (columns.size >= wide && (thin || rows.size > 1)) return true;
    }
  return false;
}
// Whether anything there changed that patchMatches lets through, such as one
// digit in the display of a calculator. A blinking cursor doesn't count. It's
// tall and thin. With `except`, nor does what's around that click, where a
// button can light up under the mouse.
function smallChange(old, current, area, except) {
  if (!old || !current || old === current) return false;
  const step = { action: "wait" };
  const a = region(old, step, null, area),
    b = region(current, step, null, area);
  const { width, height } = a.getSize(),
    other = b.getSize();
  if (width !== other.width || height !== other.height) return false;
  const full = nativeImage.createFromDataURL(old).getSize();
  const place = placeOf(full, step, area) ?? { x: 0, y: 0 };
  const own = except && around(full, except, beside);
  const spared = (x, y) =>
    x >= own.x && y >= own.y && x < own.x + own.width && y < own.y + own.height;
  const first = a.toBitmap(),
    second = b.toBitmap();
  const columns = new Set(),
    rows = new Set();
  for (let i = 0; i < first.length; i += 4) {
    if (!differs(first, second, i)) continue;
    const x = (i / 4) % width,
      y = Math.floor(i / 4 / width);
    if (own && spared(place.x + x, place.y + y)) continue;
    columns.add(x);
    rows.add(y);
  }
  return columns.size > 3 && rows.size > 1 && columns.size * 4 >= rows.size;
}

let pending,
  counter = 0;
const shortcut = "CommandOrControl+Shift+Enter";
const width = 352;
const wait = 24000;
// A click that was already on its way shouldn't answer a new question.
const settle = 400;

function pictureOf(step, frame, item) {
  if (step.action.includes("click")) {
    const marker = {};
    const picture = region(frame, step, marker).toDataURL();
    // Ring the whole control when its size is known.
    if (item) {
      const size = nativeImage.createFromDataURL(frame).getSize();
      marker.w = (item.w * size.width) / 1000 || 0;
      marker.h = (item.h * size.height) / 1000 || 0;
    }
    return { picture, marker };
  }
  if (step.action !== "copy_region") return {};
  const image = region(frame, step),
    size = image.getSize();
  const picture = image
    .crop({
      x: Math.floor((size.width * step.x) / 1000),
      y: Math.floor((size.height * step.y) / 1000),
      width: Math.max(1, Math.floor((size.width * step.w) / 1000)),
      height: Math.max(1, Math.floor((size.height * step.h) / 1000)),
    })
    .resize(
      size.width * step.w > size.height * step.h
        ? { width: 320 }
        : { height: 180 },
    )
    .toDataURL();
  return { picture };
}

function approve(
  proposal,
  tr,
  {
    locale = "en",
    display,
    anchor,
    globalKeys = true,
    bindFocus,
    onPanelKey,
    onFocusedReview,
    listen,
    onClick,
    onShortcut,
    onVisible,
    onEnd,
    onStop,
  } = {},
) {
  const { step, frame, signal } = proposal;
  if (signal.aborted || pending) return Promise.resolve(false);
  const mac = process.platform === "darwin";
  const { picture, marker } = pictureOf(step, frame, proposal.item);
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + wait;
    const elapsed = performance.now() + wait;
    const { workArea } = display || screen.getPrimaryDisplay();
    const { x, y, height } = workArea;
    // Drop down from the bar, so the question looks like part of it.
    const center = anchor?.center ?? x + workArea.width / 2;
    const top = anchor?.top ?? y + 7;
    const owner = (pending = Symbol());
    let panel,
      timer,
      registered = false,
      ready = 0,
      proposed = false,
      read = false,
      painting = false,
      focusOwner,
      words,
      turned,
      voice;
    let closing = false;
    const trusted = (event) =>
      !closing &&
      !!panel &&
      !panel.isDestroyed() &&
      event.sender === panel.webContents &&
      event.senderFrame === panel.webContents.mainFrame;
    const respond = (event, answer, pointer) => {
      if (!trusted(event)) return;
      if (answer === true && focusOwner && !panel.isFocused()) return cancel();
      if (!focusOwner || pointer === true) onClick?.(answer === true);
      if (answer === "stop") {
        finish(false, "stop");
        onStop?.();
      } else if (answer !== true) finish(false, "no");
      else if (read && performance.now() - ready >= settle)
        finish(true, "allow");
    };
    const reached = (event) => {
      if (proposed && trusted(event)) read = true;
    };
    const paint = async (event, size) => {
      if (
        !proposed ||
        !trusted(event) ||
        painting ||
        ready ||
        pending !== owner
      )
        return;
      painting = true;
      const tall = Math.min(
        height - 24,
        Math.max(120, Number.isFinite(size) ? Math.ceil(size) : 200),
      );
      panel.setBounds({
        ...panel.getBounds(),
        width,
        height: tall,
        y: Math.round(Math.max(y, Math.min(top, y + height - tall))),
      });
      if (focusOwner) {
        const ok = await Promise.resolve()
          .then(() => focusOwner(false))
          .catch(() => false);
        if (pending !== owner || closing || signal.aborted) return;
        if (ok !== true) return unavailable();
        onFocusedReview?.();
        panel.once("blur", cancel);
        panel.webContents.on("before-input-event", (_, input) => {
          if (
            panel.isFocused() &&
            input.type === "keyDown" &&
            !input.isAutoRepeat &&
            !["Shift", "Alt", "Control", "Meta"].includes(input.key)
          )
            onPanelKey?.();
        });
      }
      ready = performance.now();
      onVisible?.(true);
      if (focusOwner) {
        panel.show();
        panel.focus();
      } else panel.showInactive();
      // Start after the question is on screen. Only a whole “Allow” counts,
      // and paying, deleting and running commands can’t be allowed this way.
      if (listen && !focusOwner)
        voice = listen({
          words: { yes: words.yes, no: words.no },
          answer: (yes) => {
            if (pending !== owner || closing) return;
            if (!yes) finish(false, "no");
            else if (words.spoken && read) finish(true, "allow");
          },
          level: (value) =>
            panel.isDestroyed() || panel.webContents.send("level", value),
        });
    };
    const shortcutPressed = () => {
      if (
        pending !== owner ||
        closing ||
        signal.aborted ||
        !ready ||
        !registered
      )
        return;
      onShortcut?.();
      // In a long text the keys turn the page first. Keys that are held
      // down repeat, and that never allows what nobody has read.
      const now = performance.now();
      const repeats = now - turned < 1000;
      if (!read || repeats) turned = now;
      if (!read) panel.webContents.send("page");
      else if (!repeats && now - ready >= settle) finish(true, "allow");
    };
    const finish = async (answer = false, why = "gone", error) => {
      if (pending !== owner) return;
      if (closing && answer) return;
      if (!closing) {
        closing = true;
        ipcMain.off("parachute:review", respond);
        ipcMain.off("parachute:painted", painted);
        ipcMain.off("parachute:read", reached);
        if (registered) globalShortcut.unregister(shortcut);
        panel?.off("blur", cancel);
        panel?.off("closed", cancel);
        voice?.close();
        if (panel && !panel.isDestroyed()) panel.destroy();
        if (ready) onVisible?.(false);
        // Retain ownership, Stop and the original deadline until the exact
        // target is back. Neither this wait nor a late reply grants consent.
        if (answer === true && focusOwner && !signal.aborted) {
          try {
            answer = (await focusOwner(true)) === true;
          } catch {
            answer = false;
          }
          if (pending !== owner) return;
          if (!answer && !signal.aborted)
            error = Error("Paused · The target changed. Ask again.");
        }
      }
      pending = null;
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      const late = Date.now() >= deadline || performance.now() >= elapsed;
      const grant = answer === true && !!ready && !signal.aborted && !late;
      onEnd?.(
        grant ? "allow" : late ? "timeout" : why === "allow" ? "gone" : why,
        words,
      );
      if (error) reject(error);
      else resolve(grant);
    };
    const unavailable = () =>
      finish(
        false,
        "gone",
        Error(
          "Parachute can’t verify where input would return. Complete this step yourself.",
        ),
      );
    const cancel = () => finish(false);
    const painted = (event, size) =>
      paint(event, size).catch((error) => finish(false, "gone", error));
    counter++;
    try {
      timer = setTimeout(() => finish(false, "timeout"), wait);
      try {
        registered =
          globalKeys && globalShortcut.register(shortcut, shortcutPressed);
      } catch {
        registered = false;
      }
      // Linux cannot change focusability after construction. Only a reserved
      // global shortcut lets the review leave the target window active.
      panel = new BrowserWindow({
        focusable: !registered,
        frame: false,
        transparent: true,
        resizable: false,
        hasShadow: mac,
        show: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        width,
        height: 200,
        x: Math.round(
          Math.max(x, Math.min(center - width / 2, x + workArea.width - width)),
        ),
        y: Math.round(top),
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          // The hidden panel must decode the preview before it can be shown.
          backgroundThrottling: false,
          preload: path.join(__dirname, "review-preload.js"),
        },
      });
      if (signal.aborted) return cancel();
      signal.addEventListener("abort", cancel, { once: true });
      ipcMain.on("parachute:review", respond);
      ipcMain.on("parachute:painted", painted);
      ipcMain.on("parachute:read", reached);
      panel.webContents.once("preload-error", cancel);
      panel.on("closed", cancel);
      panel.webContents.once("render-process-gone", cancel);
      panel.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      panel.webContents.on("will-navigate", (e) => e.preventDefault());
      panel.setContentProtection(true);
      onTop(panel);
      everywhere(panel);
      // Do not take a new baseline after waiting for the panel to load.
      const binding = registered
        ? null
        : Promise.resolve()
            .then(() => bindFocus?.())
            .catch(() => null);
      const keys = registered
        ? mac
          ? "⌘ ⇧ Return"
          : "Ctrl + Shift + Enter"
        : "";
      words = question(proposal, tr, {
        voice: !!listen && registered,
        keys,
        localKeys: !registered,
      });
      panel
        .loadFile(path.join(__dirname, "review.html"))
        .then(async () => {
          if (pending !== owner) return;
          if (!registered) {
            focusOwner = await binding;
            if (pending !== owner || signal.aborted) return;
            if (typeof focusOwner !== "function") return unavailable();
          }
          proposed = true;
          panel.webContents.send("proposal", {
            ...words,
            locale,
            picture,
            marker,
            localKeys: !registered,
            platform: process.platform,
            waiting: tr("Waiting for you"),
            stop: tr("Stop"),
            scroll: keys
              ? tr("Scroll to the end first, or press {keys}", { keys })
              : tr("Scroll to the end first"),
          });
        })
        .catch(cancel);
    } catch (error) {
      finish(false, "gone", error);
    }
  });
}
module.exports = {
  approve,
  patchMatches,
  leftText,
  smallChange,
  movement,
  reviewing: () => !!pending,
  reviewCount: () => counter,
};
