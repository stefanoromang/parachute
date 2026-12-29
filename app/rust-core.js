// Only the local main process and CLI load this import-free, bundled Rust module.
// Do not expose the instance, memory or a transport to any renderer or provider.
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { isUint8Array } = require("node:util/types");

let core;
function load() {
  if (core) return core;
  const bytes = readFileSync(join(__dirname, "rust", "parachute-core.wasm"));
  const compiled = new WebAssembly.Module(bytes);
  if (WebAssembly.Module.imports(compiled).length !== 0)
    throw Error("Unexpected Rust core imports.");
  const exports = new WebAssembly.Instance(compiled).exports;
  if (exports.core_version() !== 1 || exports.frame_bytes() !== 96 * 54 * 4)
    throw Error("Incompatible Parachute Rust core.");
  core = exports;
  return core;
}

function withText(text, read) {
  if (
    typeof text !== "string" ||
    !text ||
    text.length > 1024 ||
    !text.isWellFormed()
  )
    return 0;
  const length = Buffer.byteLength(text);
  if (length > 1024) return 0;
  const api = load();
  const scratch = Buffer.from(api.memory.buffer, api.text_buffer(), length);
  try {
    scratch.write(text, "utf8");
    return read(api, length);
  } finally {
    scratch.fill(0);
  }
}

function guideAllows(action) {
  return withText(action, (api, length) => api.guide_action(length)) === 1;
}

const shortcutLanguages = ["auto", "fr", "ro", "ru", "ar", "id"];
function extraShortcut(text, language) {
  const lang = shortcutLanguages.indexOf(language);
  if (lang === -1) return 0;
  return withText(text, (api, length) => api.local_shortcut(lang, length));
}

function matchesState(role, expected, state) {
  if (
    typeof role !== "string" ||
    typeof expected !== "string" ||
    typeof state !== "boolean" ||
    role.length > 16 ||
    expected.length > 16 ||
    role.includes("\0") ||
    expected.includes("\0")
  )
    return false;
  return (
    withText(role + "\0" + expected, (api, length) =>
      api.control_state(length, Number(state)),
    ) === 1
  );
}

const transitions = ["waiting", "seen", "gone", "ambiguous"];
function observeGone(seen, count) {
  if (
    typeof seen !== "boolean" ||
    !Number.isSafeInteger(count) ||
    count < 0 ||
    count > 512
  )
    return "ambiguous";
  return (
    transitions[load().gone_observation(Number(seen), count)] ?? "ambiguous"
  );
}

function agendaStep(state, op, id = 0) {
  if (
    ![state, op, id].every(
      (value) => Number.isInteger(value) && value >= 0 && value <= 0xffffffff,
    )
  )
    return 0xffffffff;
  return load().agenda_step(state, op, id) >>> 0;
}

function visionSettled(before, after) {
  const size = 96 * 54 * 4;
  if (
    !isUint8Array(before) ||
    !isUint8Array(after) ||
    before.byteLength !== size ||
    after.byteLength !== size
  )
    return false;
  const api = load();
  const frames = new Uint8Array(
    api.memory.buffer,
    api.frame_buffers(),
    size * 2,
  );
  try {
    frames.set(before);
    frames.set(after, size);
    return api.frames_settled() === 1;
  } finally {
    frames.fill(0);
  }
}

// The normal input is one 20 ms PCM block; tests and file-based speech checks also
// meter longer buffers. Keep only one bounded chunk in Wasm and divide once.
function pcmPower(data, ceiling = Infinity) {
  if (!isUint8Array(data)) throw new TypeError("Expected PCM16 bytes.");
  if (data.byteLength % 2) throw new RangeError("Incomplete PCM16 sample.");
  if (!data.byteLength) return NaN;
  const api = load();
  const capacity = api.frame_bytes() * 2;
  const scratch = new Uint8Array(
    api.memory.buffer,
    api.frame_buffers(),
    Math.min(capacity, data.byteLength),
  );
  let sum = 0;
  try {
    for (let offset = 0; offset < data.byteLength; offset += capacity) {
      const chunk =
        offset === 0 && data.byteLength <= capacity
          ? data
          : data.subarray(offset, offset + capacity);
      scratch.set(chunk);
      sum += api.pcm_power_sum(chunk.byteLength, ceiling);
    }
  } finally {
    scratch.fill(0);
  }
  return sum / (data.byteLength / 2);
}

module.exports = {
  guideAllows,
  extraShortcut,
  matchesState,
  observeGone,
  visionSettled,
  agendaStep,
  pcmPower,
};
