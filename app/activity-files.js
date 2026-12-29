const fs = require("node:fs");
const path = require("node:path");
const { translate } = require("./i18n");
const { saveFile } = require("./save-file");

const formats = { csv: "CSV", json: "JSON", md: "Markdown", pdf: "PDF" };
// Rows come only from Activity.list(), never from IPC. Its field alphabet
// has no delimiters, formula prefixes, markup, or free-form strings.
const exportRow = (r) => ({
  timestamp_utc: new Date(r.timestamp).toISOString(),
  category: r.category,
  action: r.action,
  outcome: r.outcome,
  reviewed: r.reviewed,
});
const cells = (r) => Object.values(exportRow(r));
const textExports = {
  csv: (rows) =>
    "timestamp_utc,category,action,outcome,reviewed\r\n" +
    rows.map((r) => cells(r).join(",") + "\r\n").join(""),
  json: (rows) =>
    JSON.stringify({ version: 1, entries: rows.map(exportRow) }, null, 2) +
    "\n",
  md: (rows) =>
    "| Time (UTC) | Category | Action | Outcome | Reviewed |\n" +
    "| --- | --- | --- | --- | --- |\n" +
    rows.map((r) => "| " + cells(r).join(" | ") + " |\n").join(""),
};
function reportHtml(rows, locale, date = new Date()) {
  const tr = (s) => translate(locale, s);
  const text = (s) =>
    String(s)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  const logo = fs
    .readFileSync(path.join(__dirname, "brand", "ai-solution-logo-light.png"))
    .toString("base64");
  const header = ["Time (UTC)", "Category", "Action", "Outcome", "Review"];
  const formatted = rows.map((r) =>
    cells(r).map((v, i) =>
      i === 4 ? tr(v ? "Review shown" : "No review") : i === 0 ? v : tr(v),
    ),
  );
  return `<!doctype html><html lang="${["ko", "zh-Hans", "zh-Hant"].includes(locale) ? locale : "en"}"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"><title>Parachute — ${text(tr("Activity"))}</title>
<style>@page{margin:16mm}body{font:11pt system-ui,sans-serif}img{height:96px}h1{margin:.5em 0}table{border-collapse:collapse;width:100%;font-size:9pt}th,td{text-align:start;padding:6px 4px;border-bottom:1px solid silver}tr{break-inside:avoid}</style>
<img alt="AI Solution, Powered by CollectivIQ" src="data:image/png;base64,${logo}"><h1>Parachute — ${text(tr("Activity"))}</h1><p>${text(new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(date))}</p>
<table><thead><tr>${header.map((s) => `<th scope="col">${text(tr(s))}</th>`).join("")}</tr></thead><tbody>${formatted.map((row) => `<tr>${row.map((v) => `<td>${text(v)}</td>`).join("")}</tr>`).join("")}</tbody></table></html>`;
}

