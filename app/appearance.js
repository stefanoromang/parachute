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
module.exports = { installAppearance };
