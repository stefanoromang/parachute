const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { isWorkflow, workflow } = require("../app/workflows");
const { learningCommand, WorkflowLesson } = require("../app/workflow-learning");
const { local, maxSteps } = require("../app/commands");
const { enforceMode } = require("../app/control-mode");
const ChatCompletions = require("../app/chat-completions");
const LocalVision = require("../app/local-vision");
const { Guard } = require("../app/controls/guard");
const { question } = require("../app/controls/question");
const { desktop } = require("../scripts/desktop-bench");
const fixture = require("../scripts/desktop-bench-fixture");

function setup(t, check = async () => {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "workflows-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const controller = new AbortController();
  const actions = [];
  let frame = 0;
  const guard = {
    signal: controller.signal,
    read: async () => String(++frame),
    map: async () => [],
    access: { run: async (method) => method === "matches" },
    async observe(frame) {
      this.observation = { frame, map: this.map() };
    },
  };
  const options = {
    directory,
    guard,
    async run(steps, resolveStep) {
      for (const step of steps) {
        const action = await resolveStep(step, check);
        if (action) actions.push(action);
        if (options.guard.unverified) break;
      }
    },
  };
  return {
    file: path.join(directory, "workflows.json"),
    actions,
    controller,
    guard,
    options,
    run: (text, voice = false) => workflow(text, { ...options, voice }),
  };
}

test("definitions survive a reload without persisting replay inputs", async (t) => {
  const { run, actions, file } = setup(t);
  assert.equal(await run("list workflows"), "No saved workflows");
  await run('save workflow find-text ["find on page","type {{query}}"]');
  const before = fs.readFileSync(file, "utf8");
  if (process.platform !== "win32")
    assert.equal(fs.statSync(file).mode & 0o077, 0);
  assert.equal(actions.length, 0);
  assert.equal(await run("List workflows.", true), "find-text");
  await run("Run workflow find text with Apples then press Enter.", true);
  assert.deepEqual(actions, [
    { action: "press", text: "primary+f" },
    { action: "type", text: "Apples then press Enter" },
  ]);
  assert.equal(fs.readFileSync(file, "utf8"), before);
  await assert.rejects(
    run('save workflow find-text ["scroll down"]'),
    /exists/,
  );
  await assert.rejects(run("delete workflow find-text", true), /Type changes/);
  await run("delete workflow find-text");
  await assert.rejects(run("run workflow find-text"), /not found/);
});

test("Dry run shows the validated lines being saved and the full bound arguments on replay", async (t) => {
  const { options, run } = setup(t);
  const lines = [
    "label " + "l".repeat(420) + "<end of label>",
    "click {{button}}",
    "type {{answer}}",
  ];
  const words = (batch, workflow = false) =>
    question({ step: { action: "preview" }, workflow, batch }, (s) => s)
      .details;
  let saving, replaying;
  options.write = (step, save) => {
    saving = words([step]);
    save();
  };
  options.run = (steps) => {
    replaying = words(steps, true);
  };
  await run("save workflow sample " + JSON.stringify(lines));
  const button = "A" + "ㅤ".repeat(36) + "B";
  const answer = "sample ".repeat(500) + "<end of replacement>";
  await run("run workflow sample " + JSON.stringify({ button, answer }));
  for (const line of lines)
    assert.ok(saving.includes(line), "complete saved line");
  assert.ok(replaying.includes(lines[0].slice("label ".length)));
  assert.ok(replaying.includes("A" + "[U+3164]".repeat(36) + "B"));
  assert.ok(replaying.includes(answer));
});

test("Dry run distinguishes workflow state predicates from each other and from literal names", async (t) => {
  const { options, run } = setup(t);
  const lines = [
    "expect checked Preview",
    "expect unchecked Preview",
    "wait for selected {{choice}}",
    "wait for unselected {{choice}}",
    "wait for expanded Options",
    "wait for collapsed Options",
    "expect named checked Preview",
  ];
  await run("save workflow states " + JSON.stringify(lines));
  const choice = "selected " + "ㅤ".repeat(35) + "<final choice>";
  const label = "selected " + "[U+3164]".repeat(35) + "<final choice>";
  options.run = async (batch) => {
    const { details } = question(
      { step: { action: "preview" }, workflow: true, batch },
      (s) => s,
    );
    assert.deepEqual(details.split("\n"), [
      "1. Check for control · Checked · Preview",
      "2. Check for control · Unchecked · Preview",
      "3. Wait for control · Selected · " + label,
      "4. Wait for control · Unselected · " + label,
      "5. Wait for control · Expanded · Options",
      "6. Wait for control · Collapsed · Options",
      "7. Check for control · checked Preview",
    ]);
  };
  await run("run workflow states " + JSON.stringify({ choice }));
});

test("a model cannot supply a workflow predicate or make it part of a desktop preview", () => {
  const forged = {
    action: "expect",
    text: "Preview",
    condition: { roles: ["checkbox"], value: true, label: "model claim" },
  };
  for (const workflow of [false, true])
    assert.throws(
      () =>
        question(
          { step: { action: "preview" }, workflow, batch: [forged] },
          (s) => s,
        ),
      /Unsupported action/,
    );
  const { details } = question(
    {
      step: { action: "preview" },
      batch: [{ ...forged, action: "type", text: "actual text" }],
    },
    (s) => s,
  );
  assert.equal(details, "1. Type text · actual text");
});

test("Guide permits a disappearance check alone; Dry run previews its literal name without running it on Cancel", async (t) => {
  const { run, options, actions } = setup(t);
  await run('save workflow watch ["wait gone {{name}}"]');
  await run('save workflow mixed ["wait gone {{name}}","press tab"]');
  let mode = "guide";
  let allowed = 0;
  const previews = [];
  options.run = (steps) =>
    enforceMode(steps, () => allowed++, {
      mode: () => mode,
      signal: options.guard.signal,
      ask: (batch) => {
        const proposal = { step: { action: "preview" }, batch };
        assert.throws(() => question(proposal, (s) => s), /Unsupported/);
        previews.push(
          question({ ...proposal, workflow: true }, (s) => s).details,
        );
        return false;
      },
    });
  await run("run workflow watch with Checked box");
  await assert.rejects(
    run("run workflow mixed with Checked box"),
    /Switch to Drive/,
  );
  assert.equal(allowed, 1);
  mode = "dry-run";
  await assert.rejects(
    run("run workflow watch with Checkedㅤbox"),
    /Preview cancelled/,
  );
  assert.deepEqual(previews, [
    "1. Wait for control to disappear · Checked[U+3164]box",
  ]);
  assert.equal(allowed, 1);
  assert.deepEqual(actions, []);
});

test("wait gone validates templates and runtime fields before the first step; wait for gone stays a name", async (t) => {
  const { run, actions, file, guard } = setup(t);
  fs.writeFileSync(file, JSON.stringify({ old: ["wait for gone fishing"] }));
  guard.map = async () => [named("Gone fishing", "button", undefined, 100)];
  assert.equal(await run("run workflow old"), "Workflow complete");
  await run('save workflow literal ["wait for gone fishing"]');
  assert.equal(await run("run workflow literal"), "Workflow complete");
  for (const line of [
    "wait gone",
    "wait gone {{bad name}}",
    "wait gone " + "a".repeat(97),
  ])
    await assert.rejects(
      run("save workflow bad " + JSON.stringify(["new tab", line])),
    );
  await run('save workflow bound ["new tab","wait gone {{item}}"]');
  const before = fs.readFileSync(file, "utf8");
  for (const input of [
    {},
    { item: 2 },
    { item: "  " },
    { item: "a".repeat(97) },
    { item: "Yes", extra: "No" },
  ])
    await assert.rejects(
      run("run workflow bound " + JSON.stringify(input)),
      /inputs|control name/,
    );
  assert.deepEqual(actions, []);
  assert.equal(fs.readFileSync(file, "utf8"), before);
});

test("learning, editing and discarding need the bar, even on a typo", async (t) => {
  const { run, actions, file } = setup(t);
  for (const input of [
    "learn workflow find text",
    "learn workflow",
    "review workflow",
    "please review workflow {oops",
    "cancel workflow",
    "Hey, Parachute, could you learn workflow a!",
  ]) {
    assert.equal(isWorkflow(input), true);
    await assert.rejects(run(input, true), /Type/);
  }
  assert.deepEqual(actions, []);
  assert(!fs.existsSync(file));
});

test("a lesson keeps only a local template and replay binds new controls and values", async (t) => {
  const { run, guard, options, file, actions } = setup(t);
  const command = learningCommand("Please learn workflow Select View");
  assert.deepEqual(command, { action: "learn", name: "select-view" });
  for (const name of ["", "../file", "a".repeat(49), "8-view", "x !"])
    assert.equal(learningCommand("learn workflow " + name).action, "invalid");
  assert.equal(learningCommand("Explain how I can learn workflows"), undefined);
  for (const end of [", please", " please", ", please."])
    for (const action of ["review", "cancel"])
      assert.deepEqual(learningCommand(action + " workflow" + end), { action });
  assert.deepEqual(
    learningCommand("learn workflow Select View, please"),
    command,
  );
  // Without a comma it can be the end of the new name, which is shown.
  assert.equal(learningCommand("learn workflow say please").name, "say-please");
  assert.deepEqual(learningCommand("learn workflow Select View."), command);
  for (const text of ["review workflow, please now", "cancel workflow, no"])
    assert.equal(learningCommand(text).action, "invalid");
  const lesson = new WorkflowLesson(command.name);
  assert.equal(lesson.draft(), undefined);
  lesson.add([
    { action: "click", x: 121, y: 87, text: "private label" },
    { action: "type", text: "private input", extra: "private model reply" },
  ]);
  lesson.add([
    { action: "click", x: 311, y: 504, ref: "private ref" },
    { action: "type", text: "private second input" },
  ]);
  const draft = lesson.draft();
  assert.equal(
    draft,
    'save workflow select-view ["click {{control}}","type {{text}}","click {{control2}}","type {{text2}}"]',
  );
  assert.doesNotMatch(JSON.stringify(lesson), /private|121|311/);
  assert(!fs.existsSync(file));
  const edit = draft
    .replace("select-view", "my-report")
    .replace("{{text}}", "{{query}}");
  await workflow(edit, { ...options, draft: true });
  const saved = fs.readFileSync(file, "utf8");
  assert.doesNotMatch(saved, /private|121|311/);
  assert.deepEqual(actions, []);
  const replay =
    'run workflow my-report {"control":"Reports","query":"press enter","control2":"Search","text2":"new value"}';
  guard.map = async () => [button(42), button(72)];
  await assert.rejects(run(replay), /matching control/);
  assert.deepEqual(actions, []);
  guard.map = async () => [
    button(42),
    named("Search", "button", undefined, 820),
  ];
  await run(replay);
  assert.deepEqual(actions, [
    { action: "click", x: 42, y: 40 },
    { action: "type", text: "press enter" },
    { action: "click", x: 820, y: 40 },
    { action: "type", text: "new value" },
  ]);
  assert.equal(fs.readFileSync(file, "utf8"), saved);
});

test("safe shortcuts, launches, waits and scrolls survive a round trip", async (t) => {
  const { run, actions } = setup(t);
  const lesson = new WorkflowLesson("travel");
  const steps = [
    local("open browser", "auto"),
    { action: "wait" },
    local("find on page", "auto"),
    { action: "type", text: "original" },
    local("press enter", "auto"),
    local("scroll up 212", "auto"),
    local("scroll down", "auto"),
    local("press tab", "auto"),
  ];
  lesson.add(steps);
  await run(lesson.draft());
  await run("run workflow travel with new text");
  assert.deepEqual(
    actions,
    steps
      .filter((step) => step.action !== "wait")
      .map((step) =>
        step.action === "type" ? { ...step, text: "new text" } : step,
      ),
  );
});

test("a saved “press next” step still means Page Down", async (t) => {
  const { run, actions } = setup(t);
  await run('save workflow reading ["press next","press prior"]');
  await run("run workflow reading");
  assert.deepEqual(
    actions.map(({ text }) => text),
    ["pagedown", "pageup"],
  );
});

test("a failed, partial, unsafe or overlong lesson cannot become a draft", () => {
  const first = local("new tab", "auto");
  for (const unsupported of [
    { action: "copy_region" },
    { action: "press", text: "1" },
    { action: "press", text: "a" },
    { action: "scroll", dy: 600, x: 123, y: 456 },
    { action: "scroll", dy: 3001 },
    { action: "open", text: "unknown private app" },
    { action: "label", text: "private" },
    { action: "double_click", x: 10, y: 20 },
    { action: "record" },
  ]) {
    const lesson = new WorkflowLesson("sample");
    lesson.add([first, unsupported, first]);
    lesson.add([first]);
    assert(lesson.failed);
    assert.equal(lesson.draft(), undefined);
    assert.deepEqual(lesson.lines, []);
    assert(!JSON.stringify(lesson).includes("private"));
  }
  const lesson = new WorkflowLesson("sample");
  lesson.add([{ action: "wait" }]);
  assert.equal(lesson.draft(), undefined);
  lesson.add(Array(maxSteps - 1).fill(first));
  assert(lesson.draft());
  lesson.add([first]);
  assert.equal(lesson.draft(), undefined);
});

test("an edit is a save only, never a run, deletion or overwrite", async (t) => {
  const { run, options, file, actions } = setup(t);
  await run('save workflow sample ["new tab"]');
  const before = fs.readFileSync(file, "utf8");
  for (const edit of [
    "run workflow sample",
    "list workflows",
    "delete workflow sample",
    "save workflow new [",
    'save workflow sample ["press enter"]',
    'save workflow new ["type private"]',
    'save workflow new ["new tab","unknown"]',
  ]) {
    await assert.rejects(workflow(edit, { ...options, draft: true }));
    assert.equal(fs.readFileSync(file, "utf8"), before);
    assert.deepEqual(actions, []);
  }
});

test("bad definitions and missing or extra inputs fail before the first action", async (t) => {
  const { run, actions, file } = setup(t);
  for (const text of [
    "save workflow ../notes []",
    "save workflow sample [",
    'save workflow sample ["zoom in","unknown"]',
    'save workflow sample ["remember Use metric units."]',
    'save workflow sample ["type store me"]',
    'save workflow sample ["type {{bad name}}"]',
    'save workflow sample ["press {{key}}"]',
    'save workflow sample ["scroll down 4000"]',
    "save workflow sample " + JSON.stringify(Array(maxSteps + 1).fill("wait")),
  ]) {
    assert(isWorkflow(text));
    await assert.rejects(run(text));
  }
  assert(!isWorkflow("Explain how to run workflow examples"));
  assert(!fs.existsSync(file));
  await run('save workflow sample ["new tab","type {{one}}","type {{two}}"]');
  for (const suffix of [
    "",
    " with yes",
    ' {"one":"x","two":3}',
    ' {"one":"x","two":"y","z":"a"}',
    ' {"one":"x","__proto__":"z"}',
  ]) {
    await assert.rejects(run("run workflow sample" + suffix));
  }
  assert.equal(actions.length, 0);
  await run('run workflow sample {"one":"{{two}}","two":"click"}');
  assert.deepEqual(actions.slice(1), [
    { action: "type", text: "{{two}}" },
    { action: "type", text: "click" },
  ]);
  fs.writeFileSync(file, "{");
  await assert.rejects(run("delete workflow sample"), /JSON/);
  assert.equal(fs.readFileSync(file, "utf8"), "{");
});

function button(x) {
  return {
    name: "Reports",
    role: "button",
    left: x - 4,
    top: 30,
    w: 8,
    h: 20,
    x,
    y: 40,
    target: { window: "main", control: { id: String(x) } },
  };
}

function named(name, role, state, x) {
  const item = { ...button(x), name, role };
  Object.assign(item.target.control, { role, state });
  return item;
}

const loading = {
  id: "progress",
  name: "Cancel loading",
  role: "button",
  x: 10,
  y: 10,
  width: 80,
  height: 30,
};
const view = (...controls) => ({
  window: "reader",
  frame: { x: 0, y: 0, width: 900, height: 600 },
  complete: true,
  truncated: false,
  controls,
});

// Exercise the real map, resolver and review. Only the desktop's replies and input are synthetic.
async function watch(
  t,
  scans,
  {
    lines = ["wait gone Cancel loading", "press tab"],
    matches = () => true,
    approve = assert.fail,
    check,
    scope,
  } = {},
) {
  const s = setup(t, check);
  const lookups = [];
  const guard = new Guard({
    access: {
      close() {},
      async run(method, target) {
        if (method === "matches") return matches(target);
        assert.equal(method, "snapshot");
        lookups.push(target);
        return typeof scans === "function"
          ? scans()
          : scans.length > 1
            ? scans.shift()
            : scans[0];
      },
    },
    bounds: () => ({ x: 0, y: 0, width: 1000, height: 1000 }),
    read: async () => "same picture",
    patchMatches: () => true,
    delay: async () => {},
    approve,
    scope,
    clicks: () => 0,
    strokes: () => 0,
  });
  s.options.guard = guard;
  const execute = s.options.run;
  s.options.run = (batch, resolve) =>
    execute(batch, async (step, check) => {
      const action = await resolve(step, check);
      if (action) await guard.before(action, check, { requireReview: true });
      return action;
    });
  await s.run("save workflow watch " + JSON.stringify(lines));
  return { ...s, guard, lookups, replay: () => s.run("run workflow watch") };
}

test("wait gone verifies the literal control, then a complete empty window; replay values stay local on the voice route", async (t) => {
  const control = { ...loading, name: "Checked loading" };
  const verified = [];
  const s = await watch(t, [view(control), view()], {
    lines: ["wait gone {{control}}", "press tab"],
    matches: (target) => {
      verified.push(target);
      return true;
    },
  });
  const saved = fs.readFileSync(s.file, "utf8");
  assert.equal(
    await s.run("Run workflow watch with Checked loading", true),
    "Workflow complete",
  );
  assert.deepEqual(s.actions, [{ action: "press", text: "tab" }]);
  assert.deepEqual(verified, [{ window: "reader", control }]);
  assert(s.lookups.length >= 4); // seen, absent, before the next step, immediately before input
  assert(s.lookups.every((r) => r.named && r.strict && !r.at));
  assert.equal(fs.readFileSync(s.file, "utf8"), saved);
  assert(!saved.includes("Checked loading"));
});

test("wait gone never treats unavailable, filtered, truncated or unidentifiable data as absence", async (t) => {
  const bad = [
    null,
    {},
    { ...view(), controls: null },
    { ...view(), complete: undefined },
    { ...view(), complete: false },
    { ...view(), complete: "true" },
    { ...view(), frame: null },
    { ...view(), frame: { x: 1, y: 0, width: 900, height: 600 } },
    { ...view(), frame: { x: 500, y: 0, width: 900, height: 600 } },
    { ...view(), truncated: true },
    { ...view(), window: "" },
    { ...view(), window: "other" },
    view({ ...loading, x: -1 }),
    view({ ...loading, name: "secret" }),
    view({ ...loading, id: "" }),
    view(loading, { ...loading, name: "Other", x: 200 }),
    view({ ...loading, role: "edit" }),
    view(...Array(513).fill(loading)),
  ];
  for (const missing of bad) {
    const s = await watch(t, [view(loading), missing]);
    await assert.rejects(s.replay(), /control|window|target/);
    assert.deepEqual(s.actions, []);
  }
});

test("wait gone never substitutes a rename, replacement, duplicate or stale native target", async (t) => {
  for (const scans of [
    [
      view(loading, { ...loading, id: "other", role: "listitem", x: 200 }),
      view(),
    ],
    [view(loading), view({ ...loading, name: "Finished" }), view()],
    [view(loading), view({ ...loading, id: "replacement" }), view()],
    [view(loading), view({ ...loading, role: "link" }), view()],
    [view(loading), view({ ...loading, name: "CANCEL LOADING" }), view()],
  ]) {
    const s = await watch(t, scans);
    await assert.rejects(s.replay(), /target|matching control/);
    assert.deepEqual(s.actions, []);
  }
  for (const result of [false, null, "late"]) {
    const s = await watch(t, [view(loading), view()], {
      matches: () => result,
    });
    await assert.rejects(s.replay(), /target changed/);
    assert.deepEqual(s.actions, []);
  }
});

test("display normalization cannot create the required literal sighting", async (t) => {
  const s = await watch(t, [
    view({ ...loading, name: "Cancel  loading" }),
    view(),
  ]);
  await assert.rejects(s.replay(), /check all controls/);
  assert.deepEqual(s.actions, []);
});

test("wait gone does not use case folding, role aliases, prefixes or an empty first look as a sighting", async (t) => {
  let now = 0,
    verified = false;
  t.mock.method(performance, "now", () => now);
  for (const label of [
    "cancel loading",
    "Cancel loading button",
    "Cancel",
    "Cancel loading|Other",
  ]) {
    const scans = [view(loading), view()];
    const s = await watch(
      t,
      () => {
        if (!scans.length) now += 4000;
        return scans.shift() ?? view();
      },
      { lines: ["wait gone " + label], matches: () => (verified = true) },
    );
    await assert.rejects(s.replay(), /disappear/);
    assert.equal(verified, false);
  }
  const later = await watch(t, [view(), view(loading), view()]);
  assert.equal(await later.replay(), "Workflow complete");
  assert.deepEqual(later.actions, [{ action: "press", text: "tab" }]);
});

test("wait gone pins both name and identity before input and after a delayed approval", async (t) => {
  for (const reappeared of [
    view(loading),
    view({ ...loading, id: "replacement" }),
    view({ ...loading, name: "Renamed" }),
    { ...view(), window: "replacement" },
    { ...view(), frame: { x: 0, y: 0, width: 901, height: 600 } },
    { ...view(), complete: false },
  ]) {
    const before = await watch(t, [view(loading), view(), reappeared]);
    await assert.rejects(before.replay(), /control|window|target/);
    assert.deepEqual(before.actions, []);
    let first = true,
      reviewed = false;
    const after = await watch(
      t,
      () => {
        if (first) {
          first = false;
          return view(loading);
        }
        return reviewed ? reappeared : view();
      },
      {
        lines: ["wait gone Cancel loading", "type {{text}}"],
        async approve() {
          await new Promise(setImmediate);
          reviewed = true;
          return "click";
        },
      },
    );
    await assert.rejects(
      after.run("run workflow watch with Sample"),
      /control|window|target/,
    );
    assert(reviewed);
    assert.deepEqual(after.actions, []);
  }
});

test("wait gone never accepts a late snapshot or an initial absence as completion", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  for (const initial of [view(), view(loading)]) {
    let first = true;
    const s = await watch(
      t,
      () => {
        if (first) {
          first = false;
          return initial;
        }
        now += 4100;
        return view();
      },
      {
        check: () => {
          now += 40;
        },
      },
    );
    await assert.rejects(s.replay(), /disappear/);
    assert.deepEqual(s.actions, []);
  }
});

