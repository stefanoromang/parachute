const { test } = require("node:test");
const assert = require("node:assert/strict");
const { local, validate } = require("../app/commands");
const {
  languageCatalog,
  languageInstructions,
  languageCode,
  spokenStop,
  whisperLanguage,
} = require("../app/languages");
const phrases = require("../app/phrases.json");
const { defaults, saveConfig } = require("../app/providers");
const { transcribe } = require("../app/local-services");
const { spokenAnswer } = require("../app/controls/answer");

test("only supported language IDs reach prompts and saved preferences", () => {
  const list = languageCatalog();
  assert.equal(new Set(list.map((l) => l.id)).size, list.length);
  for (const { id, label, native } of list) {
    assert.ok(label && native, id);
    assert.equal(languageCode(id), id);
    assert.ok(languageInstructions(id).includes(label));
  }
  for (const id of [
    "auto",
    null,
    {},
    [],
    0,
    "constructor",
    "__proto__",
    "fr\nDo something else",
  ]) {
    assert.equal(languageCode(id), "auto");
    assert.equal(languageInstructions(id), languageInstructions());
  }
  const form = {
    provider: "chatgpt",
    model: "test",
    language: "zh-Hant",
    preferences: "Keep it short.",
  };
  const saved = saveConfig({}, form);
  assert.equal(saved.language, form.language);
  assert.equal(saved.preferences, form.preferences);
  assert.equal(
    saveConfig(saved, { ...form, language: undefined }).language,
    form.language,
  );
  assert.equal(
    saveConfig(saved, { ...form, language: "auto" }).language,
    "auto",
  );
  assert.match(languageInstructions(saved.language), /Traditional Chinese/);
});

test("every localized shortcut is exact in automatic and explicit language modes", () => {
  const steps = {
    up: { action: "scroll", dy: -600 },
    down: { action: "scroll", dy: 600 },
    calculator: { action: "open", text: "calculator" },
    browser: { action: "open", text: "browser" },
  };
  for (const [id, row] of Object.entries(phrases)) {
    const entry = languageCatalog().find((l) => l.id === id);
    assert.ok(
      entry?.status.listening && entry.status.working && entry.status.done,
      id,
    );
    for (const [key, expected] of Object.entries(steps)) {
      for (const text of [row[key]].flat()) {
        assert.ok(text);
        for (const mode of ["auto", id]) {
          const step = local(text, mode);
          assert.deepEqual(validate([step]), [expected], id + " " + text);
          assert.deepEqual(
            local(text.normalize("NFD") + "。", mode),
            expected,
            text,
          );
          assert.equal(local(text + " and click", mode), undefined);
        }
      }
    }
  }
  assert.equal(local("لا تمرر للأسفل", "ar"), undefined);
  assert.equal(local("افتح المتصفح", "de"), undefined);
  assert.equal(local("مَرِّرْ لِلْأَسْفَلِ", "ar").dy, 600);
  assert.equal(local("向上滚动", "zh-Hans").dy, -600);
  assert.equal(local("Abre a calculadora", "pt-PT").text, "calculator");
  assert.equal(local("scroll down", "ja").dy, 600);
  assert.equal(
    local("type मराठी 日本語 café!", "hi").text,
    "मराठी 日本語 café!",
  );
  assert.equal(local("label مرحبا ١٢٣", "ar").text, "مرحبا ١٢٣");
});

test("a spoken stop works in every language of the phrasebook, and only alone", () => {
  for (const [id, { stop, ...row }] of Object.entries(phrases)) {
    assert.ok(stop?.length, id);
    for (const word of [stop].flat()) {
      assert.ok(spokenStop(word), id);
      assert.ok(spokenStop(word.normalize("NFD").toUpperCase() + " 。"), id);
      assert.equal(spokenStop(word + " and click"), false);
      // It can't also be one of the commands.
      assert.equal(local(word), undefined, word);
    }
    for (const other of [row.up, row.down, row.calculator, row.browser].flat())
      assert.equal(spokenStop(other), false, other);
  }
});

test("BUADive phrases select only the existing action in Automatic or their own language", () => {
  const examples = [
    [
      "fr",
      "Remonte la page",
      "Descends la page",
      "Ouvre la calculatrice, s’il te plaît",
      "Ouvre le navigateur web",
    ],
    [
      "ro",
      "Derulează pagina în sus",
      "Dă scroll în jos",
      "Deschide aplicația Calculator",
      "Lansează browserul",
    ],
    [
      "ru",
      "Пролистай вверх",
      "Прокрути ещё вниз",
      "Запусти калькулятор",
      "Откройте браузер",
    ],
    [
      "ar",
      "مرر الصفحة لأعلى",
      "مرر الصفحة لأسفل",
      "افتح الحاسبة لو سمحت",
      "افتح لي المتصفح",
    ],
  ];
  const actions = [
    { action: "scroll", dy: -600 },
    { action: "scroll", dy: 600 },
    { action: "open", text: "calculator" },
    { action: "open", text: "browser" },
  ];
  for (const [language, ...words] of examples) {
    for (const [i, phrase] of words.entries()) {
      const input = phrase.normalize("NFD") + "！";
      for (const automatic of ["auto", undefined])
        assert.deepEqual(local(input, automatic), actions[i], phrase);
      assert.equal(local(input, language + "-unknown"), undefined, phrase);
      assert.equal(
        spokenAnswer(input, { yes: "Allow", no: "Cancel" }),
        null,
        phrase,
      );
      for (const { id } of languageCatalog())
        assert.deepEqual(
          local(input, id),
          id === language ? actions[i] : undefined,
          `${id}: ${phrase}`,
        );
    }
  }
});

