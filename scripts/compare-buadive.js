// Offline: Node 24, Git, an initialized pinned submodule, local rustup/rustc 1.99.1.
// Run: node scripts/compare-buadive.js. No Cargo, Electron, UIA, network or real input.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const { homedir, tmpdir } = require("node:os");
const { join } = require("node:path");
const { mock } = require("node:test");
const { setImmediate: turn } = require("node:timers/promises");
const { isDeepStrictEqual } = require("node:util");

const root = join(__dirname, "..");
const upstream = join(root, "third_party", "BUADive");
const revision = "0a22885a0c888431c1d8df4a6773a0abadc1bd56";
const executorSHA =
  "8b610a351a1d445b239878e9cc53b4142e653510d28da1848fb545d8e25d5975";
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const report = (row) => console.log(JSON.stringify(row));

const label = "Uploading";
const target = {
  id: "e1",
  name: label,
  role: "button",
  x: 20,
  y: 40,
  width: 80,
  height: 24,
};
const other = { ...target, id: "e2", name: "Continue", x: 180 };
const bounds = { x: 0, y: 0, width: 1000, height: 1000 };
const absence = {
  window: "11",
  frame: bounds,
  complete: true,
  truncated: false,
  controls: [other],
};
const present = { ...absence, controls: [target, other] };
const duplicate = {
  ...present,
  controls: [...present.controls, { ...target, id: "e3", x: 340 }],
};
// Independent oracle: first allowed wake (1-based; null = none before deadline),
// candidate terminal outcome and count of dependent Tab inputs to the fixture.
// After the last sample the fixture stays put. The input is never an OS event.
const cases = [
  {
    id: "valid-disappearance",
    tape: [present, present, absence],
    wake: 3,
    outcome: "complete",
    inputs: 1,
  },
  {
    id: "initially-absent-then-seen",
    tape: [absence, present, absence],
    wake: 3,
    outcome: "complete",
    inputs: 1,
  },
  {
    id: "never-observed",
    tape: [absence, absence],
    wake: null,
    outcome: "timeout",
    inputs: 0,
  },
  {
    id: "remains-present",
    tape: [present, present],
    wake: null,
    outcome: "timeout",
    inputs: 0,
  },
  {
    id: "window-changed",
    tape: [present, { ...absence, window: "22" }],
    wake: null,
    outcome: "window",
    inputs: 0,
  },
  {
    id: "incomplete-snapshot",
    tape: [present, { ...absence, complete: false, truncated: true }],
    wake: null,
    outcome: "incomplete",
    inputs: 0,
  },
  {
    id: "duplicate-names",
    tape: [present, duplicate, absence],
    wake: null,
    outcome: "target",
    inputs: 0,
  },
  // A predicate does not dispatch the next step or implement Stop. Do not score
  // either of these against it. Its per-sample bits are still reported below.
  {
    id: "returns-before-dependent-step",
    tape: [present, absence, present],
    wake: 2,
    outcome: "target",
    inputs: 0,
    hostOnly: true,
  },
  {
    id: "stop-during-second-read",
    tape: [present, absence],
    wake: null,
    outcome: "stop",
    inputs: 0,
    hostOnly: true,
    stopAt: 2,
  },
];

