const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { EventEmitter } = require("node:events");
const vm = require("node:vm");

// Real isolated preload, renderer scripts, canvas geometry and frame handlers.
// Only Electron, the OS preference, the clock and the drawing surface are fakes.
function renderer() {
  const ipc = new EventEmitter();
  const reduce = Object.assign(new EventTarget(), { matches: false });
  const document = Object.assign(new EventTarget(), {
    documentElement: { dataset: {} },
    createElement: () => canvas(),
  });
  const frames = new Map();
  let sequence = 0,
    time = 0;
  const points = [];
  const pen = new Proxy(
    { lineTo: (x, y) => points.push([x, y]) },
    {
      get: (ctx, key) => ctx[key] ?? (() => ({ addColorStop() {} })),
    },
  );
  const canvas = () => ({
    clientWidth: 104,
    clientHeight: 26,
    getContext: () => pen,
  });
  const shared = {
    document,
    Event,
    matchMedia: (query) =>
      query.includes("motion") ? reduce : new EventTarget(),
  };
  ipc.sendSync = () => ({ appearance: "system", pauseMotion: false });
  const source = (name) =>
    readFileSync(require.resolve("../app/" + name), "utf8");
  vm.runInNewContext(source("appearance-preload"), {
    ...shared,
    process: { isMainFrame: true },
    require: () => ({ ipcRenderer: ipc }),
  });
  const context = vm.createContext({
    ...shared,
    canvas,
    devicePixelRatio: 1,
    performance: { now: () => time },
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    requestAnimationFrame(fn) {
      frames.set(++sequence, fn);
      return sequence;
    },
    cancelAnimationFrame: (id) => frames.delete(id),
  });
  const run = (js) => vm.runInContext(js, context);
  for (const file of ["wave", "sky"]) run(source(file));
  return {
    run,
    frames,
    points,
    tick() {
      time += 80;
      for (const [id, fn] of [...frames]) if (frames.delete(id)) fn(time);
    },
    os(value) {
      reduce.matches = value;
      reduce.dispatchEvent(new Event("change"));
    },
    manual(pauseMotion) {
      ipc.emit("appearance:changed", {}, { appearance: "system", pauseMotion });
    },
  };
}

test("the live setup sky lands at the chosen step, stops scheduling, then resumes without replaying the climb", () => {
  const r = renderer();
  const sky = r.run("new Sky(canvas())");
  sky.climb(1);
  r.tick();
  assert.ok(sky.height > 0 && sky.height < 1);
  r.points.length = 0;
  r.manual(true);
  r.tick();
  assert.equal(sky.height, 1);
  assert.ok(r.points.length, "the final landscape was drawn");
  assert.equal(r.frames.size, 0);
  sky.climb(0.24);
  r.tick();
  assert.equal(sky.height, 0.24);
  r.os(true);
  r.manual(false);
  assert.equal(r.frames.size, 0);
  r.os(false);
  r.tick();
  assert.equal(sky.height, 0.24);
  assert.equal(r.frames.size, 1, "exactly one ambient loop resumes");
});

test("the listening ridge holds its position without idle frames but still draws each real level", () => {
  const r = renderer();
  const wave = r.run("new Wave(canvas())");
  wave.start();
  wave.set(0.4);
  r.tick();
  assert.ok(r.points.length);
  r.manual(true);
  r.tick();
  assert.equal(r.frames.size, 0);
  const shape = (level) => {
    r.points.length = 0;
    wave.set(level);
    r.tick();
    return r.points.slice();
  };
  const loud = shape(1),
    quiet = shape(0);
  assert.ok(quiet.length && loud.length);
  assert.notDeepEqual(
    loud,
    quiet,
    "the microphone still changes the ridge height",
  );
  assert.deepEqual(shape(1), loud, "the ridge does not travel with time");
  r.os(true);
  r.manual(false);
  assert.equal(r.frames.size, 0);
  r.os(false);
  assert.equal(r.frames.size, 1);
  wave.stop();
  r.manual(true);
  r.manual(false);
  assert.equal(
    r.frames.size,
    0,
    "a preference change can't restart a stopped wave",
  );
});
