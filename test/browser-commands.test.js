const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  browserCommand,
  browserMessage,
  browserProposal,
} = require("../app/browser-commands");
const { question } = require("../app/controls/question");
const { translate } = require("../app/i18n");

test("browser commands keep the older app launcher and unrelated requests intact", () => {
  for (const phrase of [
    "open browser",
    "Parachute, open browser!",
    "Open browser app",
    "open browser, please",
    "open my browser",
    "open browser！",
    "Browser öffnen",
    "Browser öffnen.",
    "Parachute, Browser öffnen!",
    "find Browser in the menu",
    "type browser type Search = hi",
  ])
    assert.equal(browserCommand(phrase), undefined);
  assert.deepEqual(
    browserCommand(
      "Parachute, please open browser https://EXAMPLE.org/News?q=City",
    ),
    { action: "open", url: "https://example.org/News?q=City" },
  );
  for (const end of [", please", " please", ", please."])
    assert.deepEqual(
      browserCommand("open browser https://example.org/please" + end),
      { action: "open", url: "https://example.org/please" },
    );
  assert.deepEqual(browserCommand("Browser click   Find  flights"), {
    action: "click",
    name: "Find flights",
  });
  assert.deepEqual(browserCommand("browser type Search = A = B  "), {
    action: "type",
    name: "Search",
    text: "A = B  ",
  });
  for (const phrase of [
    "close browser",
    "Close browser.",
    "close browser, please!",
    "close browser。",
    "close browser .",
    "Hey Parachute. Please close browser.",
  ])
    assert.deepEqual(browserCommand(phrase), { action: "close" }, phrase);
});

test("a long browser command is refused at once", () => {
  const started = performance.now();
  for (const start of ["close browser ", "browser type Search "])
    assert.deepEqual(browserCommand(start + ".".repeat(100_000) + "x"), {
      action: "invalid",
    });
  assert.deepEqual(
    browserCommand("open browser x" + " ".repeat(100_000) + "x"),
    { action: "invalid" },
  );
  assert.ok(performance.now() - started < 1000);
});

test("invalid browser requests never fall through or echo private details", () => {
  for (const input of [
    "open browser file:///test",
    "open browser http://example.org",
    "please open browser https://invalid@invalid.example",
    "browser click",
    "browser in Travel click Edit",
    "browser in Password > click Edit",
    "browser in  > click First",
    "browser in Travel > close browser",
    "browser in Travel > open browser https://example.org/",
    "browser in Travel > select Flight = ",
    "browser select Password = sample",
    "browser select Sort",
    "browser select Sort = a\nb",
    "browser select Sort = secret",
    "browser select Sort = " + "a ".repeat(52),
    "browser type",
    "browser type Password = private",
    "close browser now",
    "close browser now.",
    "Browser öffnen private sample",
    "browser type Search =   ",
    "browser type PIN = a\u0000b",
    "browser type Search = " + "abc".repeat(1700),
  ])
    assert.deepEqual(browserCommand(input), { action: "invalid" });
  for (const code of ["toString", "private", "__proto__", null])
    assert.equal(browserMessage(code), browserMessage("refused"));
});

test("a scope is explicit and never changes the meaning of an old label or typed text", () => {
  assert.deepEqual(browserCommand("browser click Sign in now"), {
    action: "click",
    name: "Sign in now",
  });
  assert.deepEqual(browserCommand("Parachute, browser in May > click Edit"), {
    action: "click",
    name: "Edit",
    scope: "May",
  });
  assert.deepEqual(
    browserCommand("browser in Travel plans > type Notes = a > b = c  "),
    {
      action: "type",
      name: "Notes",
      text: "a > b = c  ",
      scope: "Travel plans",
    },
  );
  assert.deepEqual(browserCommand("Browser SELECT Sort = Most recent"), {
    action: "select",
    name: "Sort",
    text: "Most recent",
  });
});

