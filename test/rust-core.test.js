const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  guideAllows,
  matchesState,
  observeGone,
  visionSettled,
  agendaStep,
} = require("../app/rust-core");

test("the shipped Rust implementation is portable and imports no host capabilities", () => {
  const compiled = new WebAssembly.Module(
    fs.readFileSync(path.join(__dirname, "../app/rust/parachute-core.wasm")),
  );
  assert.deepEqual(WebAssembly.Module.imports(compiled), []);
  const api = new WebAssembly.Instance(compiled).exports;
  assert.equal(api.core_version(), 1);
  assert.equal(api.guide_action(1025), 0);
  assert.equal(api.gone_observation(2, 0), 3);
});

test("Guide checks actual action names and Rust workflow predicates reject unknown control states", () => {
  for (const name of ["expect", "wait gone", "zoom"])
    assert.equal(guideAllows(name), true);
  for (const name of [null, 42, "click", "wait gone\0click", "x".repeat(1025)])
    assert.equal(guideAllows(name), false);
  assert.equal(matchesState("checkbox", "Checked", true), true);
  for (const state of [false, undefined, null, 1])
    assert.equal(matchesState("checkbox", "Checked", state), false);
  assert.equal(matchesState("tab", "Checked", true), false);
  assert.equal(matchesState("checkbox\0Checked", "", true), false);
  assert.deepEqual(
    [
      observeGone(false, 0),
      observeGone(false, 1),
      observeGone(true, 0),
      observeGone(true, 2),
    ],
    ["waiting", "seen", "gone", "ambiguous"],
  );
  assert.equal(observeGone(true, 2 ** 32), "ambiguous");
  assert.equal(observeGone("true", 0), "ambiguous");
});

test("visual settling uses two exact BGRA thumbnails and never certifies missing pixels", () => {
  const still = Buffer.alloc(96 * 54 * 4);
  assert.equal(visionSettled(still, still), true);
  assert.equal(visionSettled(still, Buffer.alloc(still.length, 255)), false);
  assert.equal(visionSettled(still, still.subarray(1)), false);
  assert.equal(visionSettled(null, null), false);
});

test("suspended request IDs must be valid before crossing the Wasm boundary", () => {
  let stack = 0;
  for (const id of [8, 7, 6, 5, 4, 3, 2, 1]) stack = agendaStep(stack, 1, id);
  assert.equal(stack, 0x87654321);
  assert.equal(agendaStep(stack, 3), 1);
  assert.equal(agendaStep(agendaStep(stack, 2), 3), 2);
  for (const id of [-1, Math.PI, 2 ** 32 + 1, "1"])
    assert.equal(agendaStep(0, 1, id), 0xffffffff);
});
