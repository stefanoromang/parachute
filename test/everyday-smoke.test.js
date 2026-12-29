const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { runInNewContext } = require("node:vm");
const {
  failureKind,
  fixtureProfile,
  screenReaderProof,
} = require("../scripts/smoke-everyday");

test("importing the Xvfb guard from another Electron entry never captures, sets a profile or exits", async () => {
  const file = require.resolve("../scripts/x11-capture");
  const calls = [];
  const context = {
    __filename: file,
    module: { exports: {} },
    process: {
      versions: { electron: "fixture" },
      env: {},
      argv: [
        "electron",
        require.resolve("../scripts/smoke-everyday"),
        "/fixture",
      ],
    },
    console: { error: () => calls.push("capture refused") },
    require: (id) =>
      id === "electron"
        ? { app: { exit: () => calls.push("exit") } }
        : require(id),
  };
  runInNewContext(fs.readFileSync(file, "utf8"), context);
  await new Promise(setImmediate);
  assert.equal(typeof context.module.exports.checkXvfb, "function");
  assert.deepEqual(calls, []);
  // The standalone capture is still a runnable test. With no hosted Xvfb it
  // must reach its own guard and fail, rather than silently doing nothing.
  context.process.argv[1] = file;
  runInNewContext(fs.readFileSync(file, "utf8"), { ...context });
  await new Promise(setImmediate);
  assert.deepEqual(calls, ["capture refused", "exit"]);
});

test("an unrelated zero Electron exit cannot pass the everyday job", () => {
  const file = require.resolve("../scripts/run-window");
  const source = fs.readFileSync(file, "utf8");
  const cleared = [];
  const run = (proof, paths) =>
    runInNewContext(source, {
      __dirname: path.dirname(file),
      console,
      process: {
        argv: ["node", file, "smoke-everyday"],
        platform: "linux",
        env: {},
      },
      require: (id) =>
        ({
          electron: "not-an-executable",
          "node:path": paths,
          "./x11-capture": { checkXvfb() {} },
          "../app/gnome": { usesX11Overlay: () => false },
          "node:child_process": {
            spawnSync: () => ({ status: 0, signal: null }),
          },
          "node:fs": {
            mkdtempSync: () => "/fixture",
            rmSync: (d) => cleared.push(d),
            existsSync: (f) =>
              proof && f === paths.join("/fixture", "everyday-passed"),
          },
        })[id] ?? require(id),
    });
  for (const paths of [path.posix, path.win32]) {
    assert.throws(() => run(false, paths), /without native and Orca proof/);
    run(true, paths);
  }
  assert.deepEqual(cleared, Array(4).fill("/fixture"));
});

test("renderer and Node failures have useful public categories, never arbitrary messages or stacks", () => {
  for (const [reason, expected] of [
    ["Uncaught ReferenceError: private sample", "ReferenceError"],
    [new TypeError("private sample"), "TypeError"],
    ["An object could not be cloned.", "unserializable renderer result"],
    [Error("Script failed to execute, private sample"), "renderer evaluation"],
    [
      Object.assign(Error("private sample"), { code: "ERR_ASSERTION" }),
      "assertion",
    ],
    ["private sample", "string rejection"],
    [null, "null rejection"],
    [undefined, "undefined rejection"],
    [{ message: "private sample", name: "private sample" }, "object rejection"],
  ])
    assert.equal(failureKind(reason), expected);
  assert.equal(
    failureKind(Object.assign(Error(), { code: "EVERYDAY_TIMEOUT" })),
    "condition timeout",
  );
});

test("Chromium switches cannot be mistaken for the disposable profile", () => {
  const script = path.resolve("scripts/smoke-everyday.js"),
    profile = path.resolve("parachute-window-test-fixture");
  const argv = [
    "electron",
    "--lang=zh-CN",
    "--force-renderer-accessibility",
    script,
    profile,
  ];
  assert.equal(fixtureProfile(argv, script), profile);
  for (const bad of [
    argv.slice(0, -1),
    [...argv, "extra"],
    ["electron", profile],
    ["electron", script, "--switch"],
    ["electron", script, path.resolve("other")],
  ])
    assert.throws(() => fixtureProfile(bad, script));
});

