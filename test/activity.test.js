const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { setOption } = require("../app/options");

const day = 86_400_000;
const start = Date.UTC(2026, 0, 1);
function fixture(t) {
  const { Activity } = require("../app/activity");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parachute-activity-"));
  const file = path.join(dir, "activity.json");
  const state = { on: false, now: start };
  const log = new Activity(
    dir,
    () => state.on,
    () => state.now,
  );
  t.after(() => {
    log.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { log, state, file, dir };
}

test("only a real boolean enables collection; the default creates no file", async (t) => {
  for (const value of ["true", 1, null, {}])
    assert.throws(() => setOption({}, "activityHistory", value));
  assert.equal(setOption({}, "activityHistory", true).activityHistory, true);
  const { log, file, state } = fixture(t);
  for (const value of [false, undefined, "true"]) {
    state.on = value;
    await log.track("Desktop", "type", new AbortController().signal, () => 7);
    assert.deepEqual(log.list(), []);
    assert.equal(fs.existsSync(file), false);
  }
});

test("only closed fields survive the disk, restart and export boundary", async (t) => {
  const { log, file, state } = fixture(t);
  state.on = true;
  const sensitive =
    "a private window / personal-file / https://example.invalid";
  assert.equal(
    await log.track(
      "Browser",
      "type",
      null,
      () => sensitive,
      () => "Completed",
    ),
    sensitive,
  );
  const record = {
    timestamp: start,
    category: "Browser",
    action: "Type text",
    outcome: "Completed",
    reviewed: false,
  };
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), [record]);
  await log.track("Desktop", sensitive, null, () => sensitive);
  await log.track(sensitive, "type", null, () => sensitive);
  await log.track(
    "Browser",
    "click",
    null,
    () => sensitive,
    () => sensitive,
  );
  assert.deepEqual(log.list(), [record]);
  fs.writeFileSync(
    file,
    JSON.stringify([
      { ...record, url: sensitive, name: sensitive, frame: sensitive },
      { ...record, timestamp: start + 70 * day },
      { ...record, timestamp: start - 30 * day },
      { ...record, reviewed: sensitive },
      { ...record, action: sensitive },
      { ...record, outcome: sensitive },
      null,
    ]),
  );
  assert.deepEqual(log.list(), [record]);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), [record]);
  if (process.platform !== "win32")
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test("idle expiry and clearing remove on-disk records even after recording is switched off", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { log, state, file, dir } = fixture(t);
  state.on = true;
  await log.track("Desktop", "scroll", null, () => true);
  state.on = false;
  state.now += 30 * day;
  t.mock.timers.tick(day);
  assert.equal(fs.existsSync(file), false, "no UI open or new action");
  const orphan = `${file}.${randomUUID()}`;
  fs.writeFileSync(orphan, "orphaned atomic write");
  const keep = path.join(dir, "notes.txt");
  fs.writeFileSync(keep, "unrelated");
  log.sweep(true);
  assert.equal(fs.existsSync(orphan), false);
  assert.equal(fs.readFileSync(keep, "utf8"), "unrelated");
});

test("overlapping completions retain separate reviews; clear and a changed opt-in invalidate old attempts", async (t) => {
  const { currentReview } = require("../app/activity");
  const { log, state } = fixture(t);
  state.on = true;
  const waiting = Promise.withResolvers();
  const first = log.track("Desktop", "click", null, async () => {
    const review = currentReview();
    review.visible = true;
    await waiting.promise;
    review.end = "no";
    throw Error("Action cancelled");
  });
  await log.track(
    "Workflow",
    "run",
    null,
    () => true,
    () => "Unconfirmed",
  );
  waiting.resolve();
  await assert.rejects(first, /Action cancelled/);
  assert.deepEqual(
    log
      .list()
      .map(({ category, outcome, reviewed }) => [category, outcome, reviewed]),
    [
      ["Desktop", "Declined", true],
      ["Workflow", "Unconfirmed", false],
    ],
  );
  for (const invalidate of [() => log.clear(), () => log.invalidate()]) {
    const next = Promise.withResolvers();
    const late = log.track("Desktop", "type", null, () => next.promise);
    invalidate();
    next.resolve("private");
    assert.equal(await late, "private");
    assert.deepEqual(log.list(), []);
  }
});