// Skia's printToPDF output: one classic xref table, generation-zero objects
// and direct stream lengths. Fail closed on a format change. Not a PDF reader.
function completePrint(data) {
  if (!Buffer.isBuffer(data) || data.length > 8 * 1024 * 1024) return false;
  const pdf = data.toString("latin1"); // String indices are PDF byte offsets.
  if (!/^%PDF-1\.[4-7]\r?\n/.test(pdf)) return false;
  const end = /\nstartxref\r?\n(\d{1,8})\r?\n%%EOF[\r\n]*$/.exec(
    pdf.slice(-128),
  );
  if (!end) return false;
  const at = Number(end[1]);
  if (pdf.length - at > 512 * 1024 || !pdf.startsWith("xref", at)) return false;
  const lines = pdf.slice(at).split(/\r?\n/);
  const size = Number(/^0 (\d{1,5})$/.exec(lines[1])?.[1]);
  if (
    lines[0] !== "xref" ||
    !(size > 1) ||
    lines[size + 2] !== "trailer" ||
    !/^0000000000 65535 f ?$/.test(lines[2])
  )
    return false;
  const trailer = lines.slice(size + 3).join("\n");
  if (
    !/^<<[^<>]*>>\nstartxref\n\d+\n%%EOF\n?$/.test(trailer) ||
    Number(/\/Size\s+(\d+)\b/.exec(trailer)?.[1]) !== size
  )
    return false;
  const offsets = [0];
  for (let id = 1; id < size; id++) {
    const entry = /^(\d{10}) 00000 n ?$/.exec(lines[id + 2]);
    if (!entry) return false;
    const pos = Number(entry[1]);
    const marker = `${id} 0 obj`;
    if (
      pos >= at ||
      !pdf.startsWith(marker, pos) ||
      !/^\s/.test(pdf[pos + marker.length])
    )
      return false;
    offsets.push(pos);
  }
  const head = (id) =>
    offsets[id]
      ? pdf
          .slice(offsets[id], Math.min(at, offsets[id] + 8192))
          .split("endobj", 1)[0]
      : "";
  const catalog = head(/\/Root\s+(\d+) 0 R\b/.exec(trailer)?.[1]);
  if (!/\/Type\s*\/Catalog\b/.test(catalog)) return false;
  let id = /\/Pages\s+(\d+) 0 R\b/.exec(catalog)?.[1];
  // Follow the first child from the actual catalog, not a stray /Page in a stream.
  for (let depth = 0; depth < 8; depth++) {
    const node = head(id);
    if (/\/Type\s*\/Pages\b/.test(node) && /\/Count\s+[1-9]\d*\b/.test(node)) {
      id = /\/Kids\s*\[\s*(\d+) 0 R\b/.exec(node)?.[1];
      continue;
    }
    if (!depth || !/\/Type\s*\/Page\b/.test(node)) return false;
    const streamId = /\/Contents\s+(\d+) 0 R\b/.exec(node)?.[1];
    const header =
      /^\d+ 0 obj\s*<<[^<>]*?\/Length\s+(\d+)\s*>>\s*stream\r?\n/.exec(
        head(streamId),
      );
    if (!header || !(Number(header[1]) > 0)) return false;
    const last = offsets[streamId] + header[0].length + Number(header[1]);
    return (
      last < at && /^\r?\nendstream\s+endobj\b/.test(pdf.slice(last, last + 40))
    );
  }
  return false;
}

class ActivityFiles {
  constructor(
    log,
    { destination, confirmClear, print, current = () => true, starting },
  ) {
    Object.assign(this, {
      log,
      destination,
      confirmClear,
      print,
      current,
      starting,
    });
  }
  async request(op) {
    if (
      typeof op !== "string" ||
      (op !== "clear" && !Object.hasOwn(formats, op)) ||
      this.pending ||
      !this.current()
    )
      throw Error("Activity is unavailable.");
    this.pending = true;
    const generation = this.log.generation;
    const stale = () => !this.current() || generation !== this.log.generation;
    try {
      if (op === "clear") {
        if ((await this.confirmClear()).response !== 1 || stale())
          return "cancelled";
        this.log.clear();
        return "cleared";
      }
      if (!this.log.list().length) return "empty";
      const { canceled, filePath } = await this.destination(op);
      if (canceled || stale()) return "cancelled";
      if (
        canceled !== false ||
        typeof filePath !== "string" ||
        !path.isAbsolute(filePath) ||
        /^[\\/]{2}/.test(filePath) ||
        path.extname(filePath).toLowerCase() !== "." + op ||
        filePath.slice(path.parse(filePath).root.length).includes(":")
      )
        throw Error();
      // A JSON export must never replace the live history, settings or workflows,
      // even if the chosen directory is an alias for the profile.
      if (op === "json" || op === "md") {
        const profile = fs.realpathSync.native(path.dirname(this.log.file));
        const folder = fs.realpathSync.native(path.dirname(filePath));
        const relative = path.relative(profile, folder);
        if (
          relative !== ".." &&
          !relative.startsWith(".." + path.sep) &&
          !path.isAbsolute(relative)
        )
          throw Error();
      }
      const rows = this.log.list();
      if (!rows.length) return "empty";
      this.starting?.(op);
      const data =
        op === "pdf" ? await this.print(rows) : textExports[op](rows);
      if (stale()) return "cancelled";
      if (op === "pdf" && !completePrint(data)) throw Error();
      saveFile(filePath, data);
      return "saved";
    } catch {
      throw Error(
        op === "clear"
          ? "Activity is unavailable."
          : "Couldn’t save the export.",
      );
    } finally {
      this.pending = false;
    }
  }
}

function nativeActivityFiles(log, parent, locale, current, starting) {
  const { BrowserWindow, dialog } = require("electron");
  const tr = (s) => translate(locale(), s);
  return new ActivityFiles(log, {
    current,
    starting,
    destination: (format) =>
      dialog.showSaveDialog(parent(), {
        title: tr("Export " + formats[format]),
        defaultPath: "Parachute-activity." + format,
        filters: [{ name: formats[format], extensions: [format] }],
      }),
    confirmClear: () =>
      dialog.showMessageBox(parent(), {
        type: "question",
        message: tr("Clear activity from this device?"),
        detail: tr("Exported files won’t change."),
        buttons: [tr("Keep activity"), tr("Clear activity")],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      }),
    print: async (rows) => {
      const win = new BrowserWindow({
        show: false,
        focusable: false,
        skipTaskbar: true,
        webPreferences: {
          partition: "activity-print",
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          javascript: false,
          devTools: false,
        },
      });
      let timer;
      try {
        win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
        win.webContents.on("will-navigate", (e) => e.preventDefault());
        timer = setTimeout(() => {
          if (!win.isDestroyed()) win.destroy();
        }, 15_000);
        await win.loadURL(
          "data:text/html;charset=utf-8," +
            encodeURIComponent(reportHtml(rows, locale())),
        );
        return await win.webContents.printToPDF({
          pageSize: "A4",
          printBackground: true,
          generateTaggedPDF: true,
        });
      } finally {
        clearTimeout(timer);
        if (!win.isDestroyed()) win.destroy();
      }
    },
  });
}
module.exports = { ActivityFiles, nativeActivityFiles, reportHtml };
