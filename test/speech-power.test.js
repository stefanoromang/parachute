const test = require("node:test");
const assert = require("node:assert/strict");
const { pcmPower } = require("../app/rust-core");
const { isLoud, Speech } = require("../app/speech");

// The original Node calculation is the reference for the Rust port.
function nodePower(data, ceiling = Infinity) {
  let sum = 0;
  for (let i = 0; i < data.length; i += 2)
    sum += Math.min(data.readInt16LE(i) ** 2, ceiling);
  return sum / (data.length / 2);
}

test("PCM power matches Node for clipped peaks, offset slices and whole phrases", () => {
  const peaks = Buffer.from([0, 0, 128, 255, 127, 255, 255, 2, 1]).subarray(1);
  const phrase = Buffer.alloc(96002, Buffer.from([0x7c, 0x01])); // 380
  assert.equal(isLoud(phrase), false);
  phrase.writeInt16LE(-381, phrase.length - 2);
  assert.equal(isLoud(phrase), true);
  phrase.writeInt16LE(0, 0);
  assert.equal(isLoud(phrase), false);
  const learnedCap = 4437 ** 2 * 1.7 ** 2 * 16;
  for (const data of [Buffer.alloc(0), peaks, phrase]) {
    for (const cap of [Infinity, 380 ** 2 * 16, learnedCap, 12.25, 0])
      assert.equal(pcmPower(data, cap), nodePower(data, cap));
  }
  assert.equal(isLoud(Buffer.alloc(0)), false);
  for (const odd of [Buffer.alloc(1), phrase.subarray(1)])
    assert.throws(() => isLoud(odd), RangeError);
});

test("local speech starts only above the capped onset limit and keeps the original samples", () => {
  for (const rate of [16000, 24000]) {
    let starts = 0;
    let clip;
    const speech = new Speech(
      () => starts++,
      (audio) => {
        clip = Buffer.from(audio.split(",")[1], "base64").subarray(44);
      },
      undefined,
      rate,
    );
    speech.useLocalTranscription(async () => "");
    const quiet = Buffer.alloc(rate / 25);
    const impact = Buffer.from(quiet);
    // One sixteenth of a frame at the peak cap gives exactly the onset limit.
    const edge = impact.length / 16;
    impact.fill(Buffer.from([0, 128]), 0, edge);
    const above = Buffer.from(impact);
    above.writeInt16LE(32767, edge);
    const push = (block, count) => {
      for (let i = 0; i < count; i++) speech.push(block);
    };
    push(impact, 4);
    push(above, 3);
    speech.push(above.subarray(1));
    speech.push(Buffer.alloc(0));
    assert.equal(starts, 0);
    speech.push(above);
    assert.equal(starts, 1);
    push(quiet, 59);
    assert.equal(clip, undefined);
    speech.push(quiet);
    assert.deepEqual(
      clip,
      Buffer.concat([
        Buffer.alloc(4 * impact.length, impact),
        Buffer.alloc(4 * above.length, above),
        Buffer.alloc(60 * quiet.length),
      ]),
    );
  }
});
