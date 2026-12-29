const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");

test("only the official manual Intel fixture shows its generated page and uses software rendering before readiness", async () => {
  const fixture = require("../package.json")
    .scripts["bench:scroll"].split(" ")
    .at(-1);
  const entry = readFileSync(require.resolve("../scripts/" + fixture), "utf8");
  const hosted = {
    GITHUB_ACTIONS: "true",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REPOSITORY: "stefanoromang/parachute",
    RUNNER_ENVIRONMENT: "github-hosted",
    RUNNER_ARCH: "X64",
  };
  for (const [platform, arch, env, software] of [
    ["darwin", "x64", hosted, true],
    ["darwin", "x64", {}, false],
    ["darwin", "arm64", hosted, false],
    ["darwin", "x64", { ...hosted, RUNNER_ARCH: "ARM64" }, false],
    ["linux", "x64", hosted, false],
    ["win32", "x64", hosted, false],
    ["darwin", "x64", { ...hosted, GITHUB_EVENT_NAME: "push" }, false],
    ["darwin", "x64", { ...hosted, GITHUB_REPOSITORY: "fixture/fork" }, false],
    ["darwin", "x64", { ...hosted, RUNNER_ENVIRONMENT: "self-hosted" }, false],
    ["darwin", "x64", { ...hosted, GITHUB_ACTIONS: "false" }, false],
  ]) {
    const calls = [];
    const app = {
      setPath() {},
      commandLine: { appendSwitch() {} },
      disableHardwareAcceleration: () => calls.push("software"),
      whenReady() {
        calls.push("ready");
        return new Promise(() => {});
      },
    };
    let windowOptions;
    const finished = {};
    class BrowserWindow {
      constructor(options) {
        windowOptions = options;
        throw finished;
      }
    }
    const main = runInNewContext(entry + "\nmain", {
      process: {
        platform,
        arch,
        env,
        argv: ["node", "fixture", "sample-profile"],
      },
      require(id) {
        if (id === "electron") return { app, BrowserWindow };
        assert.ok(
          ["node:assert/strict", "../app/controls/outcome"].includes(id),
        );
        return require(id);
      },
    });
    assert.deepEqual(calls, software ? ["software", "ready"] : ["ready"]);
    await assert.rejects(main, (error) => error === finished);
    assert.equal(windowOptions.show, software);
    assert.equal(windowOptions.webPreferences.offscreen, !software);
  }
});

test("Intel scroll samples reject missing, wrong-size and blank frames, including a scrollbar alone", () => {
  const { checkPixels } = require("../scripts/scroll-frame");
  const width = 1440,
    height = 810;
  const bytes = Buffer.alloc(width * height * 4, 255);
  const frame = { width, height, bytes };
  for (const wrong of [
    null,
    { ...frame, width: 1439 },
    { ...frame, height: 809 },
    { ...frame, bytes: bytes.subarray(4) },
  ])
    assert.throws(() => checkPixels(wrong), /size|bitmap/);
  assert.throws(() => checkPixels(frame), /blank/i);
  for (let y = 0; y < height; y++)
    bytes.fill(0, (y * width + width - 8) * 4, (y + 1) * width * 4);
  assert.throws(() => checkPixels(frame), /blank/i);
  bytes.fill(
    Buffer.from([60, 60, 60, 255]),
    (100 * width + 200) * 4,
    (160 * width + 200) * 4,
  );
  assert.doesNotThrow(() => checkPixels(frame));
});

test("an unanswered scroll read names the case and stage and is never retried", async (t) => {
  const { bounded } = require("../scripts/scroll-frame");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  const pending = bounded("a dark list / up / screenshot", () => {
    calls++;
    return new Promise(() => {});
  });
  const failed = assert.rejects(
    pending,
    /a dark list \/ up \/ screenshot.*timed out/i,
  );
  t.mock.timers.tick(10000);
  await failed;
  assert.equal(calls, 1);
});

test("a closing list needs its own visible preimage and the same opaque backdrop at every final pixel", () => {
  const { checkPixels, backdrop } = require("../scripts/scroll-frame");
  const frame = {
    width: 1440,
    height: 810,
    bytes: Buffer.alloc(1440 * 810 * 4),
  };
  const { bytes } = frame;
  // The hosted Intel codec rendered the fixture's CSS #246 as these BGRA bytes.
  const color = Buffer.from([101, 70, 39, 255]);
  const box = { x: 430 / 1152, y: 200 / 648, w: 382 / 1152, h: 212 / 648 };
  const p = (x, y) => (y * frame.width + x) * 4;
  bytes.fill(color);
  assert.throws(() => backdrop(frame, box), /list/i);
  for (let y = 260; y < 500; y++) bytes.fill(255, p(560, y), p(990, y));
  const reference = backdrop(frame, box);
  const corner = p(1407, 777);
  bytes[corner] = 0;
  assert.throws(() => backdrop(frame, box), /Inconsistent.*1407,777/);
  bytes[corner] = color[0];
  assert.throws(
    () => checkPixels(frame, reference),
    /bad=103200.*bounds=560,260-989,499/,
  );
  for (const color of [
    [255, 255, 255, 255],
    [0, 0, 0, 255],
    [102, 68, 34, 0],
    [34, 68, 102, 255],
    [3, 2, 1, 255],
  ]) {
    bytes.fill(Buffer.from(color));
    assert.throws(
      () => checkPixels(frame, reference),
      /bad=1166400.*bounds=0,0-1439,809/,
    );
    assert.throws(() => backdrop(frame, box), /reference/);
  }
  bytes.fill(color);
  assert.throws(() => checkPixels(frame), /blank/i);
  assert.doesNotThrow(() => checkPixels(frame, reference));
  bytes[bytes.length - 4] += 3;
  assert.doesNotThrow(() => checkPixels(frame, reference));
  bytes[bytes.length - 4]++;
  assert.throws(
    () => checkPixels(frame, reference),
    /bad=1\/1166400.*bounds=1439,809-1439,809.*105,70,39,255.*101,70,39,255/,
  );
});
