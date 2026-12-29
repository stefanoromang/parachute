const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");

// Run the CI entry point without a network connection, executable, model or
// audio fixture. Stop the synthetic run at each real verification boundary.
async function check(fail, { env, flags = [] } = {}) {
  const logs = [],
    errors = [],
    exit = Promise.withResolvers();
  const privateFailure = Error("PRIVATE_TEST_VALUE");
  let closed = false,
    launchArgs;
  class Server {
    available() {
      return fail !== "package-files";
    }
    async start() {
      launchArgs = this.args(12345, "/PRIVATE_TEST_VALUE");
      if (fail === "health") throw privateFailure;
      await this.warm();
      return "http://127.0.0.1/PRIVATE_TEST_VALUE";
    }
    async warm() {
      if (fail === "warm") throw privateFailure;
    }
    args(port, path) {
      return Object.freeze(["--port", String(port), path, ...flags]);
    }
    close() {
      closed = true;
    }
    get child() {
      return {
        kill: () => {
          throw privateFailure;
        },
      };
    }
  }
  const filename = require.resolve("../scripts/check-whisper");
  const load = createRequire(filename);
  const mocks = {
    "../app/whisper": {
      WhisperServer: Server,
      programs: () => ["whisper-server"],
    },
    "../app/local-services": {
      usePackagedWhisper() {},
      transcribe: async () =>
        fail === "first-transcript"
          ? "PRIVATE_TEST_VALUE"
          : "Ask not what your country can do for you",
    },
    "../app/speech": { wave: () => "synthetic" },
    "../app/languages": {},
    "./spoken-workflow": assert.fail,
    "node:fs": { readFileSync: () => Buffer.alloc(0) },
    "node:crypto": {
      createHash: () => ({
        update: () => ({
          digest: () =>
            fail === "recording"
              ? "wrong"
              : "59dfb9a4acb36fe2a2affc14bacbee2920ff435cb13cc314a08c13f66ba7860e",
        }),
      }),
    },
    "node:timers/promises": { setTimeout: async () => {} },
    "node:child_process": { fork: assert.fail },
  };
  compileFunction(
    readFileSync(filename, "utf8"),
    ["require", "__dirname", "process", "fetch", "console"],
    { filename },
  )(
    (id) => mocks[id] ?? load(id),
    __dirname,
    {
      platform: "darwin",
      arch: "x64",
      argv: ["node", "test", "PRIVATE_TEST_VALUE"],
      env: { GITHUB_ACTIONS: "true", ...env },
      exit: exit.resolve,
    },
    async (input) =>
      input instanceof URL
        ? { status: fail === "route-isolation" ? 200 : 404 }
        : { ok: true, arrayBuffer: async () => new ArrayBuffer(1) },
    {
      log: (...args) => logs.push(args.join(" ")),
      error: (...args) => errors.push(args.join(" ")),
    },
  );
  assert.equal(await exit.promise, 1);
  return { logs, errors, closed, launchArgs };
}

test("the ordinary CI check identifies the last verified speech boundary without disclosing inputs or native errors", async () => {
  const stages = [
    "recording",
    "package-files",
    "health",
    "warm",
    "route-isolation",
    "first-transcript",
    "remaining-checks",
  ];
  for (const [i, failed] of stages.entries()) {
    const { logs, errors, closed } = await check(failed);
    assert.deepEqual(
      logs,
      stages.slice(0, i).map((stage) => `whisper.${stage}=true`),
    );
    assert.deepEqual(errors, [`whisper.${failed}=false`]);
    assert.equal(closed, i > 0);
  }
});

const hosted = {
  RUNNER_OS: "macOS",
  RUNNER_ARCH: "X64",
  RUNNER_ENVIRONMENT: "github-hosted",
  GITHUB_REPOSITORY: "stefanoromang/parachute",
};

test("the ordinary hosted Intel test reports exactly one production CPU flag without changing or disclosing arguments", async () => {
  for (const flags of [[], ["--no-gpu"], ["--no-gpu", "--no-gpu"]]) {
    const { logs, errors, closed, launchArgs } = await check("health", {
      env: hosted,
      flags,
    });
    const valid = flags.length === 1;
    assert.deepEqual(logs, [
      "whisper.recording=true",
      "whisper.package-files=true",
      ...(valid ? ["whisper.cpu-policy=true"] : []),
    ]);
    assert.deepEqual(errors, [
      valid ? "whisper.health=false" : "whisper.cpu-policy=false",
    ]);
    assert.deepEqual(
      launchArgs,
      valid
        ? ["--port", "12345", "/PRIVATE_TEST_VALUE", "--no-gpu"]
        : undefined,
    );
    assert.equal(closed, true);
  }
});
