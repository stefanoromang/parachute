// Runs only in packaged app documents, in the isolated world. No bridge.
if (process.isMainFrame) {
  const { ipcRenderer } = require("electron");
  const system = matchMedia("(prefers-color-scheme: dark)");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  let choice = ipcRenderer.sendSync("appearance:read");
  const paint = () => {
    if (!document.documentElement) return;
    const { dataset } = document.documentElement;
    const theme = choice?.appearance;
    dataset.theme =
      theme === "light" || theme === "dark"
        ? theme
        : system.matches
          ? "dark"
          : "light";
    const motion =
      choice?.pauseMotion === true || reduce.matches ? "reduced" : "full";
    if (dataset.motion !== motion) {
      dataset.motion = motion;
      document.dispatchEvent(new Event("motionchange", { bubbles: true }));
    }
  };
  ipcRenderer.on("appearance:changed", (_, next) => {
    choice = next;
    paint();
  });
  system.addEventListener("change", paint);
  reduce.addEventListener("change", paint);
  if (document.documentElement) paint();
  else {
    const root = new MutationObserver(() => {
      if (!document.documentElement) return;
      root.disconnect();
      paint();
    });
    root.observe(document, { childList: true });
  }
}
