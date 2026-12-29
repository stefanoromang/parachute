"""Optional offline smoke: installed Playwright Chromium + PyMuPDF; no Electron or app profile."""

import csv
import re
import subprocess
import tempfile
from pathlib import Path

import fitz
from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]
NODE = """
const fs = require('node:fs'), path = require('node:path');
const { Activity } = require('./app/activity');
const { ActivityFiles, reportHtml } = require('./app/activity-files');
const [dir, op] = process.argv.slice(1), now = Date.UTC(2026, 0, 1);
const log = new Activity(dir, () => true, () => now);
async function run() {
  if (op === 'html') {
    const outcomes = ['Sent', 'Declined', 'Stopped', 'Unconfirmed'];
    const rows = Array.from({length:200}, (_, i) => ({timestamp:now-i*60_000,
      category:i%2 ? 'Browser' : 'Desktop', action:i%2 ? 'Type text' : 'Scroll',
      outcome:outcomes[i%4], reviewed:i%3===0}));
    fs.writeFileSync(path.join(dir, 'activity.json'), JSON.stringify(rows));
    process.stdout.write(reportHtml(log.list(), 'en', new Date(now)));
    return;
  }
  const files = new ActivityFiles(log, {
    destination: () => ({canceled:false, filePath:path.join(dir,'saved.'+op)}),
    print: () => fs.readFileSync(path.join(dir,'chromium.pdf')),
  });
  require('node:assert/strict').equal(await files.request(op), 'saved');
}
run().finally(() => log.close());
"""


def run():
    with tempfile.TemporaryDirectory(prefix="activity-print-") as directory:
        def node(command):
            return subprocess.check_output(["node", "-e", NODE, directory, command], cwd=ROOT)

        html = node("html").decode()
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True, args=["--use-mock-keychain", "--password-store=basic", "--disable-background-networking"])
            context = browser.new_context(offline=True, java_script_enabled=False)
            page = context.new_page()
            page.set_content(html, wait_until="load")
            page.pdf(path=Path(directory, "chromium.pdf"), format="A4", print_background=True, tagged=True)
            print("Chromium", browser.version)
            browser.close()
        node("pdf")  # Through the real pre-save check, not just Chromium's own output.
        node("csv")
        with Path(directory, "saved.csv").open(encoding="utf8", newline="") as csv_file:
            rows = list(csv.DictReader(csv_file))
        with fitz.open(Path(directory, "saved.pdf")) as pdf:
            assert not pdf.is_repaired and pdf.page_count > 1 and pdf[0].get_images()
            found = []
            for page in pdf:
                lines = page.get_text().splitlines()
                for pos, line in enumerate(lines):
                    if re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z", line):
                        found.append(lines[pos:pos + 5])
            expected = [[r["timestamp_utc"], r["category"], r["action"], r["outcome"],
                         "Review shown" if r["reviewed"] == "true" else "No review"] for r in rows]
            assert len(rows) == 200 and found == expected, "PDF content differs from exported rows"
            print(f"{pdf.page_count} pages; all {len(rows)} rows match the CSV in order; no repair needed.")


if __name__ == "__main__":
    run()