test("wait gone returns at the four-second deadline even if the reader never replies", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const started = Promise.withResolvers(),
    pending = Promise.withResolvers();
  const s = await watch(t, () => {
    started.resolve();
    return pending.promise;
  });
  const replay = s.replay();
  await started.promise;
  now = 4000;
  t.mock.timers.tick(now);
  await assert.rejects(replay, /disappear/);
  pending.resolve(view());
  assert.deepEqual(s.actions, []);
});

test("wait gone reads only inside the pinned frame and rejects a control outside it", async (t) => {
  const s = await watch(t, [view({ ...loading, x: 910 }), view()]);
  await assert.rejects(s.replay(), /all controls/);
  assert.deepEqual(s.actions, []);
});

test("wait gone cannot infer absence outside the shared display or the authorized scope", async (t) => {
  for (const change of ["display", "background", "scope"]) {
    let checked = 0;
    const s = await watch(t, [view(loading), view()], {
      scope: change === "scope" && {
        active: true,
        verify: async () => {},
        snapshot: () => !checked++,
      },
    });
    if (change === "display") {
      s.guard.multiple = () => true;
      s.guard.otherScreen = async () => !!checked++;
    }
    if (change === "background") s.guard.backgroundAnchor = { x: 100, y: 100 };
    await assert.rejects(s.replay(), /all controls/);
    assert.deepEqual(s.actions, []);
    assert(s.lookups.every((r) => !r.at));
  }
});

