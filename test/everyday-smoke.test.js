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
  assert.deepEqual(screenReaderProof(startup + spoken, startup.length), {
    backend: true,
    registry: true,
    refusal: true,
  });
  for (const text of [
    "",
    "04:26:11.123456 - EVENT: " + spoken,
    "04:26:11.123456 - SPEECH OUTPUT: '已取消预览。'",
  ]) {
    const old = startup + spoken;
    assert.equal(screenReaderProof(old + text, old.length).refusal, false);
  }
});
