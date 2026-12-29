const assert = require("node:assert/strict");
const { once } = require("node:events");
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { ipcMain } = require("electron");

// Run in Chromium. Measure the actual Settings text and its painted surface,
// including translucent gradient stops against either desktop extreme.
function settingsColors() {
  const button = document.querySelector('button[data-page="commands"]');
  const text = getComputedStyle(button).color;
  const surface = getComputedStyle(button.closest("main"));
  const stops = surface.backgroundImage.match(/rgba?\([^)]+\)/g) || [
    surface.backgroundColor,
  ];
  const rgba = (css) => css.match(/[\d.]+/g).map(Number);
  const over = ([r, g, b, a = 1], under) =>
    [r, g, b].map((v, i) => v * a + under[i] * (1 - a));
  const lum = (rgb) => {
    const [r, g, b] = rgb.map((v) => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const samples = stops.flatMap((stop) =>
    [0, 255].map((gray) => {
      const bg = over(rgba(stop), [gray, gray, gray]);
      const fg = lum(over(rgba(text), bg)),
        paper = lum(bg);
      return {
        light: paper > fg,
        ratio: (Math.max(fg, paper) + 0.05) / (Math.min(fg, paper) + 0.05),
      };
    }),
  );
  return { text, stops, samples };
}

module.exports = async function firstUse({ bar, run, check, saved }) {
  const web = bar.webContents;
  const settings = 'document.getElementById("settings")';
  const gear = `document.querySelector('button[aria-label="Settings"]')`;
  const route = `${settings}.querySelector('button[data-page="commands"]')`;
  const search = `${settings}.querySelector('input[type="search"]')`;
  const disclosures = `${settings}.querySelectorAll('button[aria-expanded][aria-controls]')`;
  const scroll = `[...${disclosures}].find(b => /scroll down/i.test(b.innerText) && b.checkVisibility())`;
  const resultCount = `[...${disclosures}].filter(b => b.checkVisibility()).length`;
  const note = `document.getElementById(${scroll}?.getAttribute('aria-controls'))`;
  const status = `${settings}.querySelector('[role=status]')`;
  const clear = `[...${settings}.querySelectorAll('button')].find(b => b.textContent.trim() === 'Clear search')`;
  const key = (keyCode, modifiers = []) => {
    for (const type of ["keyDown", "keyUp"])
      web.sendInputEvent({ type, keyCode, modifiers });
  };
  const focused = (el) => `document.activeElement === ${el}`;
  const settingsFromBar = async () => {
    await check(`${gear}?.checkVisibility() && ${settings}.hidden`);
    await run(`${gear}.click()`);
    await check(`page === 'main' && ${route}?.offsetWidth > 0`);
  };
  const visit = async () => {
    await run(`${route}.click()`);
    await check(`page === 'commands' && ${focused(search)}`);
  };
  const picture = async (name) => {
    if (!process.env.SKY_TEST_IMAGES) return;
    await check(`Math.abs(panel.offsetHeight - innerHeight) <= 1 &&
      Math.abs(panel.getBoundingClientRect().width - 352) <= 1`);
    await run(
      "document.fonts.ready.then(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))))",
    );
    writeFileSync(
      join(process.env.SKY_TEST_IMAGES, name + ".png"),
      (await web.capturePage()).toPNG(),
    );
  };

  bar.focus();
  web.focus();
  await check(`document.hasFocus() && ${settings}.hidden && !!${gear}`);
  await run(`${gear}.focus()`);
  key("Tab", ["shift"]);
  await check(`input.matches(':focus-visible') && input.offsetWidth > 0 &&
    getComputedStyle(input).outlineStyle !== 'none' && parseFloat(getComputedStyle(input).outlineWidth) >= 1 &&
    getComputedStyle(input).outlineColor !== 'rgba(0, 0, 0, 0)'`);
  await check(`(() => {
    const label = document.getElementById('control-mode');
    const field = input.getBoundingClientRect(), style = getComputedStyle(input);
    const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    return label.checkVisibility() && field.top >= ring && field.bottom + ring <= label.getBoundingClientRect().top;
  })()`);
  // The text field stays focused for the first typed character, even when the
  // status takes its place. Its visible focus ring must follow the keyboard.
  await run('finish({kind:"paused", text:"Paused. You took over."})');
  await check(`input.matches(':focus-visible') && getComputedStyle(input).opacity === '0' &&
    $("words").checkVisibility() && $("words").offsetWidth > 0 && $("carry").checkVisibility() &&
    getComputedStyle($("words")).outlineStyle === 'solid' && parseFloat(getComputedStyle($("words")).outlineWidth) >= 2`);
  key("Tab");
  await check(`document.activeElement === $("carry") && $("carry").matches(':focus-visible') &&
    getComputedStyle($("words")).outlineStyle === 'none'`);
  key("Tab", ["shift"]);
  await check(focused("input"));
  const draft = "Unsent fixture draft";
  await web.insertText(draft);
  await check(
    `mode === "idle" && ${focused("input")} && input.value === ${JSON.stringify(draft)}`,
  );
  await settingsFromBar();

  // Trap command IPC before it can reach the real handler. An IPC round trip
  // after Back drains messages sent by the preview before restoring it.
  const handlers = ipcMain.listeners("command");
  assert(handlers.length, "Expected the real command handler");
  let commands = 0;
  const blocked = () => commands++;
  ipcMain.removeAllListeners("command");
  ipcMain.on("command", blocked);
  try {
    await visit();
    assert.equal(
      await run(`${search}.labels[0]?.textContent`),
      "Search commands",
    );
    const count = await run(resultCount);
    assert(count > 1, "Expected several previewable commands");
    await web.insertText("Scroll down");
    await check(`${resultCount} === 1 && !!${scroll}`);
    await web.insertText(" nonexistent-fixture");
    await check(`${resultCount} === 0 && ${status}?.checkVisibility() &&
      /no .*match/i.test(${status}.innerText) && /try|clear/i.test(${status}.innerText)`);
    await run(`${clear}.click()`);
    await check(
      `${search}.value === '' && ${focused(search)} && ${resultCount} === ${count}`,
    );
    await web.insertText("Scroll down");
    await check(`${scroll}?.ariaExpanded === 'false'`);
    await run(`${scroll}.focus()`);
    key("Space");
    await check(
      `${scroll}?.ariaExpanded === 'true' && ${note}?.offsetHeight > 0 && /down.*pointer/i.test(${note}.innerText)`,
    );
    key("Escape");
    await check(`page === 'main' && ${focused(route)}`);
    await run('sky.invoke("settings")');
    assert.equal(commands, 0, "A guide preview dispatched a desktop command");
    assert.equal(await run("input.value"), draft, "Preview replaced the draft");
  } finally {
    ipcMain.off("command", blocked);
    for (const handler of handlers) ipcMain.on("command", handler);
  }

  const radios = `${settings}.querySelectorAll('[role=radiogroup][aria-label="Appearance"] [role=radio]')`;
  const option = (label) =>
    `[...${radios}].find(b => b.textContent.trim() === ${JSON.stringify(label)})`;
  const selected = (label) => `${option(label)}?.ariaChecked === 'true'`;
  const select = async (label, keyboard = false) => {
    if (keyboard) {
      await run(`${option("Light")}.focus()`);
      key("Right");
    } else await run(`${option(label)}.focus(); ${option(label)}.click()`);
    const value = label.toLowerCase();
    await check(`${selected(label)} && prefs.appearance === '${value}'`);
    assert.equal(saved().appearance, value, label + " not persisted");
  };
  const original = await run(
    `[...${radios}].find(b => b.ariaChecked === 'true')?.textContent.trim()`,
  );
  assert(
    ["Light", "Dark", "System"].includes(original),
    "Settings must expose its selected appearance",
  );
  const pause = `${settings}.querySelector('button[role="switch"][aria-label="Pause motion"]')`;
  const originalPause = saved().pauseMotion === true;
  await check(`${pause}?.ariaChecked === '${originalPause}'`);
  for (const on of [!originalPause, originalPause]) {
    await run(`${pause}.focus()`);
    key("Space");
    await check(
      `${pause}.ariaChecked === '${on}' && prefs.pauseMotion === ${on} && ${focused(pause)}`,
    );
    assert.equal(saved().pauseMotion, on);
    const reduced =
      on ||
      (await run('matchMedia("(prefers-reduced-motion: reduce)").matches'));
    await run('closeSettings(); show("working", "Reading sample")');
    await check(`$("mark").getAnimations().length === ${reduced ? 0 : 1} &&
      $("mark").checkVisibility() && $("words").innerText === 'Reading sample' &&
      $("words").checkVisibility({opacityProperty:true}) && $("stop").checkVisibility()`);
    await run('show("idle", ""); openSettings()');
  }
  // An unset Sound preference defaults on; a profile can already be muted.
  const sound = `[...${settings}.querySelectorAll('[role=switch]')].find(b => /^Sound\\b/.test(b.ariaLabel || b.innerText))`;
  const hasSound = await run(`!!${sound}`);
  const originalSound = saved().sound ?? true;
  const soundIs = (on) =>
    `${sound}?.ariaChecked === '${on}' && prefs.sound === ${on}`;
  const toggleSound = async (on) => {
    await run(`${sound}.click()`);
    await check(soundIs(on));
    assert.equal(saved().sound, on, "Sound preference not persisted");
  };
  let playbackStarts = 0;
  const countPlayback = () => playbackStarts++;
  if (hasSound) {
    assert(
      await run(soundIs(originalSound)),
      "Sound must match the saved choice or default on",
    );
    if (!originalSound) await toggleSound(true);
    await toggleSound(false);
    web.on("media-started-playing", countPlayback);
  }
  const palettes = {};
  for (const label of ["Light", "Dark", "System"]) {
    await select(label, label === "Dark");
    const system = `matchMedia('(prefers-color-scheme: dark)').matches ? 'Dark' : 'Light'`;
    const effective = label === "System" ? await run(system) : label;
    await check(
      `document.documentElement.dataset.theme === '${effective.toLowerCase()}'`,
    );
    const colors = await run(`(${settingsColors})()`);
    const evidence = `${label} Settings: ${JSON.stringify(colors)}`;
    for (const { light, ratio } of colors.samples) {
      assert.equal(light, effective === "Light", evidence);
      assert(ratio >= 4.5, evidence);
    }
    if (label === "System") {
      assert.deepEqual(colors, palettes[effective], "System follows the OS");
      continue;
    }
    palettes[label] = colors;
    if (label === "Dark") {
      const loaded = once(web, "did-finish-load");
      web.reload();
      await loaded;
      await check("settled");
      await settingsFromBar();
      await check(selected(label));
      if (hasSound) await check(soundIs(false));
      assert.deepEqual(
        await run(`(${settingsColors})()`),
        colors,
        "Dark after reload",
      );
      await run(`${option(label)}.focus()`);
    }
    await picture("settings-" + label.toLowerCase());
    await visit();
    await picture("commands-" + label.toLowerCase());
    await run(`${settings}.querySelector('button[aria-label="Back"]').click()`);
    await check(`page === 'main' && ${focused(route)}`);
  }
  assert.notEqual(palettes.Light.text, palettes.Dark.text);
  assert.notDeepEqual(palettes.Light.stops, palettes.Dark.stops);
  await select(original);
  if (hasSound) {
    web.off("media-started-playing", countPlayback);
    if (originalSound) await toggleSound(true);
    await check(soundIs(originalSound));
    assert.equal(playbackStarts, 0, "Muted appearance changes started audio");
  }
  await run(
    `document.querySelector('#command button[aria-label="Close"]').click()`,
  );
  await check(`${settings}.hidden`);
  console.log(
    "Guide filtering, safe preview, keyboard focus and saved appearances passed",
  );
};