test("wait gone checks takeover and Stop even while a native read has not returned", async (t) => {
  for (const stop of [true, false]) {
    const pending = Promise.withResolvers(),
      started = Promise.withResolvers();
    let taken = false;
    const s = await watch(
      t,
      () => {
        started.resolve();
        return pending.promise;
      },
      {
        check: () => {
          if (taken) throw Error("Paused · You took control");
        },
      },
    );
    const replay = s.replay();
    const begun = await Promise.race([
      started.promise.then(() => true),
      replay.then(() => false),
    ]);
    assert(begun, "check went to the read-only helper");
    if (stop) s.guard.reset();
    else taken = true;
    let timer;
    try {
      const bound = new Promise((resolve) => {
        timer = setTimeout(resolve, 500);
      });
      await assert.rejects(
        Promise.race([replay, bound]),
        stop ? { name: "AbortError" } : /took control/,
      );
    } finally {
      clearTimeout(timer);
      pending.resolve(view());
    }
    assert.deepEqual(s.actions, []);
  }
});

test("a control name must fit at save time or when its value is supplied", async (t) => {
  const { run, actions, file, guard } = setup(t);
  const label = "Report ".repeat(13) + "April";
  assert.equal(label.length, 96);
  guard.map = async () => [named(label, "button", undefined, 100)];
  for (const verb of ["click", "expect", "wait for"]) {
    const name = verb.replace(" ", "-");
    await run(`save workflow ${name} ["${verb} ${label}"]`);
    assert.equal(await run("run workflow " + name), "Workflow complete");
    await run(`save workflow by-${name} ["new tab","${verb} {{target}}"]`);
    const before = fs.readFileSync(file, "utf8");
    await assert.rejects(
      run(`save workflow invalid ["${verb} ${label}!"]`),
      /96 characters/,
    );
    await assert.rejects(
      run(`run workflow by-${name} with ${label}!`),
      /96 characters/,
    );
    assert.equal(fs.readFileSync(file, "utf8"), before);
  }
  assert.deepEqual(actions, [{ action: "click", x: 100, y: 40 }]);
});

