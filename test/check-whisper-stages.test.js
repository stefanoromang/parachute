const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");

// Run the CI entry point without a network connection, executable, model or
// audio fixture. Stop the synthetic run at each real verification boundary.
async function check(fail, fixture = {}) {
  const logs = [],
    errors = [],
    exit = Promise.withResolvers();
  const privateFailure = Error("PRIVATE_TEST_VALUE");
  let closed = false,
    diagnosticCalls = 0;
  class Server {
    constructor(_dir, options = {}) {
      this.options = options;
      this.timeout = options.timeout ?? 60000;
      this.request = options.request ?? fixture.fetch;
      this.spawn = options.spawn ?? fixture.spawn;
    }
    available() {
      return fail !== "package-files";
    }
    async start() {
      if (fixture.start) return fixture.start(this);
      if (fail === "health") throw privateFailure;
      await this.warm();
      return "http://127.0.0.1/PRIVATE_TEST_VALUE";
    }
    async warm() {
      if (fail === "warm") throw privateFailure;
    }
    args() {
      return ["fixture"];
    }
    async open(program) {
      return fixture.open(this, program);
    }
    close() {
      closed = true;
      this.proc?.kill();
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
    "node:child_process": {
      fork: assert.fail,
      spawn: (...args) => {
        diagnosticCalls++;
        return (fixture.spawn ?? assert.fail)(...args);
      },
    },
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
      argv: ["node", "test", "PRIVATE_TEST_VALUE", ...(fixture.args || [])],
      env: { GITHUB_ACTIONS: "true", ...fixture.env },
      exit: exit.resolve,
    },
    async (input, options) =>
      options && fixture.fetch
        ? fixture.fetch(input, options)
        : input instanceof URL
          ? { status: fail === "route-isolation" ? 200 : 404 }
          : { ok: true, arrayBuffer: async () => new ArrayBuffer(1) },
    {
      log: (...args) => {
        logs.push(args.join(" "));
        if (args[0] === "whisper.cpu-probe=true") exit.resolve(0);
      },
      error: (...args) => errors.push(args.join(" ")),
    },
  );
  assert.equal(await exit.promise, fixture.exitCode ?? 1);
  return { logs, errors, closed, diagnosticCalls };
}