test("Orca proof distinguishes startup, accessibility events and new spoken output", () => {
  const startup =
    "SPEECH: Using speech server factory: speechdispatcherfactory\nORCA: Starting ATSPI registry.\n";
  const spoken =
    "04:26:11.123456 - SPEECH OUTPUT: '请先切换到直接执行模式。'\n";
  const proof = screenReaderProof(
    Buffer.from(startup + spoken),
    Buffer.byteLength(startup),
  );
  assert.ok(proof.backend && proof.registry && proof.refusal);
  assert.equal(proof.speech.rows, 1);
  for (const text of [
    "",
    "04:26:11.123456 - EVENT: " + spoken,
    "04:26:11.123456 - SPEECH OUTPUT: '已取消预览。'",
  ]) {
    const old = startup + spoken;
    assert.equal(
      screenReaderProof(Buffer.from(old + text), Buffer.byteLength(old))
        .refusal,
      false,
    );
  }
});

test("only a complete fresh UTF-8 Orca utterance counts, even across partial writes", () => {
  const phrase = "请先切换到直接执行模式",
    stamp = "04:26:11.123456 - ";
  const old = Buffer.from(
    `之前的字\r\n${stamp}SPEECH OUTPUT: '${phrase}。'\r\n`,
  );
  const args = Buffer.from(`${stamp}SPEECH OUTPUT: '`);
  const suffix = Buffer.from(`${phrase}。'{'x': 'private fixture'}\r\n`);
  const data = Buffer.concat([old, args, suffix]),
    at = old.length;
  assert.equal(screenReaderProof(data, at).refusal, true);
  assert.equal(screenReaderProof(data.subarray(0, -2), at).refusal, false);
  assert.equal(screenReaderProof(data, at + args.length + 1).refusal, false);
  const escaped = [...phrase]
    .map((c) => "\\u" + c.charCodeAt(0).toString(16))
    .join("");
  const diagnostics = screenReaderProof(
    Buffer.concat([
      old,
      Buffer.from(
        `${stamp}EVENT: ${phrase}\n${stamp}SPEECH OUTPUT: '${escaped}'\n`,
      ),
    ]),
    at,
  );
  assert.equal(diagnostics.refusal, false);
  assert.equal(diagnostics.speech.rows, 1);
  assert.equal(diagnostics.speech.escapedUtterance, true);
  assert.equal(diagnostics.speech.rawRefusalAnywhere, true);
  assert.doesNotMatch(
    JSON.stringify(diagnostics),
    /private fixture|请|SPEECH OUTPUT/,
  );
});

test("readiness needs a fresh focused event and actual mode-control speech, neither proves refusal", () => {
  const stamp = "04:26:11.123456 - ";
  const focus =
    stamp + "OBJECT EVENT: object:state-changed:focused (1, 0, 0)\n";
  const speech = stamp + "SPEECH OUTPUT: '控制模式'\n";
  const before = Buffer.from(focus + speech);
  const after = (text) =>
    screenReaderProof(
      Buffer.concat([before, Buffer.from(text)]),
      before.length,
    );
  const other = after(
    focus.replace("(1,", "(0,") + stamp + "EVENT: SPEECH OUTPUT: '控制模式'\n",
  );
  assert.equal(other.speech.focusEvent, false);
  assert.equal(other.speech.modeControl, false);
  assert.equal(after(focus).speech.modeControl, false);
  const ready = after(focus + speech);
  assert.equal(ready.speech.focusEvent, true);
  assert.equal(ready.speech.modeControl, true);
  assert.equal(ready.refusal, false);
  assert.doesNotMatch(
    JSON.stringify(ready),
    /控制模式|OBJECT EVENT|SPEECH OUTPUT/,
  );
});