test("a fresh run after a manual Next cannot advance past the selected page", async (t) => {
  const { run, actions, guard } = setup(t);
  // Every tab remains visible, including both the starting and ending labels.
  // Simulate only the click that the workflow hands to the desktop executor.
  let page = 1;
  guard.map = async () => [
    ...[1, 2, 3].map((n) =>
      named("Page " + n, "tab", n === page + actions.length, 100 * n),
    ),
    named("Next", "button", undefined, 400),
  ];
  await run(
    'save workflow advance ["expect selected Page 1","click Next","expect selected Page 2"]',
  );
  assert.equal(await run("run workflow advance"), "Workflow complete");
  assert.deepEqual(actions.splice(0), [{ action: "click", x: 400, y: 40 }]);
  page = 2;
  await assert.rejects(run("run workflow advance"));
  assert.deepEqual(actions, []);
});

// The page links stay visible throughout. Only the current-page button
// identifies the page, and only clicks received by the fixture change it.
async function reader(t) {
  const { run, options } = setup(t);
  const app = fixture("advance");
  const snapshot = app.snapshot;
  app.snapshot = () => {
    const controls = snapshot().map((control) => {
      if (control.role === "tab")
        return { ...control, role: "link", state: undefined };
      if (app.replaced && control.id === "preview")
        return { ...control, id: "replacement" };
      return control;
    });
    return [
      ...controls,
      {
        id: "current",
        name: "Current page " + app.result().page,
        role: "button",
        x: 600,
        y: 10,
        width: 160,
        height: 34,
      },
    ];
  };
  await run(
    'save workflow read ["expect Current page 1","click Next","expect Current page 2","expect unchecked Preview","click Preview","expect checked Preview"]',
  );
  const reviews = [];
  async function attempt(scenario) {
    const desk = desktop(app, scenario);
    options.guard = desk.guard;
    options.run = desk.run;
    try {
      return await run("run workflow read");
    } finally {
      reviews.push(...desk.reviews);
      desk.guard.reset();
    }
  }
  return { app, reviews, attempt };
}