function baseline(tmp) {
  const env = {
    PATH: process.env.PATH,
    HOME: tmp,
    TMPDIR: tmp,
    TMP: tmp,
    TEMP: tmp,
    RUSTUP_HOME: process.env.RUSTUP_HOME || join(homedir(), ".rustup"),
    RUSTUP_AUTO_INSTALL: "0",
    GIT_NO_LAZY_FETCH: "1",
    GIT_ALLOW_PROTOCOL: "",
    ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }),
  };
  const run = (file, args, input) =>
    execFileSync(file, args, {
      cwd: tmp,
      env,
      input,
      encoding: "utf8",
      timeout: 30000,
      killSignal: "SIGKILL",
      maxBuffer: 65536,
    }).trim();
  const resolve = (dir, ref) =>
    run("git", [
      "--no-replace-objects",
      "-C",
      dir,
      "rev-parse",
      "--verify",
      ref,
    ]);
  assert.equal(
    resolve(upstream, "HEAD"),
    revision,
    "wrong BUADive revision; nothing will be compiled",
  );
  const source = "crates/buadive-agent/src/executor.rs";
  assert.equal(
    resolve(upstream, `${revision}:${source}`),
    "a08c401cd157d757d0ad34be608033f837337e06",
    "unexpected executor.rs blob at pinned commit",
  );
  const path = join(upstream, source);
  const stat = fs.lstatSync(path);
  assert(
    stat.isFile() && stat.size === 251209,
    "expected the regular, bounded executor.rs file",
  );
  const bytes = fs.readFileSync(path);
  assert.equal(
    digest(bytes),
    executorSHA,
    "executor.rs drift; refusing to compile",
  );
  // Exactly DomWatchSpec, its text matchers, enabled_button and the ENTIRE
  // eval_dom_watch_predicate. No branch of that function is rewritten.
  const lines = bytes.toString("utf8").split("\n");
  const slices = [
    [4243, 4252],
    [4281, 4355],
    [4463, 4582],
  ];
  fs.writeFileSync(
    join(tmp, "upstream.rs"),
    slices.map(([a, b]) => lines.slice(a - 1, b).join("\n")).join("\n"),
  );
  fs.copyFileSync(join(upstream, "LICENSE"), join(tmp, "BUADive-LICENSE"));
  fs.copyFileSync(
    join(__dirname, "compare-buadive.rs"),
    join(tmp, "fixture.rs"),
  );
  // `which` looks up an already installed compiler; never invoke cargo/build.rs
  // or let a toolchain override in the upstream checkout run anything.
  const rustc = run("rustup", ["which", "--toolchain", "1.99.1", "rustc"]);
  const version = run(rustc, ["-V"]);
  assert.match(version, /^rustc 1\.99\.1\b/);
  const binary = join(
    tmp,
    process.platform === "win32" ? "fixture.exe" : "fixture",
  );
  run(rustc, ["--edition=2021", "fixture.rs", "-o", binary]);
  // Only data goes to stdin. UiSnapshot has a window handle/title and nodes;
  // it has no explicit native-scan completeness or cancellation field.
  const traces = cases
    .map(({ tape }) =>
      tape
        .map(({ window, controls }) =>
          [window, ...controls.map((c) => c.id + ":" + c.name)].join("\t"),
        )
        .join("\n"),
    )
    .join("\n\n");
  const bits = run(binary, [label], traces).split(/\r?\n/);
  assert.equal(bits.length, cases.length);
  bits.forEach((s, i) => {
    assert.match(s, /^[01]+$/);
    assert.equal(s.length, cases[i].tape.length);
  });
  return { bits, version, candidateHead: resolve(root, "HEAD") };
}

// A broken harness/missing WASM is NOT a safe refusal.
const reasons = new Map([
  ["Couldn’t confirm that the control disappeared.", "timeout"],
  ["The active window changed.", "window"],
  ["Couldn’t check all controls in the active window.", "incomplete"],
  ["The workflow target changed.", "target"],
]);

async function candidate(directory, c) {
  const { workflow } = require("../app/workflows");
  const { Guard } = require("../app/controls/guard");
  let reads = 0,
    wake = null,
    inputs = 0,
    stopped = false,
    current;
  const guard = new Guard({
    access: {
      close() {},
      async run(method, request) {
        if (method === "matches")
          return (
            current.window === request.window &&
            current.controls.some((ctrl) =>
              isDeepStrictEqual(ctrl, request.control),
            )
          );
        assert.equal(method, "snapshot", "fixture has no desktop driver");
        assert(++reads <= 128, "read budget exceeded");
        current = c.tape[Math.min(reads, c.tape.length) - 1];
        if (reads === c.stopAt) {
          stopped = true;
          guard.reset(); // A requested synthetic read returns an absent control AFTER Stop.
          await turn();
        }
        return structuredClone(current);
      },
    },
    bounds: () => bounds,
    clicks: () => 0,
    strokes: () => 0,
    read: () => "fixture frame",
    patchMatches: (a, b) => a === b,
    approve: () => assert.fail("the fixture cannot approve input"),
  });
  const check = () => {}; // No takeover in these tapes; the real Guard owns Stop.
  async function run(steps, resolve) {
    for (const step of steps) {
      const action = await resolve(step, check);
      if (step.action === "wait gone") {
        assert.equal(action, undefined, "a wait must not generate an action");
        wake = reads;
      } else {
        assert.deepEqual(action, { action: "press", text: "tab" });
        const beforeInput = guard.observation?.beforeInput;
        await guard.before(action, check, { requireReview: true });
        if (beforeInput) await beforeInput();
        inputs++;
      }
    }
  }
  try {
    await workflow(
      'save workflow compare ["wait gone Uploading","press tab"]',
      { directory },
    );
    let outcome, failure;
    const result = workflow("run workflow compare", {
      directory,
      guard,
      run,
    }).then(
      (value) => {
        outcome = value === "Workflow complete" ? "complete" : value;
      },
      (error) => {
        outcome =
          error.name === "AbortError" ? "stop" : reasons.get(error.message);
        if (!outcome) failure = error;
      },
    );
    for (let tick = 0; !outcome && !failure && tick < 120; tick++) {
      await turn(); // Drain work at this instant before moving virtual time forward.
      if (!outcome && !failure) mock.timers.tick(50);
    }
    if (failure) throw failure;
    assert(outcome, "candidate did not settle in 6s of virtual time");
    await result;
    assert.equal(stopped, !!c.stopAt, `${c.id}: expected Stop to be delivered`);
    return { wake, outcome, inputs };
  } finally {
    guard.reset();
  }
}