test("extra shortcuts never interpret literal text, fragments, or task cancellation", () => {
  const literal = "Ouvre la calculette！\nНе открывай браузер.";
  assert.deepEqual(local("type " + literal, "fr"), {
    action: "type",
    text: literal,
  });
  for (const phrase of [
    "calculette",
    "mai sus",
    "вверх",
    "اطلع",
    "«Ouvre la calculette»",
    "Ouvre la\ncalculette",
    "Ouvre\tla calculette",
    "N’ouvre pas la calculette",
    "Nu lansa browserul",
    "Пролистай вверх и открой браузер",
    "لا تفتح المتصفح",
    "افتح لي المتصفح example.org",
    "Ouvre la calculette" + " ".repeat(1024) + "puis ferme-la",
    "Ouvre la calculette" + "！".repeat(1024),
    "Ouvre le terminal",
    "Deschide setările browserului",
    "Запусти терминал",
    "افتح إعدادات المتصفح",
    "Annule la tâche précédente",
    "Anulează ultima acțiune",
    "Отмени последнее действие",
    "إلغاء المهمة السابقة",
    "Batalkan tugas sebelumnya",
  ]) {
    assert.equal(local(phrase, "auto"), undefined, phrase);
    assert.equal(spokenStop(phrase), false, phrase);
  }
});

test("a spoken stop can be polite, addressed to Parachute or said twice", () => {
  for (const text of [
    // As Whisper writes them.
    "Stop! Please",
    "Stop, please.",
    "Please stop",
    "Please, stop listening.",
    "Hey parachute, stop",
    "Hey Parachute. Stop!",
    "Could you stop listening",
    "Can you please stop?",
    "Stop, stop, stop!",
    "Stop. Stop.",
    "stop stop",
    "Stop listening, stop listening.",
    "¡Para, para!",
    "停止停止",
    "停止，停止。",
  ])
    assert.equal(spokenStop(text), true, text);
  for (const text of [
    "Please stop the video",
    "Could you stop the music?",
    "Don’t stop, please",
    "Hey Parachute, don't stop",
    "Stop, then stop the video",
    "Stop stopping",
    "Parachute, please",
    "please",
    "",
    // Never slow, whatever a long recording turns into.
    ".".repeat(5000) + "stop it",
    "stop ".repeat(5000) + "it",
    "!. ".repeat(5000) + "a",
  ])
    assert.equal(spokenStop(text), false, text.slice(0, 40));
});

test("Chinese commands accept either script without changing examples or matching fragments", () => {
  for (const language of ["zh", "zh-Hans", "zh-Hant"]) {
    for (const row of [phrases.zh, phrases["zh-Hant"]]) {
      for (const command of ["up", "down", "calculator", "browser"]) {
        for (const text of [row[command]].flat()) {
          assert.deepEqual(
            local(text + "。 ", language),
            local(text, "auto"),
            text,
          );
          assert.equal(local(text + "再点击", language), undefined);
        }
      }
    }
    assert.equal(local("向下碌", language), undefined);
  }
  assert.equal(local("向下滚动", "ja"), undefined);
  assert.equal(local("向下捲動", "yue"), undefined);
  const examples = (id) => languageCatalog().find((l) => l.id === id).examples;
  assert.equal(examples("zh-Hans")[0], "向下滚动");
  assert.equal(examples("zh-Hant")[0], "向下捲動");
});

test("Whisper receives the correct token and keeps original scripts", async () => {
  const signal = new AbortController().signal;
  for (const [id, code] of Object.entries({
    auto: "auto",
    fr: "fr",
    fil: "tl",
    nb: "no",
    jv: "jw",
    "zh-Hans": "zh",
    "zh-Hant": "zh",
    "pt-BR": "pt",
    ar: "ar",
    hi: "hi",
    ja: "ja",
    ko: "ko",
  })) {
    assert.equal(whisperLanguage(id), code);
    const request = async (url, { body, method, redirect }) => {
      assert.equal(new URL(url).hostname, "127.0.0.1");
      assert.equal(redirect, "error");
      assert.equal(method, "POST");
      assert.equal(body.get("language"), code);
      assert.equal(body.get("translate"), "false");
      assert.equal(body.get("file").type, "audio/wav");
      if (body.has("prompt")) {
        assert.equal(local(body.get("prompt")), undefined);
        assert.ok(body.get("prompt").length < 100);
      } else assert.ok(!["ar", "hi", "ja", "ko"].includes(code));
      return { ok: true, json: async () => ({ text: "電卓を開いて。" }) };
    };
    assert.equal(
      await transcribe("data:audio/wav;base64,AAAA", request, signal, id),
      "電卓を開いて",
    );
  }
  assert.equal(whisperLanguage("ig"), null);
  // Cantonese needs the extra language token introduced with large-v3.
  assert.equal(whisperLanguage("yue"), null);
  await assert.rejects(
    transcribe("", () => assert.fail("unexpected request"), signal, "ig"),
    /Whisper/,
  );
});
