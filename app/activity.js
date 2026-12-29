const fs = require("node:fs");
const path = require("node:path");
const { AsyncLocalStorage } = require("node:async_hooks");
const { saveFile } = require("./save-file");

const day = 86_400_000;
const limit = 200;
const bytes = 64 * 1024;
const unavailable = "Activity is unavailable.";
const actions = {
  box: "Draw a box",
  click: "Click",
  close: "Close",
  copy_region: "Copy image",
  double_click: "Double-click",
  group: "Action group",
  label: "Point out",
  line: "Underline",
  move: "Move pointer",
  open: "Open",
  press: "Press keys",
  record: "Record screen",
  right_click: "Right-click",
  run: "Run workflow",
  scroll: "Scroll",
  select: "Choose option",
  type: "Type text",
  wait: "Wait",
};
const labels = new Set(Object.values(actions));
const categories = new Set(["Desktop", "Browser", "Workflow"]);
const outcomes = new Set([
  "Completed",
  "Sent",
  "Unconfirmed",
  "Declined",
  "Stopped",
  "Timed out",
  "Cancelled",
  "Paused",
  "Not completed",
  "No change",
]);
const reviews = new AsyncLocalStorage();
const currentReview = () => reviews.getStore();

function batchOutcome(guard, fallback = "Sent") {
  if (
    guard.unverified ||
    guard.unverifiedClick ||
    guard.unverifiedLaunch ||
    guard.uncertain ||
    guard.unmeasured ||
    guard.lost
  )
    return "Unconfirmed";
  if (guard.skipped || guard.unfinished) return "Paused";
  return fallback;
}

function failure(error) {
  if (error?.code === "unconfirmed") return "Unconfirmed";
  if (
    error?.code === "cancelled" ||
    error?.name === "AbortError" ||
    ["Cancelled", "Action cancelled"].includes(error?.message)
  )
    return "Cancelled";
  if (error?.code === "changed" || error?.message?.startsWith?.("Paused · "))
    return "Paused";
  return "Not completed";
}

function observedOutcome(review, signal, error, failed, success) {
  if (signal?.aborted || review.end === "stop") return "Stopped";
  if (review.end === "no") return "Declined";
  if (review.end === "timeout") return "Timed out";
  return failed ? failure(error) : success();
}

// Reconstruct each row. Even a hand-edited file cannot introduce another
// column, an unbounded string, an executable CSV cell or a future timestamp.
function shape(rows, now) {
  if (!Array.isArray(rows)) throw Error(unavailable);
  const fresh = [];
  for (const r of rows) {
    if (
      !r ||
      !Number.isSafeInteger(r.timestamp) ||
      r.timestamp <= now - 30 * day ||
      r.timestamp > now ||
      !categories.has(r.category) ||
      !labels.has(r.action) ||
      !outcomes.has(r.outcome) ||
      typeof r.reviewed !== "boolean"
    )
      continue;
    const { timestamp, category, action, outcome, reviewed } = r;
    fresh.push({ timestamp, category, action, outcome, reviewed });
  }
  return fresh.sort((a, b) => b.timestamp - a.timestamp).slice(0, limit);
}

function read(file) {
  let fd;
  try {
    if (!fs.lstatSync(file).isFile()) throw Error(unavailable);
    const flags = fs.constants;
    fd = fs.openSync(
      file,
      flags.O_RDONLY | flags.O_NOFOLLOW | flags.O_NONBLOCK,
    );
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > bytes) throw Error(unavailable);
    // Bound the actual read too: the file can grow after the size check.
    const data = Buffer.alloc(stat.size + 1);
    let used = 0,
      n;
    while (
      used < data.length &&
      (n = fs.readSync(fd, data, used, data.length - used))
    )
      used += n;
    if (used !== stat.size) throw Error(unavailable);
    return data.toString("utf8", 0, used);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw Error(unavailable);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

class Activity {
  constructor(directory, enabled, now = Date.now) {
    this.file = path.join(directory, "activity.json");
    this.enabled = enabled;
    this.now = now;
    this.generation = 0;
    this.missed = false;
    this.sweep(true);
  }
  // A clear or a consent change invalidates even a delayed completion or export.
  invalidate() {
    this.generation++;
  }
  close() {
    this.invalidate();
    this.closed = true;
    clearTimeout(this.timer);
  }
  schedule(ms) {
    clearTimeout(this.timer);
    if (!this.closed && ms !== undefined) {
      this.timer = setTimeout(
        () => this.sweep(this.tempCleanupNeeded),
        Math.max(1, Math.min(day, ms)),
      );
      this.timer.unref?.();
    }
  }
  // The single-instance main process is the only writer. Keep the entire
  // bounded read/replace synchronous; a clear cannot race an append.
  update(add) {
    try {
      const raw = read(this.file);
      const now = this.now();
      const rows = shape(raw === null ? [] : JSON.parse(raw), now);
      if (add) rows.unshift(add);
      rows.splice(limit);
      if (rows.length) {
        const data = JSON.stringify(rows);
        if (data !== raw) saveFile(this.file, data);
      } else if (raw !== null) fs.unlinkSync(this.file);
      this.schedule(
        rows.length ? rows.at(-1).timestamp + 30 * day - now : undefined,
      );
      return rows;
    } catch {
      this.schedule(60 * 60_000);
      throw Error(unavailable);
    }
  }
  list() {
    return this.update();
  }
  removeTemps() {
    // Only abandoned saveFile replacements: never another preference or export.
    const dir = fs.opendirSync(path.dirname(this.file));
    try {
      let entry;
      while ((entry = dir.readSync())) {
        if (
          entry.isFile() &&
          /^activity\.json\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
            entry.name,
          )
        )
          fs.unlinkSync(path.join(dir.path, entry.name));
      }
    } finally {
      dir.closeSync();
    }
  }
  sweep(cleanTemps = false) {
    if (this.closed) return;
    try {
      if (cleanTemps) {
        this.tempCleanupNeeded = true;
        this.removeTemps();
        this.tempCleanupNeeded = false;
      }
      // A corrupt document has no usable timestamps. Once the entire
      // regular file is older than retention, none of it needs to survive.
      const stat = fs.lstatSync(this.file, { throwIfNoEntry: false });
      if (stat?.isFile() && stat.mtimeMs <= this.now() - 30 * day)
        fs.unlinkSync(this.file);
      this.list();
    } catch {
      this.schedule(60 * 60_000);
    }
  }
  clear() {
    this.invalidate();
    try {
      this.removeTemps();
      fs.rmSync(this.file, { force: true });
      this.missed = false;
      this.schedule();
    } catch {
      throw Error(unavailable);
    }
  }
  track(category, action, signal, run, success = () => "Sent") {
    if (
      this.closed ||
      this.enabled() !== true ||
      !categories.has(category) ||
      typeof action !== "string" ||
      !Object.hasOwn(actions, action)
    )
      return run();
    const generation = this.generation;
    const review = { visible: false, end: "" };
    return reviews.run(review, async () => {
      let error,
        failed = false;
      try {
        return await run();
      } catch (e) {
        failed = true;
        error = e;
        throw e;
      } finally {
        if (generation === this.generation && this.enabled() === true) {
          try {
            const outcome = observedOutcome(
              review,
              signal,
              error,
              failed,
              success,
            );
            if (outcomes.has(outcome))
              this.update({
                timestamp: this.now(),
                category,
                action: actions[action],
                outcome,
                reviewed: review.visible,
              });
          } catch {
            // Never turn a disk failure into a failed desktop task or retry.
            this.missed = true;
          }
        }
      }
    });
  }
}
module.exports = { Activity, currentReview, batchOutcome };
