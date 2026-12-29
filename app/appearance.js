const path = require("node:path");
const { pathToFileURL } = require("node:url");

// Don't set nativeTheme.themeSource: Chromium would also change the appearance
// it reports to sites in the separate browser-command session.
const pages = new Set(
  ["bar", "setup", "coach", "helper", "menu", "overlay", "controls/review"].map(
    (name) => pathToFileURL(path.join(__dirname, name + ".html")).href,
  ),
);
function installAppearance(session, ipcMain, windows, read) {
  const owns = (wc, frame) =>
    wc.session === session &&
    frame &&
    frame === wc.mainFrame &&
    pages.has(frame.url);
  // The first paint (including a reload) needs only an in-memory enum. The
  // page gets no bridge, filesystem access, or copy of the other preferences.
  ipcMain.on("appearance:read", (event) => {
    event.returnValue = owns(event.sender, event.senderFrame) ? read() : null;
  });
  session.registerPreloadScript({
    type: "frame",
    filePath: path.join(__dirname, "appearance-preload.js"),
    includeGlobs: [...pages],
  });
  return () => {
    for (const win of windows()) {
      if (win.isDestroyed()) continue;
      const wc = win.webContents;
      if (owns(wc, wc.mainFrame)) wc.send("appearance:changed", read());
    }
  };
}
function permitAppearanceCue({
  bar,
  sound,
  voice,
  busy,
  waiting,
  trial,
  review,
  browserOpen,
}) {
  return !!(
    sound &&
    bar?.isVisible() &&
    bar.isFocused() &&
    !voice &&
    !busy &&
    !waiting &&
    !trial &&
    !review &&
    !browserOpen
  );
}
function watchAppearanceSound(app, bar, quiet) {
  // A transparent window hidden for a screenshot can still report visible
  // to its document (backgroundThrottling is off). Never show it to play.
  bar.on("hide", quiet);
  bar.on("blur", quiet);
  const created = (_, wc) => {
    if (wc === bar.webContents) return;
    wc.on("media-started-playing", quiet);
    wc.on("audio-state-changed", ({ audible }) => {
      if (audible) quiet();
    });
  };
  app.on("web-contents-created", created);
  bar.once("closed", () => app.off("web-contents-created", created));
}
module.exports = {
  installAppearance,
  permitAppearanceCue,
  watchAppearanceSound,
};