test("the Intel CI check identifies the last verified speech boundary without disclosing inputs or native errors", async () => {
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

test("the dedicated CPU probe requires a manual Intel host and a correct transcript", async () => {
  const args = ["--intel-cpu-probe"];
  const env = { ...hosted, GITHUB_EVENT_NAME: "workflow_dispatch" };
  const blocked = await check("health", { args, env: hosted });
  assert.deepEqual(blocked.logs, []);
  assert.equal(blocked.diagnosticCalls, 0);
  for (const correct of [false, true]) {
    let starts = 0;
    const { logs, errors, closed } = await check(
      correct ? "none" : "first-transcript",
      {
        args,
        env,
        exitCode: correct ? 0 : 1,
        async open(server, program) {
          assert.equal(server.cpu, true);
          assert.equal(program, "whisper-server");
          starts++;
          await server.warm();
          return "http://127.0.0.1/PRIVATE_TEST_VALUE";
        },
      },
    );
    assert.equal(starts, 1);
    assert.equal(closed, true);
    assert.equal(logs.includes("whisper.cpu-probe=true"), correct);
    assert.deepEqual(errors, correct ? [] : ["whisper.cpu-probe=false"]);
    assert.ok(
      !logs.some(
        (line) =>
          line === "whisper.first-transcript=true" || line.includes("PRIVATE"),
      ),
    );
  }
});
// All child output, health responses, deadlines and process exits are simulated.
// Exercise the two invocations of the same binary, never a real model or socket.
async function diagnostic(cpuPass, env = hosted, hang = false, stallCpu) {
  const launches = [],
    stopped = [];
  let attempt = 0,
    detached = false;
  const marker = "SYNTHETIC_PRIVATE_DATA";
  const timeout = () => new DOMException(marker, "TimeoutError");
  const result = await check("health", {
    env,
    spawn(file, args, options) {
      const cpu = args.includes("--no-gpu");
      assert.deepEqual(args, cpu ? ["fixture", "--no-gpu"] : ["fixture"]);
      launches.push({ same: file === "whisper-server", cpu });
      assert.deepEqual(options.stdio, ["pipe", "pipe", "pipe"]);
      const child = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        unref() {
          detached = true;
        },
        kill() {
          if (this.ended) return;
          this.ended = true;
          stopped.push(cpu);
          this.stdout.end();
          this.stderr.end();
          if (!(hang && attempt === 2))
            queueMicrotask(() => this.emit("close", null, "SIGKILL"));
        },
      });
      queueMicrotask(() => {
        child.stderr.write(
          "whisper_init_from_file_with_params_no_state: loading model from '" +
            marker +
            "'\nwhisper_model_load: loading model\n",
        );
        if (cpu) {
          child.stdout.write("whisper server listen");
          child.stdout.write("ing at http://127.0.0.1:12345\n");
          child.stderr.write(
            "whisper_model_load:          CPU total size = 40.00 MB\n",
          );
        } else if (attempt === 1)
          child.stderr.write(
            "whisper_init_with_params_no_state: devices    = 2\nwhisper_backend_init_gpu: device 0: CPU (type: 0)\nwhisper_backend_init_gpu: found GPU device 1: MTL0 (type: 2, cnt: 0)\n",
          );
        else
          child.stderr.write(
            marker.repeat(5000) +
              "whisper_init_with_params_no_state: devices    = 4\n",
          );
      });
      return child;
    },
    async start(server) {
      // Default launch retries a failed process; CPU uses one open only.
      try {
        await server.open(server.options.list[0]);
      } catch {}
      return server.open(server.options.list[0]);
    },
    async open(server, program) {
      attempt++;
      const child = server.spawn(program, server.args(), {
        stdio: ["pipe", "ignore", "ignore"],
      });
      server.proc = child;
      const cpu = launches.at(-1).cpu;
      assert.equal(server.timeout, 60000);
      if (cpu) assert.deepEqual(stopped, [false, false]);
      const options = {
        redirect: "error",
        signal: new AbortController().signal,
      };
      try {
        if (cpu && stallCpu) return await stallCpu();
        for (let i = 0; i < (cpu ? 1 : 5); i++) {
          try {
            const r = await server.request(marker + "/health", options);
            if (r.ok) await r.json();
          } catch {}
        }
        if (cpu && cpuPass) {
          await server.warm(marker, options);
          return marker;
        }
        if (!cpu && attempt === 1) throw Error(marker); // Production retries only non-timeout failures.
        throw timeout();
      } catch (e) {
        child.kill();
        throw e;
      }
    },
    fetch: (() => {
      let i = 0;
      return async () => {
        if (launches.at(-1).cpu)
          return cpuPass
            ? Response.json({ status: "ok" })
            : new Response("", { status: 503 });
        switch (++i % 5) {
          case 1:
            throw Object.assign(Error(marker), {
              cause: { code: "ECONNREFUSED" },
            });
          case 2:
            return new Response(marker, { status: 404 });
          case 3:
            return new Response(marker, { status: 503 });
          case 4:
            return new Response(marker);
          default:
            return Response.json({ status: "loading", private: marker });
        }
      };
    })(),
  });
  return { ...result, launches, stopped, detached };
}

