const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");

// Run the watchdog setup, stopping at the first Electron import. No native
// program or desktop APIs run; advancing a timer never advances a real clock.
function fixture(platform, env) {
  const timers = new Map(),
    messages = [],
    exits = [];
  const boundary = Error("desktop boundary");
  const context = vm.createContext({
    process: { platform, env, on() {}, exit: (code) => exits.push(code) },
    console: { error: (message) => messages.push(message) },
    require(id) {
      assert.equal(id, "electron");
      throw boundary;
    },
    setTimeout(fn, ms) {
      const timer = {
        unref() {
          return this;
        },
      };
      timers.set(timer, { fn, ms });
      return timer;
    },
    clearTimeout: (timer) => timers.delete(timer),
  });
  assert.throws(
    () =>
      vm.runInContext(
        fs.readFileSync(require.resolve("../scripts/smoke"), "utf8"),
        context,
      ),
    (e) => e === boundary,
  );
  return { timers, messages, exits, context };
}

const hosted = {
  GITHUB_ACTIONS: "true",
  RUNNER_ENVIRONMENT: "github-hosted",
  GITHUB_REPOSITORY: "stefanoromang/parachute",
};
test("the aggregate budget reserves time only for probes that run", () => {
  for (const [platform, env, ms] of [
    ["darwin", hosted, 96_500],
    ["linux", hosted, 75_000],
    ["win32", hosted, 75_000],
    ["darwin", {}, 60_000],
    ["darwin", { ...hosted, GITHUB_REPOSITORY: "fixture/fork" }, 60_000],
    ["darwin", { ...hosted, RUNNER_ENVIRONMENT: "self-hosted" }, 60_000],
  ]) {
    const f = fixture(platform, env);
    const [timer] = f.timers.values();
    assert.equal(timer.ms, ms);
    timer.fn();
    assert.deepEqual(f.exits, [1]);
    assert.match(f.messages[0], /startup/);
  }
});

test("a missing native event fails before the aggregate ceiling; a delivered one clears its timer", async () => {
  const f = fixture("darwin", hosted);
  const pending = vm.runInContext(
    'eventWithin(new Promise(() => {}), "manual renderer reload")',
    f.context,
  );
  const timers = [...f.timers.values()];
  assert.equal(timers.length, 2);
  assert.equal(timers[1].ms, 15_000);
  const rejected = assert.rejects(pending, /manual renderer reload/);
  timers[1].fn();
  await rejected;
  assert.equal(f.timers.size, 1);
  assert.equal(
    await vm.runInContext(
      'eventWithin(Promise.resolve(640), "PCM block")',
      f.context,
    ),
    640,
  );
  assert.equal(f.timers.size, 1);
  await assert.rejects(
    vm.runInContext(
      'eventWithin(Promise.reject(Error("synthetic worklet failure")), "PCM block")',
      f.context,
    ),
    /synthetic worklet failure/,
  );
  assert.equal(f.timers.size, 1);
});
