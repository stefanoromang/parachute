const { maxSteps } = require("./commands");

const modes = ["guide", "dry-run", "drive"];
const validMode = (value) => modes.includes(value);
// Old installations have no setting. A damaged explicit value is not consent.
const controlMode = (value) =>
  value === undefined ? "drive" : validMode(value) ? value : "guide";
const increasesControl = (from, to) => modes.indexOf(to) > modes.indexOf(from);
const guideNotice = "Switch to Drive to do this.";
const readOnly = ({ action }) =>
  [
    "label",
    "box",
    "line",
    "wait",
    "expect",
    "wait for",
    "numbers",
    "hide numbers",
    "zoom",
  ].includes(action);

function checkMode(mode, steps) {
  if (!Array.isArray(steps) || !steps.length || steps.length > maxSteps)
    throw Error(`Expected 1–${maxSteps} actions`);
  if (mode === "guide" && !steps.every(readOnly)) throw Error(guideNotice);
}

// The owner supplies the target-specific checks. A decision never leaves this
// call as a reusable grant. Re-read the mode after every asynchronous boundary.
async function enforceMode(steps, run, { mode, signal, bind, ask, check }) {
  const original = mode();
  checkMode(original, steps);
  const current = () => {
    signal.throwIfAborted();
    if (mode() !== original) throw Error("Cancelled");
    check?.();
  };
  current();
  if (original !== "dry-run") return run(steps);
  // Keep native-reference step identity, which the Guard checks by identity.
  const batch = Object.freeze(steps.map((step) => Object.freeze(step)));
  const verify = await bind?.(batch);
  current();
  const decision = await ask(batch);
  current();
  if (!decision) throw Error("Preview cancelled.");
  const target = verify && (await verify(decision));
  current();
  return run(batch, target);
}

module.exports = {
  validMode,
  controlMode,
  increasesControl,
  guideNotice,
  checkMode,
  enforceMode,
};
