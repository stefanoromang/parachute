const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { channel } = require("node:diagnostics_channel");

// Run the CI entry point without a network connection, executable, model or
// audio fixture. Stop the synthetic run at each real verification boundary.
async function check(fail, { env, flags = [], launch, spawn, request } = {}) {
  const logs = [],
    errors = [],
    exit = Promise.withResolvers();
  const privateFailure = Error("PRIVATE_TEST_VALUE");
  let closed = false,
    launchArgs;
  class Server {
    constructor() {
      Object.assign(this, { spawn, request });
    }
    available() {
      return fail !== "package-files";
    }
    async start() {
      launchArgs = this.args(12345, "/PRIVATE_TEST_VALUE");
      if (launch) return this.open("PRIVATE_TEST_VALUE");
      if (fail === "health") throw privateFailure;
      await this.warm();
      return "http://127.0.0.1/PRIVATE_TEST_VALUE";
    }
    open(program) {
      return launch(this, program);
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

test("Intel cold markers observe only the first production launch, with no extra health reads or disclosed native text", async () => {
  for (const ending of ["accepted", "deadline"]) {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    const connected = channel("undici:client:connected");
    const health = "http://127.0.0.1:12345/PRIVATE_TEST_VALUE/health";
    const options = { redirect: "error", signal: new AbortController().signal };
    let requests = 0,
      bodies = 0;
    const request = async (url, opts) => {
      assert.equal(url, health);
      assert.equal(opts, options);
      if (++requests === 1)
        throw Object.assign(Error("PRIVATE_TEST_VALUE"), {
          cause: { code: "ECONNREFUSED" },
        });
      if (requests === 2) return { status: 503, ok: false };
      connected.publish({
        socket: { remoteAddress: "127.0.0.1", remotePort: 12345 },
      });
      return {
        status: 200,
        ok: true,
        async json() {
          bodies++;
          return { status: requests === 3 ? "PRIVATE_TEST_VALUE" : "ok" };
        },
      };
    };
    const spawn = (program, args, opts) => {
      assert.equal(program, "PRIVATE_TEST_VALUE");
      assert.deepEqual(args, [
        "--port",
        "12345",
        "/PRIVATE_TEST_VALUE",
        "--no-gpu",
      ]);
      assert.deepEqual(opts, {
        cwd: "PRIVATE_TEST_VALUE",
        stdio: ["pipe", "pipe", "pipe"],
      });
      return child;
    };
    const launch = async (server, program) => {
      assert.equal(
        server.spawn(program, server.args(12345, "/PRIVATE_TEST_VALUE"), {
          cwd: "PRIVATE_TEST_VALUE",
          stdio: ["pipe", "ignore", "ignore"],
        }),
        child,
      );
      child.emit("spawn");
      child.stderr.write("PRIVATE_TEST_VALUE\n" + "x".repeat(600));
      child.stderr.write(
        "ggml_metal_library_init: using embedded metal library\n",
      );
      child.stderr.write("ggml_metal_library_init: using em");
      child.stderr.write(
        "bedded metal library\nggml_metal_library_init: using embedded metal library\n",
      );
      child.stderr.write(
        "ggml_metal_library_compile_all: loaded 12 libraries from embedded data in 44.000 sec (max single = 10.000 sec)\n",
      );
      child.stderr.write(
        "whisper_init_from_file_with_params_no_state: loading model from 'ggml-model.bin'\nwhisper_model_load: loading model\nwhisper_model_load: model size    =    60.00 MB\n",
      );
      child.stdout.write(
        "whisper server listening at http://127.0.0.1:12345\n",
      );
      await assert.rejects(
        server.request(health, options),
        /PRIVATE_TEST_VALUE/,
      );
      assert.equal((await server.request(health, options)).status, 503);
      assert.equal(
        (await (await server.request(health, options)).json()).status,
        "PRIVATE_TEST_VALUE",
      );
      if (ending === "deadline")
        throw new DOMException("PRIVATE_TEST_VALUE", "TimeoutError");
      assert.equal(
        (await (await server.request(health, options)).json()).status,
        "ok",
      );
      await server.warm();
      assert.equal(server.request, request);
      assert.equal(server.spawn, spawn);
      child.stderr.write("error: server listen failed\nPRIVATE_TEST_VALUE\n");
      return health.slice(0, -7);
    };
    const { logs, errors } = await check(
      ending === "accepted" ? "first-transcript" : "health",
      {
        env: hosted,
        flags: ["--no-gpu"],
        spawn,
        request,
        launch,
      },
    );
    const marks = logs
      .filter((s) => s.startsWith("whisper.cold."))
      .map((s) => {
        const match = /^whisper\.cold\.([a-z0-9-]+)\.ms=\d+$/.exec(s);
        assert.ok(match, s);
        return match[1];
      });
    assert.deepEqual(marks, [
      "open",
      "spawn-call",
      "spawn-return",
      "spawn-event",
      "native-output",
      "metal-library-start",
      "metal-libraries-loaded",
      "model-open",
      "weights-start",
      "weights-read",
      "bind-reported",
      "health-poll",
      "refused",
      "http-503",
      "tcp-connected",
      "http-200",
      "json-not-ok",
      ...(ending === "accepted" ? ["json-ok"] : []),
      "last-health-poll",
      ending,
    ]);
    assert.equal(bodies, ending === "accepted" ? 2 : 1);
    assert.equal(requests, ending === "accepted" ? 4 : 3);
    assert.deepEqual(errors, [
      ending === "accepted"
        ? "whisper.first-transcript=false"
        : "whisper.health=false",
    ]);
    assert.doesNotMatch(
      logs.join("\n"),
      /PRIVATE_TEST_VALUE|12345|ggml-model|127\.0\.0\.1/,
    );
  }
});