test("after takeover, replay advances only if the reader is still on page 1", async (t) => {
  for (const manual of [false, true]) {
    const { app, attempt, reviews } = await reader(t);
    await assert.rejects(attempt("takeover"), /took control/);
    assert.deepEqual(app.result(), { page: 1, preview: false, events: [] });
    if (manual) {
      const next = app.snapshot().find((c) => c.id === "next");
      app.click(next.x + 1, next.y + 1);
      await assert.rejects(attempt(), /one matching control/);
      assert.deepEqual(reviews, ["next"]);
      assert.deepEqual(app.result(), {
        page: 2,
        preview: false,
        events: ["next"],
      });
    } else {
      assert.equal(await attempt(), "Workflow complete");
      assert.deepEqual(reviews, ["next", "next", "preview"]);
      assert.deepEqual(app.result(), {
        page: 2,
        preview: true,
        events: ["next", "preview"],
      });
    }
  }
});

test("Stop or a replaced control during the second review leaves the first click intact", async (t) => {
  for (const stop of [true, false]) {
    const { app, attempt, reviews } = await reader(t);
    app.review = (id, guard) => {
      if (id === "preview") {
        if (stop) guard.reset();
        else app.replaced = true;
      }
      return "click";
    };
    await assert.rejects(
      attempt(),
      stop ? { name: "AbortError" } : /target changed/,
    );
    await assert.rejects(attempt(), /one matching control/);
    assert.deepEqual(reviews, ["next", "preview"]);
    assert.deepEqual(app.result(), {
      page: 2,
      preview: false,
      events: ["next"],
    });
  }
});

