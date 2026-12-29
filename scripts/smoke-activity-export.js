const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Activity } = require("../app/activity");
const { nativeActivityFiles } = require("../app/activity-files");

module.exports = async function smokeActivityExport(bar, profile) {
  const dir = fs.mkdtempSync(path.join(profile, "activity-export-"));
  const pdf = path.join(dir, "report.pdf");
  const csv = path.join(dir, "report.csv");
  let now = Date.UTC(2026, 0, 1);
  const log = new Activity(
    dir,
    () => true,
    () => now,
  );
  const files = nativeActivityFiles(
    log,
    () => bar,
    () => "en",
  );
  const { destination, confirmClear } = files;
  try {
    // Replace only this adapter’s dialog choices; keep Electron’s hidden print window.
    let canceled = true;
    files.destination = (format) => ({
      canceled,
      filePath: format === "pdf" ? pdf : csv,
    });
    files.confirmClear = () => ({ response: 1 });
    await log.track("Desktop", "scroll", null, () => {});
    now += 1000;
    await log.track(
      "Browser",
      "open",
      null,
      () => {},
      () => "Completed",
    );

    fs.writeFileSync(pdf, "previous export");
    assert.equal(await files.request("pdf"), "cancelled");
    assert.equal(fs.readFileSync(pdf, "utf8"), "previous export");
    canceled = false;
    assert.equal(await files.request("pdf"), "saved");
    assert.equal(await files.request("csv"), "saved");
    assert.equal(await files.request("clear"), "cleared");
    assert.deepEqual(log.list(), []);

    const document = fs.readFileSync(pdf, "latin1");
    assert.ok(document.startsWith("%PDF-"), "Missing PDF header");
    assert.ok(/\/Type\s*\/Page\b/.test(document), "Missing PDF page");
    assert.ok(document.trimEnd().endsWith("%%EOF"), "Incomplete PDF");
    assert.equal(
      fs.readFileSync(csv, "utf8"),
      "timestamp_utc,category,action,outcome,reviewed\r\n" +
        "2026-01-01T00:00:01.000Z,Browser,Open,Completed,false\r\n" +
        "2026-01-01T00:00:00.000Z,Desktop,Scroll,Sent,false\r\n",
    );
    console.log("Native Activity PDF, CSV, cancellation and Clear passed");
  } finally {
    Object.assign(files, { destination, confirmClear });
    log.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
};