test("no desktop or workflow guard uncertainty becomes a successful entry", () => {
  const { batchOutcome } = require("../app/activity");
  for (const fallback of ["Completed", "Sent"]) {
    for (const key of [
      "unverified",
      "unverifiedClick",
      "unverifiedLaunch",
      "uncertain",
      "unmeasured",
      "lost",
    ])
      assert.equal(batchOutcome({ [key]: true }, fallback), "Unconfirmed");
    for (const key of ["unfinished", "skipped"])
      assert.equal(batchOutcome({ [key]: true }, fallback), "Paused");
    assert.equal(batchOutcome({}, fallback), fallback);
  }
});

test("an unchanged but unreadable regular file expires even when idle; an unrelated symlink target is never read or deleted", (t) => {
  const { log, state, file, dir } = fixture(t);
  fs.writeFileSync(file, "damaged sample");
  const aMonthAgo = (state.now - 31 * day) / 1000;
  fs.utimesSync(file, aMonthAgo, aMonthAgo);
  log.sweep();
  assert.equal(fs.existsSync(file), false);
  if (process.platform === "win32") return; // Creating a symlink may require administrator rights.
  const unrelated = path.join(dir, "other");
  fs.writeFileSync(unrelated, "unrelated");
  fs.symlinkSync(unrelated, file);
  assert.throws(() => log.list(), { message: "Activity is unavailable." });
  log.clear();
  assert.equal(fs.readFileSync(unrelated, "utf8"), "unrelated");
});

test("a bad, oversized or unreadable activity file cannot interrupt a task or expose its contents", async (t) => {
  const { log, state, file } = fixture(t);
  state.on = true;
  for (const content of ["private/path", " ".repeat(65_537), '{"private":1}']) {
    fs.writeFileSync(file, content);
    assert.equal(await log.track("Desktop", "type", null, () => 42), 42);
    assert.throws(() => log.list(), { message: "Activity is unavailable." });
    assert.equal(log.missed, true);
    log.clear();
    assert.deepEqual(log.list(), []);
  }
  fs.mkdirSync(file);
  const original = Error("original task failed");
  await assert.rejects(
    log.track("Desktop", "click", null, () => {
      throw original;
    }),
    (e) => e === original,
  );
  assert.throws(() => log.clear(), { message: "Activity is unavailable." });
  assert.ok(fs.statSync(file).isDirectory());
});

test("the newest 200 records survive and a failed save never replaces the last good file", async (t) => {
  const { log, state, file } = fixture(t);
  state.on = true;
  const base = {
    timestamp: start,
    category: "Desktop",
    action: "Scroll",
    outcome: "Sent",
    reviewed: false,
  };
  fs.writeFileSync(
    file,
    JSON.stringify(
      Array.from({ length: 240 }, (_, i) => ({
        ...base,
        timestamp: start - i,
      })),
    ),
  );
  await log.track("Desktop", "type", null, () => true);
  const rows = log.list();
  assert.equal(rows.length, 200);
  assert.equal(rows[0].action, "Type text");
  assert.equal(rows.at(-1).timestamp, start - 198);
  const before = fs.readFileSync(file, "utf8");
  t.mock.method(fs, "renameSync", () => {
    throw Error("private/path");
  });
  assert.equal(await log.track("Browser", "open", null, () => true), true);
  assert.equal(fs.readFileSync(file, "utf8"), before);
  assert.equal(log.missed, true);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["activity.json"]);
});