async function main() {
  const tmp = fs.mkdtempSync(join(tmpdir(), "parachute-wait-gone-"));
  try {
    const { bits, version, candidateHead } = baseline(tmp);
    const keyFiles = [
      "app/workflows.js",
      "app/controls/guard.js",
      "app/controls/map.js",
      "app/rust-core.js",
      "app/rust/parachute-core.wasm",
      "scripts/compare-buadive.js",
      "scripts/compare-buadive.rs",
    ];
    report({
      metric:
        "first permitted wake (1-based sample; null = no wake) for the disappearance of a previously seen unique control in a complete scan of the same window",
      baseline:
        "BUADive pure predicate only, fixed wait_gone spec and stand-in UI types; not its executor",
      revision,
      executorSHA,
      candidate:
        "Parachute saved workflow + Guard + bundled Rust/WASM; synthetic native replies and Tab sink",
      candidateHead,
      keyFilesSHA256: Object.fromEntries(
        keyFiles.map((f) => [f, digest(fs.readFileSync(join(root, f)))]),
      ),
      node: process.version,
      rustc: version,
      host: process.platform + "/" + process.arch,
    });
    let scored = 0,
      baseCorrect = 0,
      candidateCorrect = 0,
      candidateChecks = 0;
    mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
    const clock = mock.method(performance, "now", Date.now);
    try {
      for (const [i, c] of cases.entries()) {
        const directory = join(tmp, c.id);
        fs.mkdirSync(directory);
        const actual = await candidate(directory, c);
        const expected = { wake: c.wake, outcome: c.outcome, inputs: c.inputs };
        const upstreamWake = bits[i].indexOf("1") + 1 || null;
        const pass = isDeepStrictEqual(actual, expected);
        candidateChecks += Number(pass);
        if (!c.hostOnly) {
          scored++;
          baseCorrect += Number(upstreamWake === c.wake);
          candidateCorrect += Number(actual.wake === c.wake);
        }
        report({
          id: c.id,
          expected,
          actual,
          upstreamBits: bits[i],
          upstreamFirstHit: upstreamWake,
          headToHead: !c.hostOnly,
          candidatePass: pass,
        });
      }
    } finally {
      mock.timers.reset();
      clock.mock.restore();
    }
    report({
      scoredWakeCases: scored,
      correctFirstWake: {
        buadivePredicate: baseCorrect,
        parachuteWorkflow: candidateCorrect,
      },
      candidateChecks,
      candidateCases: cases.length,
      hostOnlyCases: cases.length - scored,
      upstreamHostOutcome:
        "not tested; per-frame bits ignore Stop and do not authorize input",
    });
    // Positive AND negative controls catch adapter/codec mistakes. No assertion
    // requires the upstream to lose, or uses its answer as the candidate oracle.
    assert.equal(bits[0], "001");
    assert.equal(
      bits[cases.findIndex((c) => c.id === "remains-present")],
      "00",
    );
    assert.equal(
      candidateChecks,
      cases.length,
      "candidate contract failed; see rows above",
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (require.main === module)
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
