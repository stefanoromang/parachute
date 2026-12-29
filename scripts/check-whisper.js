// Run the real speech server from a build or an unpacked app. It transcribes a
// public recording and synthetic commands and never opens the microphone.
//   npm run test:whisper -- [path to the whisper folder]
const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { WhisperServer, programs } = require("../app/whisper");
const { transcribe, usePackagedWhisper } = require("../app/local-services");
const { spokenStop } = require("../app/languages");
const { wave } = require("../app/speech");
const spokenWorkflow = require("./spoken-workflow");

const sample = {
  // President Kennedy's inaugural address, from the pinned whisper.cpp source.
  // GitHub turns shared test machines away at times, so there are two hosts.
  urls: [
    "https://raw.githubusercontent.com/ggml-org/whisper.cpp/96ec4d9823e9d0211944172da35f9f29134af990/samples/jfk.wav",
    "https://cdn.jsdelivr.net/gh/ggml-org/whisper.cpp@96ec4d9823e9d0211944172da35f9f29134af990/samples/jfk.wav",
  ],
  sha256: "59dfb9a4acb36fe2a2affc14bacbee2920ff435cb13cc314a08c13f66ba7860e",
};
const folder = path.resolve(
  process.argv[2] ||
    path.join(
      __dirname,
      "../vendor/whisper",
      (process.platform === "win32" ? "win" : "mac") + "-" + process.arch,
    ),
);

// CI observations only. Never serialize a native error, argument, endpoint,
// recording or transcript into a hosted log. All stage names are fixed here.
const ci = process.env.GITHUB_ACTIONS === "true";
const intel =
  ci &&
  process.platform === "darwin" &&
  process.arch === "x64" &&
  process.env.RUNNER_OS === "macOS" &&
  process.env.RUNNER_ARCH === "X64" &&
  process.env.RUNNER_ENVIRONMENT === "github-hosted" &&
  process.env.GITHUB_REPOSITORY === "stefanoromang/parachute";
let stage = "recording";
function passed(name) {
  if (ci) console.log(`whisper.${name}=true`);
}
class CheckedWhisper extends WhisperServer {
  args(port, path) {
    const args = super.args(port, path);
    if (intel) {
      if (args.filter((arg) => arg === "--no-gpu").length !== 1) {
        stage = "cpu-policy";
        throw Error("Unexpected Intel speech launch policy.");
      }
      passed("cpu-policy");
    }
    return args;
  }
  async warm(url, options) {
    // Production calls warm only after parsing a successful health response.
    const startup = stage === "health";
    if (startup) {
      passed("health");
      stage = "warm";
    }
    await super.warm(url, options);
    if (startup) passed("warm");
  }
  async open(program) {
    if (stage === "warm") stage = "health"; // Before spawn, including a failed retry.
    return super.open(program);
  }
}

// Only the pinned bytes are ever used, whoever sends them.
async function recording() {
  for (let attempt = 1; ; attempt++)
    try {
      const res = await fetch(sample.urls[(attempt - 1) % 2]);
      assert.ok(res.ok, "The host of the recording answered " + res.status);
      const data = Buffer.from(await res.arrayBuffer());
      const digest = createHash("sha256").update(data).digest("hex");
      assert.equal(digest, sample.sha256);
      return data;
    } catch (error) {
      if (attempt === 4) throw error;
      await delay(attempt * 5000);
    }
}

// The language detector always reads the first window, even when the last
// window Whisper transcribed was somewhere else. In the pinned server a
// 100 ms duration leaves the spectrogram intact but skips transcription, so
// detection must encode from scratch. Use that as the reference on each CPU.
async function checkLanguages(url, stop, limit) {
  const report = readFileSync(
    path.join(__dirname, "../test/fixtures/daily-report.pcm"),
  );
  const long = Buffer.concat([report, Buffer.alloc(30 * 32000), stop]);
  async function odds(pcm, reduced, reference) {
    const form = new FormData();
    const wav = Buffer.from(wave(pcm, 16000).split(",")[1], "base64");
    form.append("file", new Blob([wav], { type: "audio/wav" }), "sample.wav");
    form.append("response_format", "verbose_json");
    form.append("language", "en");
    if (reduced) form.append("audio_ctx", "1024");
    if (reference) form.append("duration", "100");
    const res = await fetch(url + "/inference", {
      method: "POST",
      body: form,
      redirect: "error",
      signal: AbortSignal.timeout(limit),
    });
    assert.equal(res.status, 200);
    const { language_probabilities: result, segments } = await res.json();
    if (reference) assert.equal(segments.length, 0);
    assert(Object.keys(result).length > 0);
    return result;
  }
  for (const [pcm, reduced] of [
    [stop, true],
    [long, false],
    [report, false],
  ]) {
    const expected = await odds(pcm, reduced, true);
    assert.deepEqual(await odds(pcm, reduced, false), expected);
  }
}