test("a scoped review names the site and group even for a risky button or menu choice", () => {
  for (const locale of ["en", "ko", "zh-Hans", "zh-Hant"]) {
    const tr = (s, v) => translate(locale, s, v);
    for (const command of [
      "click Delete",
      "type City = Seoul",
      "select From = Seoul",
    ]) {
      const step = browserCommand("browser in Flights > " + command);
      const proposal = browserProposal({
        ...step,
        origin: "https://sample.invalid",
      });
      const result = question(proposal, tr, { voice: true });
      assert.equal(result.spoken, false);
      assert.ok(result.details.includes("https://sample.invalid"));
      assert.ok(result.details.includes("Flights"));
      assert.ok((result.title + result.details).includes(step.name));
      if (step.text) assert.ok(result.details.includes("Seoul"));
      if (locale !== "en") {
        assert.doesNotMatch(result.title, /Choose an option/);
        assert.doesNotMatch(result.details, /Inside /);
      }
    }
    if (locale !== "en")
      assert.notEqual(
        tr(browserMessage("unconfirmed")),
        browserMessage("unconfirmed"),
      );
  }
});

test("review shows hidden characters in browser labels, groups and option names", () => {
  const step = browserCommand("browser in AㅤB > select CㅤD = EㅤF");
  const proposal = browserProposal({
    ...step,
    origin: "https://sample.invalid",
  });
  const result = question(proposal, (s, v) => translate("en", s, v));
  assert.ok(result.title.includes("C[U+3164]D"));
  assert.ok(result.details.includes("A[U+3164]B"));
  assert.ok(result.details.includes("E[U+3164]F"));
});

test("Dry run includes the full validated browser address, replacement and chosen option, even after escaping", () => {
  const tr = (s, v) => translate("en", s, v);
  const origin = "https://sample.invalid";
  const url = origin + "/" + "p".repeat(4000) + "?choice=last";
  const text = "x".repeat(4800) + "\t<b>field ending</b>  ";
  const fillers = "ㅤ".repeat(30);
  const visibleFillers = "[U+3164]".repeat(30);
  for (const [input, expected, details] of [
    ["open browser " + url, "open", [url]],
    [
      "browser type Notes = " + text,
      "type",
      [origin, "Notes", "x".repeat(4800) + "⇥<b>field ending</b>  "],
    ],
    [
      `browser in G${fillers}roup > select F${fillers}ield = O${fillers}ption`,
      "select",
      [
        origin,
        "G" + visibleFillers + "roup",
        "F" + visibleFillers + "ield",
        "O" + visibleFillers + "ption",
      ],
    ],
  ]) {
    const command = browserCommand(input);
    assert.equal(command.action, expected);
    const action = expected === "open" ? "open site" : "browser " + expected;
    const sheet = question(
      { step: { action: "preview" }, batch: [{ ...command, action, origin }] },
      tr,
    );
    for (const literal of details)
      assert.ok(sheet.details.includes(literal), action);
  }
});

test("browser questions identify the site, a replacement, and risky controls without voice consent", () => {
  const origin = "https://shop.example:8443";
  const proposal = browserProposal({
    origin,
    action: "type",
    name: "Search",
    text: "🍓\n\u202etest",
  });
  for (const locale of ["en", "ko", "zh-Hans", "zh-Hant"]) {
    const tr = (s, v) => translate(locale, s, v);
    const words = question(proposal, tr, { voice: true });
    assert.equal(words.spoken, false);
    assert.ok(words.title.includes("Search"));
    assert.ok(words.details.includes(origin));
    assert.match(words.details, /🍓↵\n\[U\+202E\]test/);
    if (locale !== "en") assert.doesNotMatch(words.title, /Replace text/);
    for (const name of ["Pay", "Delete", "Send", "Accept", "Find"]) {
      const q = browserProposal({
        origin,
        action: "click",
        name,
        role: "button",
        x: 500,
        y: 500,
      });
      const result = question(q, tr, { voice: true });
      assert.equal(result.spoken, false);
      assert.ok(result.details.includes(origin));
      assert.ok((result.title + result.details).includes(name));
    }
  }
});
