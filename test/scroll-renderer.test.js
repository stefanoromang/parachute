const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");

test("only the manual official hosted Intel scroll fixture selects software rendering before readiness", () => {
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
    runInNewContext(entry, {
      process: {
        platform,
        arch,
        env,
        argv: ["node", "fixture", "sample-profile"],
      },
      require(id) {
        if (id === "electron") return { app, BrowserWindow: assert.fail };
        assert.ok(
          ["node:assert/strict", "../app/controls/outcome"].includes(id),
        );
        return require(id);
      },
    });
    assert.deepEqual(calls, software ? ["software", "ready"] : ["ready"]);
  }
});
