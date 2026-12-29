const fs = require("node:fs");
const path = require("node:path");
const timers = require("node:timers/promises");
const {
  cleanTranscript,
  local,
  maxSteps,
  validate,
  withoutCommandPrefix,
} = require("./commands");
const { withoutTrailingPunctuation } = require("./languages");
const { findLabel, hit } = require("./controls/map");
const { matchesState, observeGone } = require("./rust-core");
const { learningCommand } = require("./workflow-learning");
const { saveFile } = require("./save-file");

// Reserve these prefixes even on a typo in the arguments. Never forward a
// malformed definition or a missing workflow's inputs to the model.
const request = (text) => withoutCommandPrefix(text.trim());
const managesWorkflows = (text) =>
  !!learningCommand(text) ||
  /^(?:(?:save|delete)\s+workflow|list\s+workflows)\b/i.test(request(text));
const isWorkflow = (text) =>
  managesWorkflows(text) || /^run\s+workflow\b/i.test(request(text));

function json(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw Error("Check the workflow JSON.");
  }
}

// States come from a native control. A label that says "checked" and an
// absent state both tell us nothing about whether the box is ticked.
const conditions = new Map(
  [
    "Selected",
    "Unselected",
    "Checked",
    "Unchecked",
    "Expanded",
    "Collapsed",
  ].map((label) => [label.toLowerCase(), Object.freeze({ label })]),
);

// Only the compiler can supply one of these objects. A model-supplied label
// or a JSON copy with matching fields is not a description of a predicate.
function conditionLabel(condition) {
  if (!condition) return "";
  for (const known of conditions.values())
    if (known === condition) return known.label;
  throw Error("Unsupported action");
}

function compile(lines, allowStates) {
  if (!Array.isArray(lines) || !lines.length || lines.length > maxSteps)
    throw Error("Expected 1–" + maxSteps + " workflow steps.");
  const fields = new Set();
  let usesStates = false;
  const steps = lines.map((line) => {
    if (typeof line !== "string" || line.length > 5000)
      throw Error("Expected a local command.");
    const command = line.trim();
    if (/^wait$/i.test(command)) return { action: "wait" };
    const target = /^(click|wait for|wait gone|expect) (.+)$/i.exec(command);
    const step = target
      ? { action: target[1].toLowerCase(), text: target[2].trim() }
      : local(command, "auto");
    if (!step) throw Error("Unknown workflow step.");
    if (allowStates && ["expect", "wait for"].includes(step.action)) {
      // Parse only the saved template. A runtime label never becomes syntax.
      const word = step.text.split(/\s/, 1)[0].toLowerCase();
      if (conditions.has(word) || word === "named") {
        usesStates = true;
        step.text = step.text.slice(word.length).trim();
        if (word !== "named") step.condition = conditions.get(word);
      }
    }
    if (target && (!step.text || step.text.length > 96))
      throw Error("Expected a control name up to 96 characters.");
    const field = /^\{\{([a-z][a-z0-9_]{0,31})\}\}$/i.exec(step.text || "");
    if (field && (target || step.action === "type")) {
      fields.add(field[1]);
      step.field = field[1];
    } else if (step.action === "type" || /[{}]/.test(line)) {
      throw Error("Use a separate input such as type {{query}}.");
    }
    if (!target) validate([step]);
    return step;
  });
  return { steps, fields: [...fields], usesStates };
}

function bind({ steps, fields }, argument, single) {
  const inputs = single
    ? fields.length === 1
      ? { [fields[0]]: single }
      : null
    : argument
      ? json(argument)
      : {};
  if (
    !inputs ||
    Array.isArray(inputs) ||
    typeof inputs !== "object" ||
    Object.keys(inputs).length !== fields.length ||
    fields.some(
      (k) =>
        !Object.hasOwn(inputs, k) ||
        typeof inputs[k] !== "string" ||
        !inputs[k].trim() ||
        inputs[k].length > 5000,
    )
  )
    throw Error(
      fields.length
        ? "Expected inputs · " + fields.join(", ")
        : "This workflow takes no inputs.",
    );
  // Parse commands first. Values can only fill their designated text field.
  return steps.map(({ field, ...step }) => {
    if (field) step.text = inputs[field];
    if (
      ["click", "wait for", "wait gone", "expect"].includes(step.action) &&
      step.text != null &&
      (!step.text.trim() || step.text.length > 96)
    )
      throw Error("Expected a control name up to 96 characters.");
    return step;
  });
}