// Whisper says how likely it is that nobody spoke. As published, the library
// reads that from what the request before left behind: a hum reported the
// figure of the words before it, and the words after it the figure of the hum.
// With our patch every clip has its own, whatever came before.
async function checkSilence(url, speech, limit) {
  const hum = Buffer.alloc(2 * 32000);
  for (let i = 0; i < hum.length / 2; i++)
    hum.writeInt16LE(
      Math.round(2000 * Math.sin((2 * Math.PI * 120 * i) / 16000)),
      i * 2,
    );
  // `languages` makes the server look at the clip a second time, which is
  // where the figure of the next request used to come from.
  async function silence(pcm, languages) {
    const form = new FormData();
    const wav = Buffer.from(wave(pcm, 16000).split(",")[1], "base64");
    form.append("file", new Blob([wav], { type: "audio/wav" }), "sample.wav");
    form.append("response_format", "verbose_json");
    form.append("language", "en");
    form.append("temperature", "0");
    form.append("no_speech_thold", "2");
    if (!languages) form.append("no_language_probabilities", "true");
    const res = await fetch(url + "/inference", {
      method: "POST",
      body: form,
      redirect: "error",
      signal: AbortSignal.timeout(limit),
    });
    assert.equal(res.status, 200);
    const { segments } = await res.json();
    assert.equal(typeof segments[0]?.no_speech_prob, "number");
    return segments[0].no_speech_prob;
  }
  await silence(speech, true);
  const afterSpeech = await silence(speech, false);
  const ofHum = await silence(hum, true);
  const afterHum = await silence(speech, false);
  assert.ok(
    Math.abs(afterHum - afterSpeech) < 0.01,
    `A hum before it changed the silence figure of speech from ${afterSpeech} to ${afterHum}`,
  );
  assert.ok(
    ofHum > afterSpeech + 0.3,
    `Silence figures: ${ofHum} for a hum and ${afterSpeech} for speech`,
  );
}

async function main() {
  const data = await recording();
  passed("recording"); // Includes the pinned digest, not just HTTP success.
  stage = "package-files";
  const clip = "data:audio/wav;base64," + data.toString("base64");
  const pcm = readFileSync(
    path.join(__dirname, "../test/fixtures/stop-listening.pcm"),
  );
  const stop = wave(pcm, 16000);
  const [first] = programs(process.platform);
  for (const program of programs(process.platform)) {
    stage = "package-files";
    const Server = ci ? CheckedWhisper : WhisperServer;
    const server = new Server(folder, { list: [program] });
    try {
      assert(server.available(), "Incomplete speech files in " + folder);
      passed("package-files");
      usePackagedWhisper(server);
      const { signal } = new AbortController();
      let start = performance.now();
      stage = "health";
      const url = await server.start();
      const startup = Math.round(performance.now() - start);
      // Anything that doesn't know the address must not reach the server.
      stage = "route-isolation";
      const root = new URL("/", url);
      for (const name of ["health", "inference", "load"])
        assert.equal((await fetch(new URL(name, root))).status, 404);
      passed("route-isolation");
      stage = "first-transcript";
      start = performance.now();
      const text = await transcribe(clip, fetch, signal, "en");
      const elapsed = Math.round(performance.now() - start);
      assert.match(text, /ask not what your country can do for you/i);
      passed("first-transcript");
      if (!ci)
        console.log(
          `${program} started in ${startup} ms and transcribed 11 s in ${elapsed} ms`,
        );
      stage = "remaining-checks";
      const child = server.child;
      child.kill();
      while (server.url) await delay(20);
      assert.match(await transcribe(clip, fetch, signal, "en"), /ask not/i);
      assert.notEqual(server.child.pid, child.pid);
      // These two ask whether the answer is right, not how soon it comes. The
      // program for old processors needs ten times as long as the other one,
      // and a request that is also asked for its languages reads the clip
      // twice. On a slow test machine that took over a minute.
      const limit = Math.max(60000, elapsed * 8);
      // Every program is built from the same patched source, so what the
      // patch reuses is compared once on each computer. The silence figure
      // is what people notice, and every program shows its own.
      if (program === first) await checkLanguages(server.url, pcm, limit);
      await checkSilence(server.url, pcm, limit);
      if (!ci)
        console.log(`${program} reports its own silence figure for every clip`);
      // Both commands fit Small's shorter window even on a busy machine.
      for (const slow of [false, true]) {
        const expected = server.smallModel ? "512" : slow ? "1024" : null;
        const read = (url, options) => {
          assert.equal(options.body.get("audio_ctx"), expected);
          return fetch(url, options);
        };
        usePackagedWhisper(server);
        server.inferenceMs = slow ? 15000 : 50;
        const words = await transcribe(stop, read, signal, "en");
        assert.ok(spokenStop(words), "Missed the spoken Stop command");
        if (!ci) console.log(`${program} recognized “${words}” as Stop`);
        server.inferenceMs = slow ? 15000 : 50;
        const command = await spokenWorkflow(server, (text) => text, read);
        if (!ci)
          console.log(`${program} recognized “${command}” as a local workflow`);
      }
    } finally {
      server.close();
    }
  }
  if (!ci) console.log("A stopped server restarts on the next request");

  // Simulate a crash. The parent gets no chance to clean up after itself.
  const parent = fork(__filename, [folder], {
    env: { ...process.env, PARACHUTE_WHISPER_PARENT: "1" },
  });
  const pid = await new Promise((resolve, reject) => {
    parent.once("message", resolve);
    parent.once("exit", () => reject(Error("The test app exited early.")));
  });
  parent.kill("SIGKILL");
  for (let wait = 0; alive(pid); wait++) {
    if (wait > 100) {
      process.kill(pid);
      throw Error("The speech server outlived Parachute.");
    }
    await delay(50);
  }
  if (ci) passed("remaining-checks");
  else console.log("The server exits when Parachute is force quit");
}
function alive(pid) {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}
async function parent() {
  stage = "remaining-checks";
  const server = new WhisperServer(folder);
  await server.start();
  process.send(server.child.pid);
  setInterval(() => {}, 1000);
}
(process.env.PARACHUTE_WHISPER_PARENT ? parent() : main()).catch((e) => {
  console.error(ci ? `whisper.${stage}=false` : e);
  process.exit(1);
});
