// Runs only in packaged app documents, in the isolated world. No bridge.
if (process.isMainFrame) {
  const { ipcRenderer } = require("electron");
  const system = matchMedia("(prefers-color-scheme: dark)");
  let choice = ipcRenderer.sendSync("appearance:read");
  const paint = () => {
    if (document.documentElement)
      document.documentElement.dataset.theme =
        choice === "light" || choice === "dark"
          ? choice
          : system.matches
            ? "dark"
            : "light";
  };
  ipcRenderer.on("appearance:changed", (_, next) => {
    choice = next;
    paint();
  });
  system.addEventListener("change", paint);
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