test("Save accepts only a format, uses the native choice, and never starts on Cancel or concurrent requests", async (t) => {
  const { ActivityFiles } = require("../app/activity-files");
  const { log, state, dir } = fixture(t);
  state.on = true;
  await log.track("Desktop", "scroll", null, () => "private draft");
  const chosen = path.join(dir, "chosen.csv");
  let choice = Promise.withResolvers(),
    calls = 0;
  const files = new ActivityFiles(log, {
    destination: async (format) => {
      calls++;
      assert.equal(format, "csv");
      return choice.promise;
    },
    confirmClear: () => assert.fail(),
    print: () => assert.fail(),
  });
  for (const op of [
    "/tmp/example.pdf",
    { op: "csv", destination: chosen },
    "PDF",
    null,
    ["csv"],
  ])
    await assert.rejects(files.request(op), /Activity is unavailable/);
  assert.equal(calls, 0);
  const cancel = files.request("csv");
  await assert.rejects(files.request("csv"), /Activity is unavailable/);
  choice.resolve({ canceled: true, filePath: chosen });
  assert.equal(await cancel, "cancelled");
  assert.equal(fs.existsSync(chosen), false);
  choice = Promise.withResolvers();
  const saved = files.request("csv");
  choice.resolve({ canceled: false, filePath: chosen });
  assert.equal(await saved, "saved");
  assert.equal(
    fs.readFileSync(chosen, "utf8"),
    "timestamp_utc,category,action,outcome,reviewed\r\n2026-01-01T00:00:00.000Z,Desktop,Scroll,Sent,false\r\n",
  );
  fs.unlinkSync(chosen);
  choice = Promise.withResolvers();
  const stale = files.request("csv");
  log.clear();
  choice.resolve({ canceled: false, filePath: chosen });
  assert.equal(await stale, "cancelled");
  assert.equal(fs.existsSync(chosen), false);
});

test("native Clear defaults to keeping; an export never overwrites an app file or nonmatching extension", async (t) => {
  const { ActivityFiles } = require("../app/activity-files");
  const { log, state, file, dir } = fixture(t);
  state.on = true;
  await log.track("Browser", "click", null, () => true);
  let response = 0,
    destination = file;
  const files = new ActivityFiles(log, {
    confirmClear: () => ({ response }),
    destination: () => ({ canceled: false, filePath: destination }),
    print: assert.fail,
  });
  assert.equal(await files.request("clear"), "cancelled");
  assert.equal(log.list().length, 1);
  for (destination of [
    file,
    path.join(dir, "private.js"),
    path.join(dir, "bad.csv:notes.csv"),
    "relative.csv",
  ])
    await assert.rejects(files.request("csv"), /Couldn’t save the export/);
  response = 1;
  assert.equal(await files.request("clear"), "cleared");
  assert.deepEqual(log.list(), []);
});