test("each state requires one control of the right kind with an explicit boolean", async (t) => {
  const { run, actions, guard } = setup(t);
  for (const [role, yes, no] of [
    ["tab", "selected", "unselected"],
    ["radio", "selected", "unselected"],
    ["checkbox", "checked", "unchecked"],
    ["switch", "checked", "unchecked"],
    ["menuitem", "expanded", "collapsed"],
  ]) {
    for (const [word, expected] of [
      [yes, true],
      [no, false],
    ]) {
      await run(
        'save workflow sample ["expect ' + word + ' Preview","scroll down"]',
      );
      const right = named("Preview", role, expected, 100);
      for (const list of [
        [named("Preview", role, !expected, 100)],
        [named("Preview", role, undefined, 100)],
        [named("Preview", role, 0, 100)],
        [named("Preview", "button", expected, 100)],
        [right, named("Preview", role, !expected, 200)],
        [right, named("Preview", "button", undefined, 200)],
        [named(word + " Preview", role, expected, 100)],
      ]) {
        guard.map = async () => list;
        await assert.rejects(
          run("run workflow sample"),
          /one matching control/,
        );
        assert.deepEqual(actions, []);
      }
      guard.map = async () => [right];
      assert.equal(await run("run workflow sample"), "Workflow complete");
      assert.equal(actions.splice(0).length, 1);
      await run("delete workflow sample");
    }
  }
});

test("existing labels, explicit names and input values keep their literal meaning", async (t) => {
  const { run, actions, guard, file } = setup(t);
  fs.writeFileSync(file, JSON.stringify({ old: ["expect Selected photos"] }));
  await run('save workflow literal ["expect named Selected photos"]');
  await run('save workflow parameter ["expect {{label}}"]');
  await run('save workflow selected ["expect selected {{label}}"]');
  await run('save workflow click ["click Selected photos"]');
  const before = fs.readFileSync(file, "utf8");
  guard.map = async () => [named("Selected photos", "button", undefined, 200)];
  for (const command of [
    "old",
    "literal",
    "parameter with Selected photos",
    "click",
  ])
    assert.equal(await run("run workflow " + command), "Workflow complete");
  assert.deepEqual(actions, [{ action: "click", x: 200, y: 40 }]);
  guard.map = async () => [named("Travel", "tab", true, 120)];
  await assert.rejects(
    run("run workflow parameter with selected Travel"),
    /one matching control/,
  );
  assert.equal(
    await run("run workflow selected with Travel", true),
    "Workflow complete",
  );
  assert.equal(fs.readFileSync(file, "utf8"), before);
  guard.map = async () => [named("photos", "tab", true, 120)];
  await assert.rejects(run("run workflow old"), /one matching control/);
  await assert.rejects(run("run workflow literal"), /one matching control/);
});

test("a broken condition later in a workflow fails before the first step", async (t) => {
  const { run, actions, file } = setup(t);
  for (const condition of [
    "expect selected",
    "expect named",
    "wait for expanded {{bad key}}",
    "expect checked " + "a".repeat(97),
  ]) {
    await assert.rejects(
      run("save workflow bad " + JSON.stringify(["scroll down", condition])),
    );
  }
  await run('save workflow bound ["scroll down","expect checked {{item}}"]');
  await assert.rejects(
    run("run workflow bound with " + "a".repeat(97)),
    /control name/,
  );
  fs.writeFileSync(
    file,
    JSON.stringify({ bad: { version: 3, steps: ["scroll down"] } }),
  );
  await assert.rejects(run("run workflow bad"));
  assert.deepEqual(actions, []);
});