// Check during a pause as well as at its boundaries. Keep the original
// deadline so checking a slower desktop doesn't extend every interval.
async function pause(ms, signal, check) {
  const until = performance.now() + ms;
  for (let left = ms; left > 0; left = until - performance.now()) {
    await timers.setTimeout(Math.min(left, 50), undefined, { signal });
    await check();
  }
}

const goneTimeout = "Couldn’t confirm that the control disappeared.";
const stateRoles = new Set(["checkbox", "switch", "radio", "tab", "menuitem"]);
const sameFrame = (a, b) =>
  b && ["x", "y", "width", "height"].every((k) => a[k] === b[k]);
const stateItem = (items, step) => {
  if (step.condition || (step.action === "click" && step.text))
    return findLabel(items, { label: step.text });
  if (step.action.includes("click") && step.x != null)
    return hit(items, step.x, step.y);
};

// A momentary keypress can start and finish between polls. Keep the original
// counts (or X11's idle-history boundary), never a fresh baseline after a wait.
function watchInput(guard) {
  const start = guard.hands();
  const counts = ["clicks", "strokes"];
  const counted = counts.every(
    (k) => Number.isSafeInteger(start[k]) && start[k] >= 0,
  );
  const stop = () => {
    throw Error("Paused · You took control");
  };
  return async (allow) => {
    if (counted) {
      const now = guard.hands();
      if (
        !counts.every(
          (k) =>
            Number.isSafeInteger(now[k]) &&
            now[k] - start[k] === (allow?.[k] ?? 0),
        )
      )
        stop();
      if (allow) for (const k of counts) start[k] = now[k];
    } else if ((await guard.untouched(start.at)) !== true) stop();
  };
}

// Race read-only I/O, never input. A helper that is slow or never replies cannot
// extend the deadline, block Stop or hide takeover. Discard its eventual result.
async function checkedRead(read, until, signal, check) {
  const finished = new AbortController();
  const watching = AbortSignal.any([signal, finished.signal]);
  let inCheck;
  const checkOnce = () =>
    (inCheck ??= Promise.resolve()
      .then(check)
      .finally(() => {
        inCheck = null;
      }));
  function fresh() {
    signal.throwIfAborted();
    if (performance.now() >= until) throw Error(goneTimeout);
  }
  fresh();
  const takeover = async () => {
    for (;;) {
      await timers.setTimeout(50, undefined, { signal: watching });
      await checkOnce();
    }
  };
  try {
    return await Promise.race([
      takeover(),
      timers
        .setTimeout(until - performance.now(), undefined, { signal: watching })
        .then(() => {
          throw Error(goneTimeout);
        }),
      (async () => {
        const result = await read(watching);
        watching.throwIfAborted();
        fresh();
        if (inCheck) await inCheck;
        watching.throwIfAborted();
        await checkOnce();
        fresh();
        return result;
      })(),
    ]);
  } finally {
    finished.abort();
  }
}

// A renamed control is not gone; a new one with the same label is not the
// control we saw. Don't give a button priority over a list item as findLabel does.
function goneObservation(items, step, original) {
  const sameName = items.filter((item) => item.name === step.text);
  const state = observeGone(!!original, sameName.length);
  const item = sameName[0];
  const byId =
    original &&
    items.find(
      (other) => other.target.control.id === original.target.control.id,
    );
  if (
    state === "ambiguous" ||
    (original && (item !== byId || (item && item.role !== original.role)))
  )
    throw Error("The workflow target changed.");
  return { state, item };
}