// Minimal conventional PDF with two synthetic rows. Object byte offsets and
// the stream length are real, not just header/trailer markers.
function samplePdf({
  count = 1,
  contents = 4,
  stream = "BT /F1 12 Tf 40 760 Td (Desktop - Scroll - Sent) Tj 0 -18 Td (Browser - Click - Declined) Tj ET",
} = {}) {
  let doc = "%PDF-1.4\n";
  const offsets = [];
  for (const body of [
    "<</Type /Catalog /Pages 2 0 R>>",
    `<</Type /Pages /Count ${count} /Kids [3 0 R]>>`,
    `<</Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources <</Font <</F1 5 0 R>>>> /Contents ${contents} 0 R>>`,
    `<</Length ${stream.length}>> stream\n${stream}\nendstream`,
    "<</Type /Font /Subtype /Type1 /BaseFont /Helvetica>>",
  ]) {
    offsets.push(doc.length);
    doc += `${offsets.length} 0 obj\n${body}\nendobj\n`;
  }
  const xref = doc.length;
  doc += `xref\n0 6\n0000000000 65535 f \n${offsets.map((n) => String(n).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<</Size 6 /Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(doc);
}

test("bad print output never replaces an existing PDF; a complete multirow PDF does", async (t) => {
  const { ActivityFiles } = require("../app/activity-files");
  const { log, state, dir } = fixture(t);
  state.on = true;
  await log.track("Desktop", "scroll", null, () => true);
  await log.track(
    "Browser",
    "click",
    null,
    () => true,
    () => "Declined",
  );
  const pathOut = path.join(dir, "existing.pdf"),
    original = Buffer.from("previous file — keep this exact content");
  fs.writeFileSync(pathOut, original);
  const good = samplePdf(),
    text = good.toString();
  const damaged = [
    ["header only", Buffer.from("%PDF-1.7\nfixture")],
    ["truncated EOF", good.subarray(0, -5)],
    ["unsupported header", Buffer.from(text.replace("%PDF-1.4", "%PDF-xyz"))],
    [
      "xref offset points at header",
      Buffer.from(text.replace(/startxref\n\d+/, "startxref\n0")),
    ],
    [
      "truncated xref table",
      Buffer.from(text.replace(/\d{10} 00000 n \ntrailer/, "trailer")),
    ],
    [
      "bad catalog reference",
      Buffer.from(text.replace("/Root 1 0 R", "/Root 5 0 R")),
    ],
    ["page tree without pages", samplePdf({ count: 0 })],
    ["page points at a font instead of contents", samplePdf({ contents: 5 })],
    ["empty content stream", samplePdf({ stream: "" })],
    [
      "truncated stream with intact xref",
      Buffer.from(text.replace("\nendstream\n", "\nendstreaX\n")),
    ],
    ["oversized", Buffer.alloc(8 * 1024 * 1024 + 1)],
  ];
  let output;
  const files = new ActivityFiles(log, {
    destination: () => ({ canceled: false, filePath: pathOut }),
    print: (rows) => {
      assert.equal(rows.length, 2);
      return output;
    },
  });
  for (const [name, bytes] of damaged) {
    output = bytes;
    await assert.rejects(
      files.request("pdf"),
      /Couldn’t save the export/,
      name,
    );
    assert.ok(fs.readFileSync(pathOut).equals(original), name);
  }
  output = good;
  assert.equal(await files.request("pdf"), "saved");
  assert.ok(fs.readFileSync(pathOut).equals(good));
});

test("PDF is based on fixed, escaped, reshaped rows with a bundled logo, and invalidation during printing writes nothing", async (t) => {
  const { ActivityFiles, reportHtml } = require("../app/activity-files");
  const { log, state, file, dir } = fixture(t);
  state.on = true;
  await log.track("Browser", "type", null, () => "private typed contents");
  const rows = log.list();
  fs.writeFileSync(
    file,
    JSON.stringify([
      { ...rows[0], secret: "sensitive draft" },
      { ...rows[0], action: "=sensitive()" },
    ]),
  );
  const output = path.join(dir, "sample.pdf");
  const printed = Promise.withResolvers(),
    started = Promise.withResolvers();
  let value,
    fresh = true;
  const files = new ActivityFiles(log, {
    confirmClear: assert.fail,
    destination: () => ({ canceled: false, filePath: output }),
    print: async (safeRows) => {
      value = reportHtml(safeRows, "ko", new Date(start));
      started.resolve();
      return printed.promise;
    },
    current: () => fresh,
  });
  const writing = files.request("pdf");
  await started.promise;
  assert.match(value, /Content-Security-Policy/);
  assert.match(value, /data:image\/png;base64,/);
  assert.match(value, /2026-01-01T00:00:00.000Z/);
  assert.match(value, /[가-힣]/);
  assert.doesNotMatch(value, /sensitive|private typed|<script\b|src="https?:/i);
  fresh = false;
  printed.resolve(samplePdf());
  assert.equal(await writing, "cancelled");
  assert.equal(fs.existsSync(output), false);
  fresh = true;
  assert.equal(await files.request("pdf"), "saved");
  assert.deepEqual(fs.readFileSync(output), samplePdf());
});

test("the native adapter parents its dialogs, isolates PDF printing and saves only the five CSV fields as JSON or Markdown", async (t) => {
  const { nativeActivityFiles } = require("../app/activity-files");
  const { log, state, dir } = fixture(t);
  state.on = true;
  await log.track("Desktop", "scroll", null, () => true);
  const out = fs.mkdtempSync(dir + "-exports-");
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  let ext = "pdf",
    name = "PDF";
  const parent = {},
    target = () => path.join(out, "safe." + ext),
    calls = [];
  const sentinels = { destroyed: 0 };
  const id = require.resolve("electron"),
    original = require.cache[id];
  t.after(() =>
    original ? (require.cache[id] = original) : delete require.cache[id],
  );
  require.cache[id] = {
    loaded: true,
    exports: {
      dialog: {
        showMessageBox: (owner, opts) => {
          assert.equal(owner, parent);
          assert.equal(opts.defaultId, 0);
          assert.equal(opts.cancelId, 0);
          assert.deepEqual(opts.buttons, ["Keep activity", "Clear activity"]);
          calls.push("clear");
          return { response: 0 };
        },
        showSaveDialog: (owner, opts) => {
          assert.equal(owner, parent);
          assert.equal(opts.title, "Export " + name);
          assert.deepEqual(opts.filters, [{ name, extensions: [ext] }]);
          assert.equal(opts.defaultPath, "Parachute-activity." + ext);
          calls.push("save");
          return { filePath: target(), canceled: false };
        },
      },
      BrowserWindow: class {
        constructor(options) {
          assert.equal(options.show, false);
          assert.deepEqual(
            [
              options.webPreferences.nodeIntegration,
              options.webPreferences.javascript,
              options.webPreferences.sandbox,
              options.webPreferences.contextIsolation,
              options.webPreferences.preload,
            ],
            [false, false, true, true, undefined],
          );
          this.webContents = {
            setWindowOpenHandler: (fn) => assert.equal(fn().action, "deny"),
            on() {},
            printToPDF: async (o) => {
              assert.ok(o.generateTaggedPDF);
              calls.push("print");
              return samplePdf();
            },
          };
        }
        async loadURL(url) {
          assert.ok(url.startsWith("data:text/html;charset=utf-8,"));
          assert.match(decodeURIComponent(url), /img-src data:/);
          calls.push("local page");
        }
        isDestroyed() {
          return !!sentinels.destroyed;
        }
        destroy() {
          sentinels.destroyed++;
        }
      },
    },
  };
  const files = nativeActivityFiles(
    log,
    () => parent,
    () => "en",
    () => true,
    (format) => calls.push(format),
  );
  assert.equal(await files.request("clear"), "cancelled");
  assert.equal(log.list().length, 1);
  assert.equal(await files.request("pdf"), "saved");
  assert.deepEqual(calls, ["clear", "save", "pdf", "local page", "print"]);
  assert.equal(sentinels.destroyed, 1);
  assert.deepEqual(fs.readFileSync(target()), samplePdf());

  const [first] = log.list();
  const second = {
    ...first,
    timestamp: start - 1000,
    category: "Browser",
    action: "Click",
    reviewed: true,
  };
  const source = JSON.stringify([
    second,
    { ...first, prompt: "private fixture", args: { x: 24 } },
    { ...first, action: "<tag>" },
    { ...first, outcome: "=1+2" },
  ]);
  const read = (ext) => fs.readFileSync(path.join(out, "safe." + ext), "utf8");
  for ([ext, name] of [
    ["csv", "CSV"],
    ["json", "JSON"],
    ["md", "Markdown"],
  ]) {
    fs.writeFileSync(log.file, source);
    calls.length = 0;
    assert.equal(await files.request(ext), "saved");
    assert.deepEqual(calls, ["save", ext], "no print window or clear dialog");
    assert.deepEqual(log.list(), [first, second]);
  }
  const doc = JSON.parse(read("json"));
  assert.deepEqual(Object.keys(doc), ["version", "entries"]);
  assert.equal(doc.version, 1);
  const [header, ...lines] = read("csv").trimEnd().split("\r\n");
  for (const row of doc.entries) {
    assert.equal(Object.keys(row).join(","), header);
    assert.equal(typeof row.reviewed, "boolean");
  }
  assert.deepEqual(
    doc.entries.map((row) => Object.values(row).join(",")),
    lines,
  );
  assert.equal(
    read("md"),
    "| Time (UTC) | Category | Action | Outcome | Reviewed |\n" +
      "| --- | --- | --- | --- | --- |\n" +
      "| 2026-01-01T00:00:00.000Z | Desktop | Scroll | Sent | false |\n" +
      "| 2025-12-31T23:59:59.000Z | Browser | Click | Sent | true |\n",
  );
});

test("JSON and Markdown never replace profile data or a previous export on a rejected or failed save", async (t) => {
  const { ActivityFiles } = require("../app/activity-files");
  const { log, state, dir, file } = fixture(t);
  state.on = true;
  await log.track("Desktop", "scroll", null, () => true);
  const history = fs.readFileSync(file);
  const out = fs.mkdtempSync(dir + "-exports-");
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  let filePath,
    canceled = false;
  const files = new ActivityFiles(log, {
    destination: () => ({ filePath, canceled }),
  });
  const alias = path.join(out, "profile-alias");
  fs.symlinkSync(dir, alias, process.platform === "win32" ? "junction" : "dir");
  for (const ext of ["json", "md"]) {
    for (filePath of [
      file,
      path.join(dir, "preferences." + ext),
      path.join(alias, "settings." + ext),
      "relative." + ext,
      path.join(out, "wrong.txt"),
      path.join(out, "bad:part." + ext),
    ])
      await assert.rejects(files.request(ext), {
        message: "Couldn’t save the export.",
      });
    filePath = path.join(out, "saved." + ext);
    canceled = true;
    fs.writeFileSync(filePath, "original");
    assert.equal(await files.request(ext), "cancelled");
    assert.equal(fs.readFileSync(filePath, "utf8"), "original");
    canceled = false;
    const rename = t.mock.method(fs, "renameSync", () => {
      throw Error("private fixture");
    });
    await assert.rejects(files.request(ext), {
      message: "Couldn’t save the export.",
    });
    rename.mock.restore();
    assert.equal(fs.readFileSync(filePath, "utf8"), "original");
    assert.deepEqual(fs.readFileSync(file), history);
  }
  assert.deepEqual(fs.readdirSync(out).sort(), [
    "profile-alias",
    "saved.json",
    "saved.md",
  ]);
});

test("timeline saves recheck the log and the current session after the dialog", async (t) => {
  const { ActivityFiles } = require("../app/activity-files");
  const { log, state, file, dir } = fixture(t);
  const out = fs.mkdtempSync(dir + "-exports-");
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  let change,
    current = true;
  const files = new ActivityFiles(log, {
    current: () => current,
    destination: (ext) => {
      change();
      return { canceled: false, filePath: path.join(out, "save." + ext) };
    },
  });
  state.on = true;
  for (const ext of ["json", "md"]) {
    for (const [status, alter] of [
      ["empty", () => fs.unlinkSync(file)],
      ["empty", () => (state.now += 30 * day)],
      ["cancelled", () => log.clear()],
      ["cancelled", () => log.invalidate()],
      ["cancelled", () => (current = false)],
      ["error", () => fs.writeFileSync(file, "invalid sample")],
    ]) {
      current = true;
      await log.track("Desktop", "scroll", null, () => true);
      change = alter;
      if (status === "error")
        await assert.rejects(files.request(ext), {
          message: "Couldn’t save the export.",
        });
      else assert.equal(await files.request(ext), status);
      log.clear();
    }
  }
  assert.deepEqual(fs.readdirSync(out), []);
});
