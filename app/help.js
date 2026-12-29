// Read-only local document. The title bar and Esc close this window, not the bar.
setUiLanguage(navigator.languages[0] || navigator.language);
helpBackground(
  document.getElementById("story-body"),
  document.getElementById("project-credit"),
  document.documentElement.lang,
  tr,
);
document.title = tr("How to use") + " · Parachute";
document.getElementById("close-help").onclick = () => window.close();
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !event.isComposing) window.close();
});
document.getElementById("start").focus();