test("wait for a state follows the original window and checks the fresh target", async (t) => {
  const { run, guard, actions } = setup(t);
  const off = named("Wi-Fi", "switch", false, 130);
  const on = named("Wi-Fi", "switch", true, 130);
  const replacement = named("Wi-Fi", "switch", true, 130);
  replacement.target.window = "other";
  await run('save workflow connect ["wait for checked Wi-Fi","scroll down"]');
  const seen = [];
  guard.access.run = async (method, target) => {
    seen.push([method, target.control.state]);
    return true;
  };
  const snapshots = [[off], [replacement], [off], [on], [on]];
  guard.map = async () => snapshots.shift();
  await assert.rejects(run("run workflow connect"), /window changed/);
  assert.deepEqual(actions, []);
  assert.equal(await run("run workflow connect"), "Workflow complete");
  assert.deepEqual(seen, [["matches", true]]);
  assert.equal(actions.length, 1);
});

test("a stale, replaced or lost prerequisite blocks the following step", async (t) => {
  const { run, actions, guard } = setup(t);
  const preview = named("Preview", "checkbox", true, 200);
  const exportButton = named("Export", "button", undefined, 320);
  await run('save workflow publish ["expect checked Preview","click Export"]');
  for (const list of [
    [],
    [named("Preview", "checkbox", false, 200)],
    [named("Preview", "checkbox", true, 240)],
    [named("Preview", "switch", true, 200)],
    [preview, named("Preview", "checkbox", false, 240)],
  ]) {
    const snapshots = [
      [preview, exportButton],
      [...list, exportButton],
    ];
    guard.map = async () => snapshots.shift();
    await assert.rejects(run("run workflow publish"), /target changed/);
  }
  guard.map = async () => [preview, exportButton];
  guard.access.run = async () => "late";
  await assert.rejects(run("run workflow publish"), /target changed/);
  assert.deepEqual(actions, []);
});

test("an empty first scan still binds a state wait to the active window", async (t) => {
  const { run, actions, guard } = setup(t);
  const replacement = named("Preview", "checkbox", false, 240);
  replacement.target.window = "replacement";
  let count = 0;
  guard.map = async () => {
    guard.looked = Promise.resolve(count ? "replacement" : "main");
    return count++ ? [replacement] : [];
  };
  await run(
    'save workflow inspect ["wait for unchecked Preview","scroll down"]',
  );
  await assert.rejects(run("run workflow inspect"), /window changed/);
  assert.deepEqual(actions, []);
});

test("a state change after resolution blocks even an action without review", async (t) => {
  const { run, options, actions } = setup(t);
  let selected = true;
  const guard = new Guard({
    bounds: () => ({ x: 0, y: 0, width: 1000, height: 1000 }),
    read: async () => "same pixels",
    approve: assert.fail,
    access: {
      close() {},
      async run(method) {
        if (method === "matches") return true;
        assert.equal(method, "snapshot");
        return {
          window: "sample",
          controls: [
            {
              id: "one",
              name: "Page 1",
              role: "tab",
              state: selected,
              x: 40,
              y: 40,
              width: 80,
              height: 40,
            },
          ],
        };
      },
    },
  });
  options.guard = guard;
  const execute = options.run;
  options.run = (steps, resolve) =>
    execute(steps, async (step, check) => {
      const action = await resolve(step, check);
      if (action) {
        selected = false;
        await guard.before(action, check, { requireReview: true });
      }
      return action;
    });
  await run('save workflow review ["expect selected Page 1","scroll down"]');
  await assert.rejects(run("run workflow review"), /target changed/);
  assert.deepEqual(actions, []);
});

test("Stop or takeover during a state check prevents any later input", async (t) => {
  for (const stop of [true, false]) {
    let taken = false;
    const { run, guard, controller, actions } = setup(t, async () => {
      if (taken) throw Error("Paused · You took control");
    });
    await run('save workflow publish ["expect expanded File","scroll down"]');
    guard.map = async () => [named("File", "menuitem", true, 200)];
    guard.access.run = async () => {
      if (stop) controller.abort();
      else taken = true;
      return true;
    };
    await assert.rejects(
      run("run workflow publish"),
      stop ? { name: "AbortError" } : /took control/,
    );
    assert.deepEqual(actions, []);
  }
});

test("replay waits for a delayed control and resolves the click again after movement", async (t) => {
  const { run, actions, guard } = setup(t);
  const snapshots = [[], [button(80)], [button(100)]];
  guard.map = async () => snapshots.shift();
  await run('save workflow choose ["wait for {{label}}","click {{label}}"]');
  await run("run workflow choose with reports");
  assert.deepEqual(actions, [{ action: "click", x: 100, y: 40 }]);
  assert.equal(snapshots.length, 0);
});

test("a matching name in a replacement window cannot satisfy a checked click", async (t) => {
  const { run, actions, guard } = setup(t);
  const other = button(100);
  other.target.window = "second";
  const snapshots = [[button(80)], [other]];
  guard.map = async () => snapshots.shift();
  await run('save workflow select ["expect Reports","click Reports"]');
  await assert.rejects(run("run workflow select"), /window changed/);
  assert.equal(actions.length, 0);
});

test("a later condition cannot rebind the window selected by the first", async (t) => {
  const { run, actions, guard } = setup(t);
  const other = button(100);
  other.target.window = "replacement";
  const operations = [];
  guard.access.run = async (method, target) => {
    operations.push([method, target.window]);
    return true;
  };
  for (const condition of ["wait for Reports", "expect Reports"]) {
    const snapshots = [[button(80)], [other], [other]];
    guard.map = async () => snapshots.shift();
    await run(
      'save workflow select ["expect Reports","' +
        condition +
        '","click Reports"]',
    );
    await assert.rejects(run("run workflow select"), /window changed/);
    assert.deepEqual(operations.splice(0), [["matches", "main"]]);
    assert.deepEqual(actions, []);
    await run("delete workflow select");
  }
});

