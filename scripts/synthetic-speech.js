const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { tmpdir } = require("node:os");

function speech(rate, prompt, voice) {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "parachute-speech-"));
  try {
    const raw = path.join(dir, "voice.aiff"),
      wav = path.join(dir, "voice.wav");
    const options = {
      timeout: 10000,
      killSignal: "SIGKILL",
      env: { PATH: "/usr/bin:/bin", TMPDIR: dir },
    };
    execFileSync(
      "/usr/bin/say",
      [...(voice ? ["-v", voice] : []), "-o", raw, prompt],
      options,
    );
    execFileSync(
      "/usr/bin/afconvert",
      [raw, "-f", "WAVE", "-d", "LEI16@" + rate, "-c", "1", wav],
      options,
    );
    const bytes = fs.readFileSync(wav);
    if (
      bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WAVE"
    ) {
      for (let at = 12; at + 8 <= bytes.length;) {
        const size = bytes.readUInt32LE(at + 4);
        const end = at + 8 + size;
        if (end > bytes.length) break;
        if (bytes.toString("ascii", at, at + 4) === "data")
          return bytes.subarray(at + 8, end);
        at = end + (size % 2);
      }
    }
    throw Error("afconvert produced no complete WAVE data chunk");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
module.exports = speech;