for (const pass of [true, false])
  test(`hosted Intel isolates each native start and keeps the default failure when CPU comparison ${pass ? "passes" : "fails"}`, async () => {
    const { logs, errors, launches, stopped } = await diagnostic(pass);
    assert.deepEqual(launches, [
      { same: true, cpu: false },
      { same: true, cpu: false },
      { same: true, cpu: true },
    ]);
    assert.deepEqual(stopped, [false, false, true]);
    assert.deepEqual(errors, ["whisper.health=false"]);
    const detail = logs.filter(
      (s) => s.startsWith("whisper.default.") || s.startsWith("whisper.cpu."),
    );
    for (const s of detail)
      assert.match(
        s,
        /^whisper\.(?:default|cpu)\.attempt[1-3]\.(?:refused|http404|otherStatus|http200|invalidBody|valid200|transportError|requestAborted|modelFile|modelLoading|devicesFound|cpuBuffer|cpuDevice|metalDevice|noGpu|listening|closed)=(?:true|false)$/,
      );
    for (const key of [
      "refused",
      "http404",
      "otherStatus",
      "http200",
      "invalidBody",
      "modelFile",
      "modelLoading",
      "closed",
    ])
      assert.ok(detail.includes(`whisper.default.attempt2.${key}=true`), key);
    assert.ok(detail.includes("whisper.default.attempt1.devicesFound=true"));
    assert.ok(detail.includes("whisper.default.attempt2.devicesFound=false"));
    assert.ok(detail.includes("whisper.default.attempt1.cpuDevice=true"));
    assert.ok(detail.includes("whisper.default.attempt1.metalDevice=true"));
    assert.ok(detail.includes("whisper.default.attempt2.metalDevice=false"));
    for (const key of ["cpuBuffer", "listening", "closed"])
      assert.ok(detail.includes(`whisper.cpu.attempt1.${key}=true`));
    assert.ok(detail.includes(`whisper.cpu.attempt1.valid200=${pass}`));
    assert.ok(logs.includes(`whisper.cpu-startup=${pass}`));
    assert.ok(
      !logs.some(
        (s) =>
          s.includes("PRIVATE") ||
          s === "whisper.warm=true" ||
          s === "whisper.health=true",
      ),
    );
  });

test("a default child without a confirmed close prevents CPU comparison", async () => {
  const { logs, errors, detached, launches } = await diagnostic(
    true,
    hosted,
    true,
  );
  assert.equal(detached, true);
  assert.equal(launches.length, 2);
  assert.ok(logs.includes("whisper.default.attempt2.closed=false"));
  assert.ok(!logs.some((line) => line.startsWith("whisper.cpu")));
  assert.deepEqual(errors, ["whisper.health=false"]);
});

test("a self-hosted Intel machine or a different repository cannot trigger the CPU child", async () => {
  for (const env of [
    { ...hosted, RUNNER_ENVIRONMENT: "self-hosted" },
    { ...hosted, GITHUB_REPOSITORY: "another/repo" },
    { ...hosted, RUNNER_ARCH: "ARM64" },
  ]) {
    const { logs, errors, diagnosticCalls } = await check("health", {
      env,
      start(server) {
        return server.open("whisper-server");
      },
      async open(server) {
        server.spawn("whisper-server", server.args(), {
          stdio: ["pipe", "ignore", "ignore"],
        });
        throw new DOMException("fixture", "TimeoutError");
      },
      spawn() {
        return {};
      },
    });
    assert.equal(diagnosticCalls, 0);
    assert.deepEqual(logs, [
      "whisper.recording=true",
      "whisper.package-files=true",
    ]);
    assert.deepEqual(errors, ["whisper.health=false"]);
  }
});

test("a wedged CPU comparison is killed at its own deadline without masking the default failure", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const started = Promise.withResolvers();
  const result = diagnostic(true, hosted, false, () => {
    started.resolve();
    return new Promise(() => {});
  });
  await started.promise;
  t.mock.timers.tick(60000);
  const ended = await Promise.race([
    result,
    new Promise((resolve) => setImmediate(() => resolve(null))),
  ]);
  assert.ok(ended, "CPU comparison must not wait indefinitely");
  assert.deepEqual(ended.stopped, [false, false, true]);
  assert.deepEqual(ended.errors, ["whisper.health=false"]);
  assert.ok(ended.logs.includes("whisper.cpu-startup=false"));
});
