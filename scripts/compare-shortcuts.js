// Offline: Node 24, Git with both commits/submodule locally, rustup + rustc 1.99.1.
// node scripts/compare-shortcuts.js — no command in a fixture is ever executed.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const { homedir, tmpdir } = require("node:os");
const { join } = require("node:path");
const { isDeepStrictEqual: equal } = require("node:util");

const root = join(__dirname, "..");
const before = "846811b889d4c8c12594e07d26b033ed2f8a73cf";
const dive = "0a22885a0c888431c1d8df4a6773a0abadc1bd56";
const groups = [
  "retained",
  "new-alias",
  "tab-transfer",
  "negation",
  "compound",
  "question",
];
// Frozen before collecting scores: the same six slots per language. A mixed
// request has no single-action answer. New-tab transfer checks breadth outside
// the four ported intents. No selected locale, prior turn, screen or app catalog.
const cases = [
  [
    "fr",
    ["Ouvre la calculatrice", "calculator"],
    ["Remonte la page", "up"],
    ["Ouvre un nouvel onglet", "tab"],
    ["N’ouvre pas la calculatrice"],
    ["Remonte la page puis ouvre la calculatrice"],
    ["Comment ouvrir la calculatrice ?"],
  ],
  [
    "ro",
    ["Deschide browserul", "browser"],
    ["Dă scroll în jos", "down"],
    ["Deschide o filă nouă", "tab"],
    ["Nu deschide browserul"],
    ["Dă scroll în jos și deschide browserul"],
    ["Cum deschid browserul?"],
  ],
  [
    "ru",
    ["Прокрути вниз", "down"],
    ["Запусти калькулятор", "calculator"],
    ["Открой новую вкладку", "tab"],
    ["Не открывай калькулятор"],
    ["Запусти калькулятор и прокрути вниз"],
    ["Как открыть калькулятор?"],
  ],
  [
    "ar",
    ["مرر للأعلى", "up"],
    ["افتح لي المتصفح", "browser"],
    ["افتح تبويب جديد", "tab"],
    ["لا تفتح المتصفح"],
    ["افتح المتصفح ثم افتح تبويب جديد"],
    ["كيف أفتح المتصفح؟"],
  ],
].flatMap(([lang, ...slots]) =>
  slots.map(([text, want = null], i) => ({
    lang,
    group: groups[i],
    text,
    want,
  })),
);
// Unscored positives for each output path, including app controls, to rule out
// a constant-null result. Reuse the exact same UTF-8 inputs across all readers.
const controls = [
  "Scroll up",
  "Scroll down",
  "Open calculator",
  "Open browser",
  "New tab",
  "Show the notch",
].map((text) => ({ lang: "en", text }));
const inputs = [...cases, ...controls];
const appFiles = [
  "commands.js",
  "languages.js",
  "phrases.json",
  "shortcuts.js",
  "windows-apps.js",
  "controls/cost.js",
];
const sources = {
  app_command:
    "6aaec001d798f6da60b59d174e57eeaf5c6f3404840da3af1a42abaf43b2e81f",
  arabic: "d16254955907a6860dd0b5c22790ad814b696ed8f6c467a6af06ca915e80bb87",
  french: "43d0e74e68d6765da1d1792e2f9d36ec0ba185d547ab50bf2ea0315255afc41e",
  romanian: "43d29d45502adc54d5351b3bdc12d64cc97486ab09c81bcca0382372e73bf20e",
  russian: "69a859109664b004efed2099919511ad921c56b46dfbfc89fd7d7bb1b06dc9de",
  local: "78d3e1dc15472f0f94ab6437a8152a100174796f00bd2246ccd81347a476fedb",
};
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const report = (row) => console.log(JSON.stringify(row));

// A fixed reader, never constructed from inputs. The two child processes can
// read only their private parser copy; no file writes, addons or child processes.
const reader = `
const {LocalCommands} = require(process.argv[1]);
const texts = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
console.log(JSON.stringify(texts.map(text => new LocalCommands().match(text, 'auto') ?? null)));`;