test("duplicate, overlapping, missing and stale targets stop the replay", async (t) => {
  const { run, actions, guard } = setup(t);
  await run('save workflow choose ["click Reports","next tab"]');
  for (const rows of [
    [],
    [button(50), button(90)],
    [button(50), { ...button(50), name: "Other" }],
  ]) {
    guard.map = async () => rows;
    await assert.rejects(run("run workflow choose"), /one matching control/);
  }
  guard.map = async () => [button(50)];
  guard.access.run = async () => false;
  await assert.rejects(run("run workflow choose"), /target changed/);
  assert.equal(actions.length, 0);
});

test("named workflow steps never infer uniqueness from a partial scan", async (t) => {
  const { run, options, actions } = setup(t);
  const controls = Array.from({ length: 130 }, (_, i) => ({
    id: String(i),
    role: "button",
    name: i === 129 ? "Save" : "Item " + i,
    x: (i % 20) * 50,
    y: Math.floor(i / 20) * 50,
    width: 40,
    height: 40,
  }));
  let truncated = true;
  const scans = [];
  options.guard = new Guard({
    access: {
      close() {},
      async run(method, request) {
        if (method === "matches") return true;
        assert.equal(method, "snapshot");
        scans.push(request.named);
        return {
          window: "main",
          controls: truncated ? controls.slice(0, 64) : controls,
          truncated,
        };
      },
    },
    bounds: () => ({ x: 0, y: 0, width: 1000, height: 1000 }),
    read: async () => "sample",
  });
  await run('save workflow choose ["expect Save","click Save"]');
  await run('save workflow direct ["click Save"]');
  controls[0].name = "Save";
  await assert.rejects(run("run workflow choose"), /one matching control/);
  await assert.rejects(run("run workflow direct"), /one matching control/);
  truncated = false;
  await assert.rejects(run("run workflow choose"), /one matching control/);
  assert.deepEqual(actions, []);
  controls[0].name = "Close";
  await run("run workflow choose");
  assert.deepEqual(actions, [{ action: "click", x: 470, y: 320 }]);
  assert.deepEqual(scans, [true, true, true, true, true]);
});

test("a stopped workflow cannot resume when its pending observation resolves", async (t) => {
  const { run, guard, controller, actions } = setup(t);
  await run('save workflow inspect ["click Reports","new tab"]');
  const pending = Promise.withResolvers();
  const started = Promise.withResolvers();
  guard.map = () => {
    started.resolve();
    return pending.promise;
  };
  const result = run("run workflow inspect");
  await started.promise;
  controller.abort();
  pending.resolve([button(20)]);
  await assert.rejects(result, { name: "AbortError" });
  assert.equal(actions.length, 0);
});

test("takeover during a pause or control lookup prevents later steps", async (t) => {
  for (const step of ["wait", "wait for Reports", "expect Reports"]) {
    const { run, actions, guard } = setup(t, async () => {
      throw Error("Paused · You took control");
    });
    guard.map = async () => [button(100)];
    await run('save workflow guarded ["' + step + '","scroll down"]');
    await assert.rejects(run("run workflow guarded"), /You took control/);
    assert.deepEqual(actions, []);
  }
});

test("a failed check or unverified action skips remaining inputs", async (t) => {
  const { run, guard, actions, options } = setup(t);
  await run('save workflow inspect ["expect Reports","next tab","zoom in"]');
  await assert.rejects(run("run workflow inspect"), /matching control/);
  assert.equal(actions.length, 0);
  guard.map = async () => [button(20)];
  const execute = options.run;
  options.run = (steps, resolve) => {
    return execute(steps, async (...args) => {
      const action = await resolve(...args);
      if (action) guard.unverified = true;
      return action;
    });
  };
  assert.match(await run("run workflow inspect"), /paused/);
  assert.deepEqual(actions, [{ action: "press", text: "ctrl+tab" }]);
});

test("locally transcribed workflows stay out of provider requests and history", async (t) => {
  const { run, actions } = setup(t);
  await run('save workflow sample ["type {{value}}"]');
  for (const Client of [ChatCompletions, LocalVision]) {
    const results = [];
    const client = new Client(
      null,
      {
        status() {},
        arm() {},
        cancel() {},
        frame: assert.fail,
        error: assert.fail,
        workflow: (text) =>
          isWorkflow(text)
            ? run(text, true).catch((e) => e.message)
            : undefined,
        done: (text) => results.push(text),
      },
      assert.fail,
    );
    for (const text of [
      "Hey Parachute, please list workflows.",
      "Could you run workflow sample with Apples?",
      "Hey, Parachute, can you please run workflow sample with My  File?",
      "Please run workflow missing with private input.",
      "Parachute, please delete workflow sample.",
      "Hey Parachute, could you save workflow test []?",
      "Learn workflow test",
      "Please review workflow.",
      "Cancel workflow",
    ]) {
      client.speech.recognize = client.speech.transcript = async () => text;
      await client.ask(null, "audio");
    }
    assert.deepEqual(results, [
      "sample",
      "Workflow complete",
      "Workflow complete",
      "Workflow not found.",
      "Type changes to saved workflows in the bar.",
      "Type changes to saved workflows in the bar.",
      "Type workflow learning commands in the bar.",
      "Type workflow learning commands in the bar.",
      "Type workflow learning commands in the bar.",
    ]);
    assert.deepEqual(actions.splice(0), [
      { action: "type", text: "Apples" },
      { action: "type", text: "My  File" },
    ]);
    assert.deepEqual(client.history, []);
    client.close();
  }
});
