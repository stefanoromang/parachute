#!/usr/bin/env node
// Turns a copy of Opensky into Parachute: names, paths, variables and IDs.
// Running it twice changes nothing. scripts/sync-upstream.sh runs it on every
// new Opensky snapshot, so Parachute keeps getting Opensky's fixes.
//
//   node scripts/rename.js [folder] [--allow file] [--plain]
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const argv = process.argv.slice(2);
// --plain leaves out the formatter and the design generator.
const plain = argv.includes("--plain");
const allowAt = argv.indexOf("--allow");
const folder = argv.find(
  (arg, i) => !arg.startsWith("--") && (allowAt < 0 || i !== allowAt + 1),
);
const dir = path.resolve(folder ?? path.join(__dirname, ".."));
const allowFile =
  allowAt < 0
    ? path.join(dir, "packaging", "name-allow.txt")
    : path.resolve(argv[allowAt + 1]);
const version = "0.1.0";
// These have to spell the old name to find it.
const tools = [
  "scripts/rename.js",
  "scripts/sync-upstream.sh",
  "packaging/name-allow.txt",
  "test/name.test.js",
];
// path<TAB>text: a line that keeps the old name, for the license and the credit.
const keep = fs.existsSync(allowFile)
  ? fs
      .readFileSync(allowFile, "utf8")
      .split("\n")
      .filter((line) => line && !line.startsWith("#"))
      .map((line) => line.split("\t"))
  : [];

// Only Opensky's own snapshot carries Opensky's version. Parachute counts its
// own, so a copy that was renamed before keeps whatever version it has.
const packFile = path.join(dir, "package.json");
const original = fs.existsSync(packFile)
  ? JSON.parse(fs.readFileSync(packFile, "utf8"))
  : {};
const theirs = /opensky/i.test(original.name ?? "")
  ? original.version
  : undefined;
// The whole number only: 0.9.19, but not 10.9.19 or 0.9.190.
const theirVersion =
  theirs &&
  new RegExp(
    `(?<!\\d)(?<!\\d\\.)${theirs.replaceAll(".", "\\.")}(?!\\d|\\.\\d)`,
    "g",
  );

// Names that another program sends or reads. They are that program's to
// spell: MonstarX Studio answers its health check with this field.
const foreign = ["opensky_local"];

const cased = (old) =>
  old === old.toUpperCase()
    ? "PARACHUTE"
    : /^[A-Z]/.test(old)
      ? "Parachute"
      : "parachute";
const rename = (text) =>
  text
    // Also the development build's ID, which only adds ".dev".
    .replaceAll("app.opensky.desktop", "ai.collectiviq.parachute")
    // An address can also be a pattern (saadkamal\/opensky) or part of a
    // link (saadkamal%2Fopensky), so the separator is kept as it was written.
    .replace(
      /saadkamal(\\?\.)github(\\?\.)io(\\?\/|%2F)opensky/g,
      (_, dot, __, slash) =>
        `github${dot}com${slash}stefanoromang${slash}parachute`,
    )
    .replace(/saadkamal(\\?\/|%2F)opensky/g, "stefanoromang$1parachute")
    // Speech can split the name in two: “Hey Para chute, scroll down”.
    .replaceAll("open\\s*sky", "para\\s*chute")
    .replaceAll("opensky|open sky", "parachute|para chute")
    // The spaced form needs whole words, or “open Skype” would match.
    .replace(/opensky|\bopen[ -]sky\b/gi, cased)
    .replace(/\b([Aa])n (?=Parachute\b)/g, "$1 ");

function content(file, text) {
  const mine = [
    ...foreign,
    ...keep.filter(([where]) => where === file).map(([, what]) => what),
  ];
  // A text file has no NUL, so these marks can't be mistaken for its words.
  mine.forEach((what, i) => (text = text.replaceAll(what, `\0${i}\0`)));
  const json = file === "package.json" || file === "package-lock.json";
  text = rename(text);
  // Download links and “this guide describes version …” follow the app. A
  // dependency in the lockfile can have the same number, so that file is left.
  if (theirVersion && !json) text = text.replace(theirVersion, version);
  mine.forEach((what, i) => (text = text.replaceAll(`\0${i}\0`, what)));
  if (!json) return text;
  const data = JSON.parse(text);
  // Every snapshot gets the same version, so Opensky's version bumps never
  // conflict with ours.
  if (theirs) {
    data.version = version;
    if (data.packages?.[""]) data.packages[""].version = version;
  }
  if (typeof data.author === "string" && data.author.includes("Saad Kamal"))
    data.author = "Stefano Roman, Saad Kamal and contributors";
  const end = text.endsWith("\n") ? "\n" : "";
  return JSON.stringify(data, null, text.includes("\n") ? 2 : 0) + end;
}

const listed = execFileSync(
  "git",
  ["ls-files", "-co", "--exclude-standard", "-z"],
  { cwd: dir, encoding: "utf8", maxBuffer: 1 << 28 },
)
  .split("\0")
  .filter(Boolean);
const emptied = new Set();
for (const from of listed) {
  if (tools.includes(from)) continue;
  const before = path.join(dir, from);
  // A link is somebody else's file, such as shared node_modules.
  if (!fs.lstatSync(before, { throwIfNoEntry: false })?.isFile()) continue;
  const file = from.replace(/opensky/gi, cased);
  const after = path.join(dir, file);
  if (file !== from) {
    fs.mkdirSync(path.dirname(after), { recursive: true });
    fs.renameSync(before, after);
    emptied.add(path.dirname(before));
  }
  const bytes = fs.readFileSync(after);
  const text = bytes.toString("utf8");
  // Leave pictures, videos and anything that isn't UTF-8 exactly as it is.
  if (bytes.subarray(0, 8000).includes(0) || !Buffer.from(text).equals(bytes))
    continue;
  const next = content(file, text);
  if (next !== text) fs.writeFileSync(after, next);
}
// Deepest first, and only folders that the moves left empty.
for (const old of [...emptied].sort((a, b) => b.length - a.length))
  for (let at = old; at.startsWith(dir + path.sep); at = path.dirname(at)) {
    if (!fs.existsSync(at)) continue;
    if (fs.readdirSync(at).length) break;
    fs.rmdirSync(at);
  }

if (!plain) {
  // Parachute is two letters longer, so lines have to be wrapped again.
  const prettier = path.join(dir, "node_modules", ".bin", "prettier");
  if (!fs.existsSync(prettier))
    throw Error("Install the dependencies first: npm ci --ignore-scripts");
  const run = (program, ...args) =>
    execFileSync(program, args, { cwd: dir, stdio: "inherit" });
  run(
    prettier,
    "--write",
    "--log-level=warn",
    ...["app", "scripts", "test", "design/*.html", "design/*.json"],
    "package.json",
  );
  if (fs.existsSync(path.join(dir, "scripts", "design.js")))
    run(process.execPath, "scripts/design.js");
}