// The desktop executor owns the input lock and the cursor baseline. It calls
// this resolver immediately before each step. Only concrete actions leave it.
async function replay(steps, { guard, run }) {
  const { signal } = guard;
  let expectedWindow;
  let expectedFrame;
  let checkInput;
  let pending = [];
  const hasGone = (required) =>
    required.some(({ step }) => step.action === "wait gone");
  async function completeWindow(
    window,
    check,
    until = performance.now() + 4000,
    frame = expectedFrame,
    stateSteps = [],
    required = pending,
  ) {
    const read = (strict) =>
      checkedRead(
        () => guard.controlSnapshot({ named: true, strict }),
        until,
        signal,
        check,
      );
    const snapshot = await read(true);
    if (!snapshot)
      throw Error("Couldn’t check all controls in the active window.");
    if (
      (window && window !== snapshot.window) ||
      (frame && !sameFrame(frame, snapshot.frame))
    )
      throw Error("The active window changed.");
    // A complete AX walk deliberately reads no values. Ask for a state only
    // through the existing named scan, then bind it to another complete walk.
    const missing = new Map();
    for (const step of stateSteps) {
      const item = stateItem(snapshot.items, step);
      if (
        item &&
        stateRoles.has(item.role) &&
        typeof item.target.control.state !== "boolean"
      )
        missing.set(item, step);
    }
    if (!missing.size) return snapshot;
    for (const step of stateSteps) {
      if (step.condition && !required.some((p) => p.step === step) && !stateItem(snapshot.items, step)) return snapshot;
    }
    const paired = async (strict) => {
      const scan = await read(strict);
      if (
        scan?.window !== snapshot.window ||
        !sameFrame(snapshot.frame, scan.frame)
      )
        throw Error("The active window changed.");
      return scan;
    };
    // An ordinary walk cannot prove absence. None of these observations may
    // contradict a previous disappearance, even if the control vanishes again.
    const absent = (scan) => {
      for (const { step, original } of required)
        if (
          step.action === "wait gone" &&
          scan.items.some(
            (item) =>
              item.name === step.text ||
              item.target.control.id === original.target.control.id,
          )
        )
          throw Error("The workflow target changed.");
    };
    absent(snapshot);
    const named = await paired(false);
    absent(named);
    const latest = await paired(true);
    const same = (a, b) =>
      b &&
      !b.target.at &&
      b.target.control.name === a.name &&
      ["id", "name", "role", "x", "y", "width", "height", "pointer"].every(
        (k) => a.target.control[k] === b.target.control[k],
      );
    const states = new Map();
    for (const [original, step] of missing) {
      const candidate = stateItem(named.items, step);
      const final = stateItem(latest.items, step);
      const id = original.target.control.id;
      if (
        !same(original, candidate) ||
        !same(original, final) ||
        named.items.filter((item) => item.target.control.id === id).length !==
          1 ||
        typeof candidate.target.control.state !== "boolean" ||
        (typeof final.target.control.state === "boolean" &&
          final.target.control.state !== candidate.target.control.state)
      )
        throw Error("The workflow target changed.");
      const state = candidate.target.control.state;
      const target = {
        ...final.target,
        control: { ...final.target.control, state },
      };
      const checked = { ...final, target };
      await confirm(checked, check, until);
      states.set(final, checked);
    }
    return {
      ...latest,
      items: latest.items.map((item) => states.get(item) ?? item),
    };
  }
  function sameWindow(items) {
    if (
      expectedWindow &&
      items.some((item) => item.target.window !== expectedWindow)
    )
      throw Error("The active window changed.");
  }
  function satisfied(item, condition) {
    const state = item.target.control.state;
    return matchesState(
      item.role,
      conditionLabel(condition),
      typeof state === "boolean" ? state : undefined,
    );
  }
  async function confirm(item, check, until) {
    signal.throwIfAborted();
    const read = () => guard.access.run("matches", item.target);
    if (
      (until === undefined
        ? await read()
        : await checkedRead(read, until, signal, check)) !== true
    )
      throw Error("The workflow target changed.");
    signal.throwIfAborted();
    if (until === undefined) await check(); // checkedRead includes the final takeover check.
    signal.throwIfAborted();
  }
  async function waitGone(step, check) {
    const until = performance.now() + 4000;
    let seen;
    for (;;) {
      const { items, window, frame } = await completeWindow(
        expectedWindow,
        check,
        until,
        expectedFrame,
        pending.map((p) => p.step),
      );
      expectedWindow ??= window;
      expectedFrame ??= frame;
      requireConditions(items, pending);
      const { state, item } = goneObservation(items, step, seen);
      if (state === "gone") {
        pending.push({ step, original: seen });
        return;
      }
      if (state === "seen") {
        await confirm(item, check, until);
        seen ??= item;
      }
      await checkedRead(
        (signal) => timers.setTimeout(150, undefined, { signal }),
        until,
        signal,
        check,
      );
    }
  }
  // Bind a condition to the original control, not just its label. A moving
  // tab can still be the right one. A new tab named the same is a new target.
  function requireConditions(items, required) {
    const states = [];
    for (const { step, original } of required) {
      if (step.action === "wait gone") {
        if (goneObservation(items, step, original).state !== "gone")
          throw Error("The workflow target changed.");
        continue;
      }
      const item = findLabel(items, { label: step.text });
      if (
        !item ||
        item.target.window !== original.target.window ||
        item.target.control.id !== original.target.control.id ||
        item.role !== original.role ||
        (step.condition
          ? !satisfied(item, step.condition)
          : hit(items, original.x, original.y) !== item)
      )
        throw Error("The workflow target changed.");
      if (step.condition) states.push(item);
    }
    return states;
  }
  await run(steps, async (step, checkDesktop) => {
    signal.throwIfAborted();
    if (step.action === "wait gone") checkInput ??= watchInput(guard);
    const watching = checkInput;
    const check = watching
      ? async () => {
          await checkDesktop();
          await watching();
          signal.throwIfAborted();
        }
      : checkDesktop;
    if (step.action === "wait") {
      await pause(400, signal, check);
      return;
    }
    if (step.action === "wait gone") return waitGone(step, check);
    const waiting = step.action === "wait for";
    const named = step.action === "click" && step.text;
    if (waiting || step.action === "expect") {
      const until = performance.now() + 4000;
      for (;;) {
        const strict = hasGone(pending);
        const snapshot =
          strict &&
          (await completeWindow(expectedWindow, check, until, expectedFrame, [
            step,
            ...pending.map((p) => p.step),
          ]));
        const items = snapshot
          ? snapshot.items
          : await guard.map({ named: true });
        signal.throwIfAborted();
        if (!strict) await check();
        signal.throwIfAborted();
        if (snapshot) expectedWindow ??= snapshot.window;
        else if (step.condition) {
          // A window can be identifiable before its controls have loaded.
          const window = items[0]?.target.window || (await guard.looked);
          signal.throwIfAborted();
          if (window && expectedWindow && window !== expectedWindow)
            throw Error("The active window changed.");
          expectedWindow ||= window;
        }
        sameWindow(items);
        requireConditions(items, pending);
        const item = findLabel(items, { label: step.text });
        if (item && (!step.condition || satisfied(item, step.condition))) {
          await confirm(item, check, strict ? until : undefined);
          expectedWindow ??= item.target.window;
          if (step.condition) pending.push({ step, original: item });
          return;
        }
        if (!waiting || performance.now() >= until)
          throw Error("Expected one matching control in the active window.");
        await pause(150, signal, check);
      }
    }
    if (step.action === "label") return step;
    const frame = await guard.read();
    signal.throwIfAborted();
    if (!frame) throw Error("No current screen. Paused.");
    guard.saw?.(frame);
    const strict = hasGone(pending);
    const until = strict ? performance.now() + 4000 : undefined;
    const stateSteps = [step, ...pending.map((p) => p.step)];
    const snapshot =
      strict &&
      (await completeWindow(
        expectedWindow,
        check,
        until,
        expectedFrame,
        stateSteps,
      ));
    await guard.observe(frame, false, {
      named: !!named || pending.length > 0,
      snapshot,
    });
    signal.throwIfAborted();
    if (named || expectedWindow) {
      const items = await guard.observation.map;
      signal.throwIfAborted();
      sameWindow(items);
      if (expectedWindow && !snapshot && !items.length)
        throw Error("The active window changed.");
      const window = expectedWindow;
      const pinnedFrame = expectedFrame;
      expectedWindow = undefined;
      expectedFrame = undefined;
      const required = pending;
      pending = [];
      checkInput = undefined;
      requireConditions(items, required);
      let item;
      if (named) {
        item = findLabel(items, { label: step.text });
        if (!item || hit(items, item.x, item.y) !== item)
          throw Error("Expected one matching control in the active window.");
        await confirm(item, check, until);
        required.push({ step, original: item });
      }
      if (required.length) {
        // A person can spend time reading an approval. Keep a read-only
        // check for the Guard to repeat after that question, before input.
        const observation = guard.observation;
        const recheck = async () => {
          signal.throwIfAborted();
          if (guard.observation !== observation)
            throw Error("The workflow target changed.");
          const until = strict ? performance.now() + 4000 : undefined;
          const current = strict
            ? (
                await completeWindow(
                  window,
                  check,
                  until,
                  pinnedFrame,
                  stateSteps,
                  required,
                )
              ).items
            : await guard.map({ named: true });
          signal.throwIfAborted();
          if (!strict) await check();
          signal.throwIfAborted();
          // A snapshot establishes uniqueness. The helper must still be
          // able to confirm the state on each of those live controls.
          for (const control of requireConditions(current, required))
            await confirm(control, check, until);
          if (guard.observation !== observation)
            throw Error("The workflow target changed.");
        };
        observation.recheckConditions = recheck;
        if (strict) {
          observation.beforeInput = recheck;
          observation.waitInput = watching;
          observation.waitWindowFrame = { ...pinnedFrame };
        }
      }
      if (item) return { action: "click", x: item.x, y: item.y };
    }
    return step;
  });
  signal.throwIfAborted();
  return guard.unverified
    ? "Couldn’t confirm the result. Workflow paused."
    : "Workflow complete";
}

