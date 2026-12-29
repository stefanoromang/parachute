const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");
const { translate } = require("../app/i18n");

// The real Settings pages. A row is what its builder was asked to draw.
function settingsPages(prefs, voices = []) {
  const sent = [];
  const asked = [];
  const row = (kind) => (title, detail, _, props) => ({
    kind,
    title,
    detail: detail || "",
    ...props,
  });
  const page = vm.createContext({
    window: { addEventListener() {} },
    speechSynthesis: { getVoices: () => voices },
    SpeechSynthesisUtterance: class {},
    panel: { addEventListener() {} },
    fail: assert.fail,
    choices: () => ({}),
    segments: () => ({}),
    $: () => ({ querySelector() {} }),
    h: () => ({}),
    tr: (text, values) => translate("en", text, values),
    tip: (text) => ({ kind: "tip", title: text, detail: "" }),
    two: (button) => button,
    btn: (_, title, press) => ({ kind: "button", title, press }),
    row: row("row"),
    opens: row("opens"),
    toggles: (title, detail, on, change, props) => ({
      ...row("toggles")(title, detail, on, props),
      on,
      change,
    }),
    sky: {
      invoke: (...args) => {
        asked.push(JSON.parse(JSON.stringify(args)));
        return new Promise(() => {});
      },
      send: (...args) => sent.push(args),
    },
    saved: {
      platform: "linux",
      provider: "chatgpt",
      configured: true,
      model: "gpt-6.1-terra",
      voice: true,
      autoListen: false,
      language: "auto",
      languages: [],
      permissions: {},
      shortcutKeys: [],
      hears: "ai",
      deaf: false,
      hearers: [],
      ...prefs,
    },
  });
  for (const file of ["ai.js", "settings.js"])
    vm.runInContext(
      fs.readFileSync(path.join(__dirname, "../app", file), "utf8"),
      page,
    );
  vm.runInContext("var prefs = saved", page);
  const open = (name) =>
    vm.runInContext(`pages.${name}()`, page).filter((r) => r?.title);
  return { open, sent, asked };
}
const speech = (rows) =>
  rows.find((r) => r.title === "Turn speech into text on this computer");

test("Spoken answers remembers the switch even when no local voice is available", () => {
  for (const on of [true, false]) {
    const { open, asked } = settingsPages({ spokenAnswers: on }, [
      { name: "Online", localService: false, default: true },
    ]);
    const control = open("voice").find((r) => r.title === "Spoken answers");
    assert.ok(control);
    assert.equal(control.on, on);
    assert.match(control.detail, /no.*local voice|no.*on-device voice/i);
    control.change(!on);
    assert.deepEqual(asked.at(-1), ["set", "spokenAnswers", !on]);
  }
});

test("an older Sound-on profile shows Spoken answers off until explicitly chosen", () => {
  for (const saved of [
    {},
    { spokenAnswers: null },
    { spokenAnswers: "true" },
  ]) {
    const { open, asked } = settingsPages(
      { ...saved, sound: true, hears: "here" },
      [{ localService: true, default: true, lang: "en" }],
    );
    const voice = open("voice").find((r) => r.title === "Spoken answers");
    assert.equal(voice.on, false);
    assert.equal(open("main").find((r) => r.title === "Sound").on, true);
    assert.deepEqual(asked, [["settings"]]);
    voice.change(true);
    assert.deepEqual(asked.at(-1), ["set", "spokenAnswers", true]);
  }
});

test("opening Updates is local; Check now is the only update control", () => {
  const { open, asked } = settingsPages({
    version: "0.6.2",
    packaged: true,
    automaticUpdates: true,
    updatesItself: true,
  });
  const rows = open("updates");
  assert.ok(rows.some((r) => r.title.includes("0.6.2")));
  assert.ok(rows.some((r) => (r.title + r.detail).includes("GitHub")));
  assert.ok(!rows.some((r) => r.kind === "toggles"));
  const buttons = rows.filter((r) => r.kind === "button");
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].title, "Check now");
  assert.deepEqual(asked, [["settings"]]);
  buttons[0].press({ isTrusted: false });
  assert.deepEqual(asked, [["settings"]]);
  buttons[0].press({ isTrusted: true });
  assert.deepEqual(asked, [["settings"], ["checkUpdates"]]);
});