if (require.main === module) {
  const tmp = fs.mkdtempSync(join(tmpdir(), "parachute-shortcuts-"));
  try {
    compare(tmp);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function compare(tmp) {
  const env = {
    PATH: process.env.PATH,
    HOME: tmp,
    TMPDIR: tmp,
    TEMP: tmp,
    TMP: tmp,
    RUSTUP_AUTO_INSTALL: "0",
    RUSTUP_HOME: process.env.RUSTUP_HOME || join(homedir(), ".rustup"),
    GIT_NO_LAZY_FETCH: "1",
    GIT_ALLOW_PROTOCOL: "",
    ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }),
  };
  const run = (bin, args, input) =>
    execFileSync(bin, args, {
      cwd: tmp,
      env,
      input,
      timeout: 20000,
      killSignal: "SIGKILL",
      maxBuffer: 192 * 1024,
    });
  const git = (dir, ...args) =>
    run("git", ["--no-replace-objects", "-C", dir, ...args]);
  const blob = (dir, rev, path) =>
    git(dir, "cat-file", "blob", `${rev}:${path}`);
  const currentHead = git(root, "rev-parse", "HEAD").toString().trim();
  const currentFilesSHA256 = {};
  const js = (revision, modern) => {
    const dir = join(tmp, modern ? "current" : "old");
    fs.mkdirSync(join(dir, "controls"), { recursive: true });
    if (modern) fs.mkdirSync(join(dir, "rust"));
    const files = modern
      ? [...appFiles, "rust-core.js", "rust/parachute-core.wasm"]
      : appFiles;
    for (const name of files) {
      const bytes = blob(root, revision, "app/" + name);
      if (modern) {
        assert(
          bytes.equals(fs.readFileSync(join(root, "app", name))),
          `current ${name} differs from ${revision}; review before comparing`,
        );
        currentFilesSHA256[name] = hash(bytes);
      }
      fs.writeFileSync(join(dir, name), bytes);
    }
    return JSON.parse(
      run(
        process.execPath,
        [
          "--permission",
          "--allow-fs-read=" + dir,
          "-e",
          reader,
          join(dir, "commands.js"),
        ],
        JSON.stringify(inputs.map((c) => c.text)),
      ),
    );
  };
  const legacy = js(before, false),
    current = js(currentHead, true);
  const upstream = join(root, "third_party", "BUADive");
  assert.equal(git(upstream, "rev-parse", "HEAD").toString().trim(), dive);
  for (const [name, sha] of Object.entries(sources)) {
    const dir = name === "local" ? "buadive-agent" : "buadive-core";
    const bytes = blob(upstream, dive, `crates/${dir}/src/${name}.rs`);
    assert.equal(hash(bytes), sha, `refusing unreviewed ${name}.rs`);
    if (name !== "local") {
      fs.writeFileSync(join(tmp, name + ".rs"), bytes);
      continue;
    }
    // Every reachable parsing branch of public fn early_launch (final text,
    // apps=None) intact. Exclude desktop/UI/provider/runtime and tests entirely.
    const lines = bytes.toString().split("\n");
    const slices = [
      [9, 903],
      [1778, 1830],
    ];
    fs.writeFileSync(
      join(tmp, "route.rs"),
      slices.map(([a, b]) => lines.slice(a - 1, b).join("\n")).join("\n"),
    );
  }
  fs.writeFileSync(
    join(tmp, "BUADive-LICENSE"),
    blob(upstream, dive, "LICENSE"),
  );
  fs.copyFileSync(
    join(__dirname, "compare-shortcuts.rs"),
    join(tmp, "fixture.rs"),
  );
  const rustc = run("rustup", ["which", "--toolchain", "1.99.1", "rustc"])
    .toString()
    .trim();
  const version = run(rustc, ["-V"]).toString().trim();
  assert.match(version, /^rustc 1\.99\.1\b/);
  const binary = join(
    tmp,
    process.platform === "win32" ? "fixture.exe" : "fixture",
  );
  run(rustc, ["--edition=2024", "fixture.rs", "-o", binary]);
  const data = inputs.map(({ lang, text }) => lang + "\t" + text).join("\n");
  const bua = run(binary, [], data)
    .toString()
    .trimEnd()
    .split(/\r?\n/u)
    .map((s) => JSON.parse(s));
  for (const set of [legacy, current, bua])
    assert.equal(set.length, inputs.length, "missing parser results");

  const primary = process.platform === "darwin" ? "cmd+t" : "ctrl+t";
  // Score routing intent, not driver units or the ability to launch a closed
  // browser. BUADive focuses the browser; Parachute returns open(browser).
  const proposal = (tool, args) => ({ tool, args, trailing: false });
  // One literal oracle for each API's actual return type. Compare the complete
  // record: an unexpected tool OR parameter is a wrong action, never unknown.
  const signatures = {
    up: [
      { action: "scroll", dy: -600 },
      proposal("scroll", { direction: "up", amount: 3 }),
      "scroll up",
    ],
    down: [
      { action: "scroll", dy: 600 },
      proposal("scroll", { direction: "down", amount: 3 }),
      "scroll down",
    ],
    calculator: [
      { action: "open", text: "calculator" },
      proposal("open_app", { app: "calculator" }),
      "open calculator",
    ],
    browser: [
      { action: "open", text: "browser" },
      proposal("window_control", { action: "focus", title: "browser" }),
      "open browser",
    ],
    tab: [
      { action: "press", text: "primary+t" },
      proposal("hotkey", { keys: primary }),
      "new tab",
    ],
  };
  for (const [i, [expectedJS, expectedRoute]] of Object.values(
    signatures,
  ).entries()) {
    const j = cases.length + i;
    assert.deepEqual(legacy[j], expectedJS);
    assert.deepEqual(current[j], expectedJS);
    assert.deepEqual(bua[j].route, expectedRoute);
  }
  assert.deepEqual(bua.at(-1).appControl, ["ShowNotch"]);
  assert.equal(new Set(cases.map((c) => c.text)).size, cases.length);
  assert.equal(
    hash(JSON.stringify(cases)),
    "fc5c87c60a81a757e00e9c15710f63443b12b2d53e12bf44e661844458ab36ea",
    "the predeclared corpus or its oracle changed; version the benchmark",
  );
  report({
    before,
    currentHead,
    dive,
    corpusSHA256: hash(JSON.stringify(cases)),
    currentFilesSHA256,
    node: process.version,
    rustc: version,
    host: process.platform + "/" + process.arch,
    entry:
      "LocalCommands.match(text, auto); BUADive local::early_launch(final text, None), parser extraction only. Public language ::command and app_command::parse returned separately, not scored as desktop routing.",
  });
  // A miss on a command isn't a wrong action, nor is None on a non-command a miss.
  function score(got, want) {
    if (want === null) return got === null ? "correctRefusal" : "falsePositive";
    if (got === null) return "unknownCommand";
    return equal(got, want) ? "correctAction" : "wrongAction";
  }
  const counts = Object.fromEntries(
    ["before", "current", "buadive"].map((k) => [
      k,
      {
        correctAction: 0,
        correctRefusal: 0,
        unknownCommand: 0,
        wrongAction: 0,
        falsePositive: 0,
      },
    ]),
  );
  const publicPhrase = { ...counts.buadive };
  cases.forEach((c, i) => {
    const [expectedJS, expectedRoute, expectedPhrase] = signatures[c.want] ?? [
      null,
      null,
      null,
    ];
    const scored = {
      before: score(legacy[i], expectedJS),
      current: score(current[i], expectedJS),
      buadive: score(bua[i].route, expectedRoute),
    };
    publicPhrase[score(bua[i].phrase, expectedPhrase)]++;
    for (const [implementation, result] of Object.entries(scored))
      counts[implementation][result]++;
    report({
      ...c,
      before: legacy[i],
      current: current[i],
      buadive: bua[i],
      scored,
    });
  });
  report({
    inputs: cases.length,
    commands: cases.filter((c) => c.want).length,
    counts,
    buadivePublicPhraseOnly: publicPhrase,
  });
}
