// The voice shape: a mountain ridge that rises with the real microphone level.
const hash = (n) => {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
};
const noise = (x) => {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return hash(i) * (1 - u) + hash(i + 1) * u;
};
function ridge(x, seed) {
  let value = 0;
  let size = 0.56;
  let rate = 1;
  for (let octave = 0; octave < 6; octave++) {
    value +=
      size * (1 - Math.abs(2 * noise(x * rate + seed + octave * 17) - 1));
    size *= 0.46;
    rate *= 2.07;
  }
  return value;
}
function drawWave(canvas, level, time) {
  const ratio = Math.min(2, devicePixelRatio) || 1;
  const { clientWidth: width, clientHeight: height } = canvas;
  if (!width) return;
  if (canvas.width !== Math.round(width * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const context = canvas.getContext("2d");
  const style = getComputedStyle(canvas);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  const base = height - 1.5;
  for (const [name, alpha, pace, stretch] of [
    ["--color-ice", 0.35, 1.7, 1.12],
    ["--color-text", 0.95, 1, 0.85],
  ]) {
    context.beginPath();
    context.moveTo(0, base);
    for (let x = 0; x <= width; x += 2) {
      const edge = Math.sin((Math.PI * x) / width);
      const peak = ridge((x / width) * 4.5 + time / (900 * pace), 5 + pace * 9);
      context.lineTo(
        x,
        base - edge * (2 + peak * (4 + level * 19) * (height / 26)) * stretch,
      );
    }
    context.lineTo(width, base);
    context.closePath();
    context.globalAlpha = alpha;
    context.fillStyle = style.getPropertyValue(name);
    context.fill();
  }
  context.globalAlpha = 1;
}
// The local preload combines the saved choice with the OS preference. A
// document opened without it still respects the computer's setting.
const motionPaused = () => {
  const motion = document.documentElement.dataset.motion;
  return motion
    ? motion === "reduced"
    : matchMedia("(prefers-reduced-motion: reduce)").matches;
};

// Draws only while the canvas is active. Levels arrive with the audio.
class Wave {
  constructor(canvas) {
    this.canvas = canvas;
    this.level = this.target = 0;
    this.paint = (time = performance.now()) => {
      this.frame = null;
      if (this.still) {
        this.level = this.target;
        drawWave(this.canvas, this.level, 0);
      } else {
        this.level += (this.target - this.level) * 0.22;
        drawWave(this.canvas, this.level, time);
        this.frame = requestAnimationFrame(this.paint);
      }
    };
    this.changed = () => {
      cancelAnimationFrame(this.frame);
      this.still = motionPaused();
      this.paint();
    };
  }
  set(level) {
    this.target = Math.max(0, Math.min(1, level));
    if (this.active && this.still) this.paint();
  }
  start() {
    if (this.active) return;
    this.active = true;
    document.addEventListener("motionchange", this.changed);
    this.changed();
  }
  stop() {
    if (this.active) document.removeEventListener("motionchange", this.changed);
    this.active = false;
    cancelAnimationFrame(this.frame);
    this.frame = null;
    this.level = this.target = 0;
  }
}
// A view can start between samples of a larger buffer. Only its own complete
// PCM16 samples belong to the microphone block.
function measureAudio(bytes) {
  const view = ArrayBuffer.isView(bytes)
    ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : new DataView(bytes);
  const count = Math.floor(view.byteLength / 2);
  let power = 0;
  for (let i = 0; i < count; i++) power += view.getInt16(2 * i, true) ** 2;
  const mean = count ? power / count : 0;
  // Speech sits between about -50 and -15 dB. Map that range to the ridge.
  const db = 10 * Math.log10(mean / 2 ** 30 + 1e-9);
  return { mean, level: Math.max(0, Math.min(1, (db + 52) / 36)) };
}
function loudness(bytes) {
  return measureAudio(bytes).level;
}
if (typeof module !== "undefined")
  module.exports = { loudness, measureAudio, ridge };
