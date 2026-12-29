// Words for an approval. They come from what this computer can see: the action,
// the control's own name, the app in front and the exact text. The AI's own
// account of its plan never appears here.
const { conditionLabel } = require("../workflows");

// Show line breaks and hidden characters, so nothing in the text is invisible.
function visible(text) {
  return String(text)
    .replace(/\r\n?|\n/g, "↵\n")
    .replace(/\t/g, "⇥")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}ᅟᅠㅤﾠ]/gu, (c, i, all) => {
      if (c === "\n") return c;
      // Emoji are often several characters joined by an invisible one.
      if (c === "‍" && /\p{Extended_Pictographic}️?$/u.test(all.slice(0, i)))
        return c;
      return (
        "[U+" +
        c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0") +
        "]"
      );
    });
}
const macKeys = {
  primary: "⌘",
  meta: "⌘",
  ctrl: "⌃",
  alt: "⌥",
  shift: "⇧",
  enter: "Return",
  backspace: "Delete",
  delete: "Forward Delete",
  pageup: "Page Up",
  pagedown: "Page Down",
};
const otherKeys = {
  primary: "Ctrl",
  meta: "Win",
  enter: "Enter",
  pageup: "Page Up",
  pagedown: "Page Down",
};
function keyNames(chord, platform = process.platform) {
  const mac = platform === "darwin";
  const names = mac
    ? macKeys
    : platform === "linux"
      ? { ...otherKeys, meta: "Super" }
      : otherKeys;
  return chord
    .split("+")
    .map((key) => names[key] || key[0].toUpperCase() + key.slice(1))
    .join(mac ? " " : " + ");
}