async function workflow(text, options) {
  const { directory, voice } = options;
  if (learningCommand(text))
    throw Error("Type workflow learning commands in the bar.");
  const raw = request(text);
  const line = voice ? cleanTranscript(raw) : raw;
  const command = withoutTrailingPunctuation(line).trimEnd();
  // A submitted draft is only ever a save. A changed verb must not run,
  // delete or list anything, even if another workflow has that name.
  if (options.draft && !/^save\s+workflow\s+/i.test(line))
    throw Error("Check the workflow name and arguments.");
  const file = path.join(directory, "workflows.json");
  const read = () =>
    fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  const original = read();
  const workflows = original === null ? {} : json(original);
  if (!workflows || typeof workflows !== "object" || Array.isArray(workflows))
    throw Error("Check the saved workflows.");
  if (/^list\s+workflows(?:,?\s+please)?$/i.test(command))
    return Object.keys(workflows).sort().join(", ") || "No saved workflows";
  // Parse literal values first. Only retry a bare name, and never turn
  // an incomplete "with..." argument into part of the workflow name.
  const match =
    /^(save|delete|run)\s+workflow\s+([a-z][a-z0-9 -]*?)(?: (?:with (.+)|([\[{].*)))?$/i.exec(
      line,
    ) ||
    (!/\swith(?:\s|$)/i.test(command) &&
      /^(run|delete)\s+workflow\s+([a-z][a-z0-9 -]*?)(?:\s*,\s*please)?$/i.exec(
        command,
      ));
  if (!match) throw Error("Check the workflow name and arguments.");
  const [, operation, words, single, argument] = match;
  const verb = operation.toLowerCase();
  if (voice && verb !== "run")
    throw Error("Type changes to saved workflows in the bar.");
  const named = (text) => text.trim().toLowerCase().replace(/\s+/g, "-");
  let name = named(words);
  // "Please" can be the end of a saved name. If it isn't, it's politeness.
  // Deleting has no undo, so there it counts as that only after a comma.
  if (verb === "run" && !Object.hasOwn(workflows, name))
    name = named(words.replace(/\s+please\s*$/i, ""));
  if (!/^[a-z][a-z0-9-]{0,47}$/.test(name))
    throw Error("Use a short workflow name with letters, numbers or hyphens.");
  const exists = Object.hasOwn(workflows, name);
  const persist = (lines) => {
    const save = () => {
      if (read() !== original)
        throw Error("Paused · The target changed. Ask again.");
      saveFile(file, JSON.stringify(workflows));
    };
    return options.write
      ? options.write({ action: verb + " workflow", name, lines }, save)
      : save();
  };
  if (verb === "save") {
    if (exists) throw Error("This workflow already exists.");
    const lines = json(argument);
    const { fields, usesStates } = compile(lines, true);
    // An older workflow could already have a literal label such as
    // "Selected photos". Never reinterpret it, even after a restart.
    workflows[name] = usesStates ? { version: 2, steps: lines } : lines;
    await persist(lines);
    const title = [name, ...fields].join(" · ");
    return options.tr
      ? options.tr("Saved {workflow}", { workflow: title })
      : "Saved " + title;
  }
  if (!exists) throw Error("Workflow not found.");
  if (verb === "delete") {
    if (single || argument) throw Error("Specify only a workflow name.");
    delete workflows[name];
    await persist();
    return "Deleted " + name;
  }
  const saved = workflows[name];
  const template =
    saved?.version === 2 ? compile(saved.steps, true) : compile(saved, false);
  return replay(bind(template, argument, single), options);
}

module.exports = { conditionLabel, isWorkflow, managesWorkflows, workflow };
