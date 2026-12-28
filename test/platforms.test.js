const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

// Parachute is for Mac and Windows. Opensky's Linux code, website, demos and
// announcements are gone, and scripts/sync-upstream.sh keeps them gone.
const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const removed = read("packaging/removed-paths.txt")
  .split("\n")
  .filter((line) => line && !line.startsWith("#"));
const tracked = (...paths) =>
  spawnSync("git", ["ls-files", "--", ...paths], {
    cwd: root,
    encoding: "utf8",
  })
    .stdout.split("\n")
    .filter(Boolean);
// A copy that was downloaded has no git. Read the folders instead.
const files = (folder, found = []) => {
  for (const entry of fs.readdirSync(path.join(root, folder), {
    withFileTypes: true,
  })) {
    const file = path.posix.join(folder, entry.name);
    if (entry.isDirectory()) files(file, found);
    else found.push(file);
  }
  return found;
};

test("no Linux build target or script is left", () => {
  const pack = JSON.parse(read("package.json"));
  assert.equal(pack.build.linux, undefined);
  assert.deepEqual(
    Object.keys(pack.scripts).filter((name) => /linux|gnome/i.test(name)),
    [],
  );
  // Each build still leaves out the other systems' copies of a native part.
  for (const target of ["mac", "win"])
    assert.ok(
      pack.build[target].files.includes(
        "!node_modules/@koromix/koffi-linux-*/**",
      ),
      target,
    );
});

test("every script in package.json has its file", () => {
  const pack = JSON.parse(read("package.json"));
  const missing = [];
  for (const [name, command] of Object.entries(pack.scripts))
    for (const [, file] of command.matchAll(
      /((?:scripts|bin|test)\/[\w./-]+)/g,
    ))
      if (!fs.existsSync(path.join(root, file)))
        missing.push(`${name}: ${file}`);
  assert.deepEqual(missing, []);
});

test("what was removed is gone", () => {
  assert.ok(removed.length > 20);
  assert.deepEqual(
    removed.filter((file) => fs.existsSync(path.join(root, file))),
    [],
  );
});

test("everything the app, the scripts and the tests load is there", () => {
  const missing = [];
  for (const file of [
    ...files("app"),
    ...files("scripts"),
    ...files("test"),
    ...files("bin"),
  ]) {
    if (!file.endsWith(".js")) continue;
    const from = path.dirname(path.join(root, file));
    for (const [, name] of read(file).matchAll(
      /require(?:\.resolve)?\(\s*"(\.{1,2}\/[^"]+)"\s*\)/g,
    )) {
      const target = path.resolve(from, name);
      if (
        !["", ".js", ".json", "/index.js"].some((end) => {
          const found = fs.statSync(target + end, { throwIfNoEntry: false });
          return found?.isFile();
        })
      )
        missing.push(`${file}: ${name}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("nothing still reads a file that was removed", () => {
  const found = [];
  const places = [
    ...files("scripts"),
    ...files("test"),
    ...files(".github"),
    "package.json",
  ];
  // A folder counts only when a real file of it is named. "demo/call" is a
  // message of another program, not Opensky's demo folder.
  const gone = removed.map((entry) =>
    entry.endsWith("/")
      ? new RegExp(
          `(^|[^\\w.-])(\\.{0,2}/)*${entry.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\w.-]+\\.\\w+`,
          "m",
        )
      : new RegExp(
          `(^|[^\\w.-])(\\.{0,2}/)*${entry.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`,
          "m",
        ),
  );
  for (const file of places) {
    if (file === "test/platforms.test.js") continue;
    if (!/\.(js|json|ya?ml|sh|ps1|py|md)$/.test(file)) continue;
    const text = read(file);
    gone.forEach((pattern, i) => {
      if (pattern.test(text)) found.push(`${file}: ${removed[i]}`);
    });
  }
  assert.deepEqual(found, []);
});

test("the app never loads a Linux part", () => {
  const loads = [];
  for (const file of files("app"))
    if (file.endsWith(".js"))
      for (const [, name] of read(file).matchAll(/require\(\s*"([^"]+)"\s*\)/g))
        if (/(^|\/)(linux|gnome|wayland|x11|x11-idle|x11-keys)$/.test(name))
          loads.push(`${file}: ${name}`);
  assert.deepEqual(loads, []);
});

test("the main program starts as it would on a Mac or a PC", () => {
  const main = read("app/main.js");
  assert.match(main, /^const linux = false;$/m);
  assert.match(main, /^const driver = require\("\.\/native"\);$/m);
});

test("only Mac and Windows jobs run in the workflows", () => {
  for (const file of files(".github/workflows")) {
    const text = read(file);
    assert.doesNotMatch(text, /ubuntu|xvfb|apt-get|AppImage/i, file);
  }
});

test("the announcement no longer comes before the work in this repository", () => {
  assert.doesNotMatch(read("AGENTS.md"), /announcement/i);
});

test("no tracked file is left under a removed folder", () => {
  assert.deepEqual(tracked(...removed), []);
});