const verbs = {
  click: "Click “{name}”?",
  double_click: "Double-click “{name}”?",
  right_click: "Right-click “{name}”?",
};
// One numbered entry per operation. Only show its validated arguments, never
// a model's account of what a click does. Show literal line breaks as marks.
function previewLine(step, tr, platform, workflow, control) {
  // The command validators bound these literals. Never shorten what Run can send.
  const value = (s) => visible(s).replaceAll("\n", "");
  const dimensions = (x, y) =>
    `${+(x / 10).toFixed(2)}%, ${+(y / 10).toFixed(2)}%`;
  const point =
    step.x != null &&
    [
      "move",
      "click",
      "double_click",
      "right_click",
      "scroll",
      "copy_region",
      "label",
      "box",
      "line",
      "zoom",
    ].includes(step.action)
      ? dimensions(step.x, step.y)
      : "";
  const size = ["box", "line", "copy_region", "zoom"].includes(step.action)
    ? dimensions(step.w, step.h)
    : "";
  let detail = "";
  switch (step.action) {
    case "press":
      detail = keyNames(step.text, platform);
      break;
    case "scroll":
      detail = `${step.dy > 0 ? "↓" : "↑"} ${Math.abs(step.dy)}`;
      break;
    case "record":
      detail = `${step.seconds} s`;
      break;
    case "open":
    case "label":
    case "type":
    case "remember":
      detail = value(step.text);
      break;
    case "expect":
    case "wait for":
    case "wait gone":
      if (!workflow) throw Error("Unsupported action");
      detail = [tr(conditionLabel(step.condition)), value(step.text)]
        .filter(Boolean)
        .join(" · ");
      break;
    case "click":
      if (control)
        detail =
          (control.number ? `#${control.number} · ` : "") + value(control.name);
      else if (workflow && step.text) detail = value(step.text);
      break;
    case "save workflow":
      detail = [step.name, ...step.lines].map(value).join("\n  ");
      break;
    case "delete workflow":
    case "learn workflow":
      detail = value(step.name);
      break;
    case "open site":
      detail = value(step.url);
      break;
    case "close site":
      detail = step.origin && value(step.origin);
      break;
    case "browser click":
    case "browser type":
    case "browser select":
      detail = [
        step.origin,
        step.scope,
        step.name,
        step.action !== "browser click" && step.text,
      ]
        .filter(Boolean)
        .map(value)
        .join(" · ");
      break;
  }
  const names = {
    open: "Open app or folder",
    move: "Move pointer",
    click: "Click",
    double_click: "Double-click",
    right_click: "Right-click",
    press: "Press keys",
    type: "Type text",
    remember: "Add to Instructions",
    scroll: "Scroll",
    copy_region: "Copy screen to clipboard",
    record: "Record screen",
    wait: "Wait",
    label: "Show label",
    box: "Draw box",
    line: "Draw line",
    numbers: "Show numbers",
    "hide numbers": "Hide numbers",
    zoom: "Look closer",
    expect: "Check for control",
    "wait for": "Wait for control",
    "wait gone": "Wait for control to disappear",
    "learn workflow": "Learn workflow",
    "save workflow": "Save workflow",
    "delete workflow": "Delete workflow",
    "open site": "Open site",
    "close site": "Close browser",
    "browser click": "Click browser control",
    "browser type": "Replace browser text",
    "browser select": "Choose browser option",
  };
  if (!Object.hasOwn(names, step.action)) throw Error("Unsupported action");
  return [tr(names[step.action]), detail, point, size]
    .filter(Boolean)
    .join(" · ");
}
function question(
  {
    step,
    item,
    kind,
    app,
    words = "",
    hand,
    browser,
    batch,
    mode,
    workflow,
    control,
  },
  tr,
  {
    voice = false,
    keys = "",
    localKeys = false,
    platform = process.platform,
  } = {},
) {
  const { action } = step;
  const navigate =
    localKeys && tr("Tab to a button. Enter or Space chooses it. Esc cancels.");
  if (action === "preview" || action === "change mode") {
    const preview = action === "preview";
    return {
      title: preview
        ? tr("Run these steps?")
        : tr(mode === "drive" ? "Switch to Drive?" : "Switch to Dry run?"),
      details: preview
        ? batch
            .map(
              (s, i) =>
                `${i + 1}. ${previewLine(s, tr, platform, workflow, control)}`,
            )
            .join("\n")
        : tr(
            mode === "drive"
              ? "Parachute can act without previewing each group."
              : "Parachute can act after you review each group.",
          ),
      yes: preview ? tr("Run") : tr("Switch mode"),
      no: tr("Cancel"),
      spoken: false,
      how:
        navigate || (keys ? tr("{keys} confirms. Esc cancels.", { keys }) : ""),
    };
  }
  const click = action.includes("click");
  const name =
    typeof item?.name === "string" &&
    item.name.trim() &&
    (item.number ? item.number + " · " : "") + visible(item.name);
  const where = app?.name ? visible(app.name) : "";
  const location =
    click &&
    !browser &&
    [step.x, step.y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1000) &&
    tr("Marked position: {x}% across and {y}% down the shared view.", {
      x: +(step.x / 10).toFixed(2),
      y: +(step.y / 10).toFixed(2),
    });
  const alt = click
    ? name
      ? tr("Screen crop around “{name}”.", { name })
      : [tr("Screen crop around the proposed click."), location]
          .filter(Boolean)
          .join(" ")
    : action === "copy_region"
      ? tr("Screen region to copy to the clipboard.")
      : "";
  let title;
  let details = "";
  let no = "Cancel";
  const pressing = () =>
    tr(
      where
        ? "Parachute will press {keys} in {app}."
        : "Parachute will press {keys}.",
      {
        keys: keyNames(step.text, platform),
        app: where,
      },
    );
  const clicking = () =>
    tr(
      where
        ? "Parachute will click “{name}” in {app}."
        : "Parachute will click “{name}”.",
      { name, app: where },
    );
  // What the click, key or text does, in the plainest terms we have.
  const effect = () => {
    if (action === "type") return "“" + visible(step.text) + "”";
    if (action === "press") return pressing();
    if (name) return clicking();
    return tr(
      location
        ? "Check the picture first."
        : "Parachute can’t read what this button does. Check the picture first.",
    );
  };
  if (action === "remember") {
    title = tr("Add this to Instructions?");
    details = [
      tr(
        "Saved instructions go with future requests to whichever AI you choose, even after you switch.",
      ),
      where && tr("Current AI: {service}", { service: visible(where) }),
      tr("Don’t put passwords here."),
      tr(
        "Edit or remove saved lines in Settings → More → Instructions. Clearing Activity doesn’t remove them.",
      ),
      "\n" + visible(step.text),
    ]
      .filter(Boolean)
      .join("\n");
  } else if (browser && (action === "type" || action === "select")) {
    title =
      action === "select"
        ? tr("Choose an option for “{name}”?", { name })
        : tr("Replace text in “{name}”?", { name });
    details = tr("In {app}.", { app: where });
  } else if (action === "delete workflow") {
    title = tr("Delete this?");
    details = tr("Delete workflow") + " · " + visible(step.name);
    no = "Keep it";
  } else if (kind === "pay") {
    title = tr("Pay for this?");
    details = effect();
    no = "Don’t pay";
  } else if (kind === "delete") {
    title = tr("Delete this?");
    details = effect();
    no = "Keep it";
  } else if (kind === "send") {
    title = tr("Send this?");
    details =
      words && action !== "type" ? "“" + visible(words) + "”" : effect();
    if (words && action !== "type") details += "\n" + effect();
    no = "Don’t send";
  } else if (kind === "run") {
    title = tr("Run this command?");
    details = action === "type" ? effect() : words ? visible(words) : effect();
    no = "Don’t run";
  } else if (kind === "move") {
    title = tr("Move or rename this?");
    details = effect();
  } else if (action === "record") {
    title = tr("Record your screen for {seconds} seconds?", {
      seconds: step.seconds,
    });
    details = tr(
      platform === "darwin"
        ? "Video only, no sound. It saves to your Movies folder."
        : "Video only, no sound. It saves to your Videos folder.",
    );
  } else if (action === "copy_region") {
    title = tr("Copy a picture of your screen?");
    details = tr("It replaces what’s on your clipboard.");
  } else if (action === "type") {
    title = tr("Type this?");
    details = effect();
  } else if (action === "press") {
    title = tr("Press {keys}?", { keys: keyNames(step.text, platform) });
    details = where ? tr("In {app}.", { app: where }) : "";
  } else if (name) {
    title = tr(verbs[action], { name });
    details =
      kind === "agree"
        ? tr("This can give access or accept terms.")
        : where && tr("In {app}.", { app: where });
  } else {
    title = tr("Click here?");
    details = effect();
  }
  if (browser && kind === "agree")
    details += "\n" + tr("In {app}.", { app: where });
  if (browser && item?.scope)
    details += "\n" + tr("Inside “{scope}”.", { scope: visible(item.scope) });
  if (browser && (action === "type" || action === "select"))
    details += "\n“" + visible(step.text) + "”";
  no = tr(no);
  if (click && !name) {
    const roles = {
      button: "button",
      link: "link",
      tab: "tab",
      radio: "radio button",
      checkbox: "checkbox",
      menuitem: "menu item",
      switch: "switch",
      listitem: "list item",
    };
    details = [
      details,
      location &&
        Object.hasOwn(roles, item?.role) &&
        tr("Control type: {role}.", { role: tr(roles[item.role]) }),
      location,
      where && tr("In {app}.", { app: where }),
      location &&
        tr(
          "No verified control name. Choose “{no}” to skip this click, then select a named control or do this step yourself.",
          { no },
        ),
    ]
      .filter(Boolean)
      .join("\n");
  }
  const spoken = voice && !hand && !localKeys;
  const how = localKeys
    ? navigate
    : hand
      ? keys
        ? tr("Click Allow or press {keys}. Voice can’t approve this.", { keys })
        : tr("Click Allow to continue. Voice can’t approve this.")
      : spoken
        ? tr("Say “Allow” or “{no}”", { no })
        : keys && tr("{keys} allows. Esc cancels.", { keys });
  return { title, details, no, yes: tr("Allow"), how, spoken, click, alt };
}
module.exports = { question, visible, keyNames };