test("CollectivIQ settings describe the active key without showing its value", () => {
  const variable = "PARACHUTE_CUSTOM_API_KEY";
  for (const [custom, expected] of [
    [{ saved: true, env: null }, "Key saved on this computer"],
    [{ saved: true, env: variable }, "Key from " + variable],
    [{ saved: false, env: variable }, "Key from " + variable],
    [{ saved: false, env: null }, "No API key configured"],
  ]) {
    const { open } = settingsPages({
      provider: "custom",
      customBaseUrl: "https://api.prod.collectiviq.ai/v1",
      credentials: { custom },
    });
    assert.equal(
      open("ai").find((entry) => entry.title === "CollectivIQ").detail,
      expected,
    );
  }
});

test("the Voice page doesn't say ChatGPT hears you when the chosen model can't", () => {
  const { open } = settingsPages({
    deaf: true,
    hearers: ["gpt-6.9-nova", "gpt-6.3-astra"],
  });
  const rows = open("voice");
  assert.equal(speech(rows).detail, "Off. This ChatGPT model can’t hear you.");
  assert.equal(speech(rows).warn, true);
  // It names a model people know from the list of models.
  const other = rows.at(-1);
  assert.equal(other.title, "Choose another model");
  assert.equal(other.detail, "GPT-6.3 Astra can hear you");
  assert.equal(other["data-page"], "ai");
  // Nothing goes to ChatGPT then, so the page doesn't say so either.
  assert(!rows.some((r) => /ChatGPT until|hears you/.test(r.detail)));
  const voice = open("main").find((r) => r["data-page"] === "voice");
  assert.equal(voice.detail, "This ChatGPT model can’t hear you");
  assert.equal(voice.warn, true);
});

test("without a ChatGPT model that can hear, the Voice page offers only the switch", () => {
  const rows = settingsPages({ deaf: true }).open("voice");
  assert.equal(rows.at(-1), speech(rows));
});

test("a ChatGPT model that can hear keeps the Voice page as it was", () => {
  const { open, sent } = settingsPages({ hearers: ["gpt-6.1-terra"] });
  const rows = open("voice");
  assert.equal(speech(rows).detail, "Off. ChatGPT hears you directly.");
  assert(!speech(rows).warn);
  assert.equal(rows.at(-1), speech(rows));
  assert.deepEqual(sent, []);
});

test("the Voice page asks ChatGPT only while the answer matters and isn't known", () => {
  // Starting the connector is enough. It reads which models can hear.
  const { open, sent } = settingsPages({ deaf: null });
  const rows = open("voice");
  assert.equal(speech(rows).detail, "Off. ChatGPT hears you directly.");
  assert.deepEqual(sent, [["warm"]]);
  for (const prefs of [
    { deaf: null, voice: false },
    { hears: "here" },
    { provider: "google", hears: "here" },
    { provider: "gemini" },
  ]) {
    const { open, sent } = settingsPages(prefs);
    open("voice");
    assert.deepEqual(sent, [], JSON.stringify(prefs));
  }
});

test("turning a live conversation on or off keeps both models somebody chose", () => {
  const models = {
    openai: "gpt-6.2-sol",
    api: "gpt-realtime-2.1",
    google: "gemini-4-neon",
    gemini: "gemini-3.8-live",
    openrouter: "x/some-model",
    routerlive: "google/gemini-3.8-live",
  };
  for (const [provider, on, next] of [
    ["openai", true, "api"],
    ["api", false, "openai"],
    ["google", true, "gemini"],
    ["gemini", false, "google"],
    ["openrouter", true, "routerlive"],
    ["routerlive", false, "openrouter"],
  ]) {
    const { open, asked } = settingsPages({
      provider,
      model: models[provider],
      models,
      credentials: {},
    });
    const row = open("ai").find((r) => r.title === "Live conversation");
    assert.equal(row.on, !on);
    row.change(on);
    assert.deepEqual(asked.at(-1), [
      "connect",
      { connection: next, model: models[next] },
    ]);
  }
});
