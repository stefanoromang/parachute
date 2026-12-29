// Guides the practice tasks. It only shows what setup sends and reports which
// button was pressed. The tasks themselves run through the bar.
const $ = (id) => document.getElementById(id);
function guide(card) {
  if (!card) return;
  const tell = (action) => () => sky.send("coach", { action, card: card.id });
  $("title").textContent = card.title;
  $("text").textContent = card.text;
  $("row").replaceChildren(
    ...[
      round("back", card.back, "back", tell("back")),
      h(
        "span.pips",
        { "aria-hidden": "true" },
        ...[0, 1, 2].map((i) => h(i === card.at ? "i.now" : "i")),
      ),
      card.confirm && h("button.link", { onclick: tell("retry") }, card.retry),
      card.confirm && btn("pri", card.confirm, tell("confirm")),
      card.done
        ? btn("pri", card.next, tell("next"))
        : h("button.link", { onclick: tell("next") }, card.skip),
    ].filter(Boolean),
  );
  if (document.hasFocus()) $("title").focus();
}
sky.on((name, data) => {
  if (name === "guide") guide(data);
  if (name === "focus")
    (data ? $("row").lastElementChild : $("title"))?.focus();
});
document.onkeydown = (event) => {
  if (
    event.key !== "Tab" ||
    event.isComposing ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey
  )
    return;
  const row = $("row");
  const leave = event.shiftKey
    ? event.target === $("title") || event.target === row.firstElementChild
    : event.target === row.lastElementChild;
  if (!leave) return;
  event.preventDefault();
  sky.send("coach", event.shiftKey ? "bar:last" : "bar");
};
// The body includes the panel's zoom, even when only the scale changes.
new ResizeObserver(() =>
  sky.send("height", document.body.offsetHeight),
).observe(document.body);
sky.invoke("settings").then(async (prefs) => {
  setPlatform(prefs.platform);
  setUiLanguage(prefs.locale);
  guide(await sky.invoke("setup", "card"));
});
