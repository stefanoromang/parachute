const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// Parachute's code began from Opensky's. The old name stays only where the license
// or the credit needs it, and those places are listed one by one.
const root = path.join(__dirname, "..");
const scripts = (file) => path.join(root, "scripts", file);
const git = (cwd, ...args) => {
  // Like this repository, which pins its line endings in .gitattributes. A
  // scratch repository has no such file, and git on Windows would otherwise
  // turn every line ending into two characters on the way out.
  const done = spawnSync("git", ["-c", "core.autocrlf=false", ...args], {
    cwd,
    encoding: "utf8",
  });
  assert.equal(done.status, 0, `git ${args.join(" ")}\n${done.stderr}`);
  return done.stdout;
};
// git grep leaves out binary files with -I, like the rename does.
const grep = (pattern, ...paths) => {
  const found = spawnSync(
    "git",
    ["grep", "--untracked", "-I", "-n", "-i", "-E", pattern, "--", ...paths],
    { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 },
  );
  assert.ok(found.status === 0 || found.status === 1, found.stderr);
  return found.stdout.split("\n").filter(Boolean);
};
const allowFile = path.join(root, "packaging", "name-allow.txt");
const allowed = () =>
  fs
    .readFileSync(allowFile, "utf8")
    .split("\n")
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => line.split("\t"));
// The tools and this test have to spell the old name to find it. The rest
// are Parachute's own words about the project its code began from.
const tools = [
  "scripts/rename.js",
  "scripts/sync-upstream.sh",
  "packaging/name-allow.txt",
  "test/name.test.js",
  "README.md",
  "ROADMAP.md",
  "TRADEMARKS.md",
  "packaging/removed-paths.txt",
  "test/platforms.test.js",
];
const left = (pattern, ...paths) =>
  grep(pattern, ...(paths.length ? paths : ["."])).filter((line) => {
    const [file, , ...rest] = line.split(":");
    const text = rest.join(":");
    return (
      !tools.includes(file) &&
      !allowed().some(([where, what]) => where === file && text.includes(what))
    );
  });

test("no text file names Opensky outside the allow list", () => {
  // opensky_local belongs to MonstarX Studio, and the copyright notice to the
  // people who wrote Opensky. Both have their own tests further down.
  const ours = (line) =>
    /open[ -]?sky/i.test(
      line
        .replaceAll("opensky_local", "")
        .replaceAll("Saad Kamal and Opensky contributors", ""),
    );
  assert.deepEqual(left("open[ -]?sky").filter(ours), []);
});

test("the rename never rewrites who holds Opensky's copyright", () => {
  const dir = scratch();
  git(dir, "init", "-q", "-b", "main");
  const holders = "Saad Kamal and Opensky contributors";
  write(dir, "README.md", `Opensky is free.\nCopyright 2026 ${holders}.\n`);
  write(dir, "helper.cs", `[assembly: AssemblyCompany("${holders}")]\n`);
  write(
    dir,
    "package.json",
    JSON.stringify({ name: "opensky", author: holders }),
  );
  rename(dir);
  const read = (file) => fs.readFileSync(path.join(dir, file), "utf8");
  assert.equal(
    read("README.md"),
    `Parachute is free.\nCopyright 2026 ${holders}.\n`,
  );
  assert.equal(
    read("helper.cs"),
    `[assembly: AssemblyCompany("${holders}")]\n`,
  );
  // On Windows the helper's details are checked against this field.
  assert.equal(JSON.parse(read("package.json")).author, holders);
});

test("every copyright notice Opensky wrote is still word for word", () => {
  const holders = "Saad Kamal and Opensky contributors";
  const counted = (rev) =>
    spawnSync("git", ["grep", "-I", "-c", holders, ...rev, "--"], {
      cwd: root,
      encoding: "utf8",
    })
      .stdout.split("\n")
      .filter(Boolean)
      .map((line) => line.replace(/^upstream\/main:/, "").split(":"));
  const theirs = counted(["upstream/main"]);
  // A copy without Opensky's history, such as a download, has nothing to compare.
  if (!theirs.length) return;
  const now = new Map(counted([]));
  for (const [file, count] of theirs) {
    const here = file.replace(/opensky/gi, "parachute");
    if (!fs.existsSync(path.join(root, here))) continue;
    // Parachute may name them more often than Opensky did, never less.
    assert.ok(
      Number(now.get(here) ?? 0) >= Number(count),
      `${here} names them ${now.get(here) ?? 0} times, and Opensky ${count}`,
    );
  }
});

test("the README says what inspired Parachute, and credits where its code began", () => {
  const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
  const sections = readme.split(/^## /m);
  const links = [
    "[Skydive](https://openai.com/index/meet-skydive/)",
    "[Opensky](https://github.com/saadkamal/opensky)",
    "[Freefall](https://github.com/walidboulanouar/freefall)",
    "[BUADive](https://github.com/AliSharjeell/BUADive)",
  ];
  assert.ok(
    sections[0].includes(
      `Parachute was inspired by ${links.slice(0, -1).join(", ")} and ${links.at(-1)}.`,
    ),
    "The intro credits all four projects",
  );
  assert.equal(
    sections.find((s) => s.startsWith("Inspired by\n"))?.trim(),
    ["Inspired by", "", ...links.map((link) => `- ${link}`)].join("\n"),
  );
  const license = sections.find((s) => s.startsWith("License\n"));
  assert.match(license, /Parachute's code began from Opensky's/);
  assert.match(license, /Opensky's copyright notice/);
  assert.match(license, /Copyright 2026 Saad Kamal and Opensky contributors\./);
  assert.match(license, /\[LICENSE\]\(LICENSE\)/);
  assert.doesNotMatch(readme, /\bfork/i);
  assert.match(readme, /<h1 align="center">Parachute<\/h1>/);
});

test("no file calls Parachute a fork", () => {
  // It is told as "inspired by". The license's credit stays, in its own words.
  const said = RegExp("fork" + "(ed)? (of|from) |is a " + "fork", "i");
  const files = spawnSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    {
      cwd: root,
      encoding: "utf8",
    },
  )
    .stdout.split("\0")
    .filter((file) => /\.(md|js|json|yml|html|css|sh|txt)$/.test(file))
    .filter((file) => file !== "package-lock.json");
  assert.ok(files.length > 100);
  for (const file of files) {
    const text = fs.readFileSync(path.join(root, file), "utf8");
    const line = text.split("\n").find((each) => said.test(each));
    assert.equal(line, undefined, file);
  }
});

test("the license still names who wrote what Parachute began from", () => {
  const license = fs.readFileSync(path.join(root, "LICENSE"), "utf8");
  assert.match(
    license,
    /Copyright \(c\) 2026 Saad Kamal and Opensky contributors/,
  );
  assert.match(
    license,
    /Copyright \(c\) 2026 Stefano Roman and Parachute contributors/,
  );
  assert.match(license, /Permission is hereby granted, free of charge/);
});

test("Help and its prototype share a localized three-step story and the approved project credit", () => {
  const source = path.join(root, "app", "help-background.js");
  assert.ok(fs.existsSync(source), "A single source supplies both readings");
  for (const file of ["app/help.html", "design/prototype.html"]) {
    assert.match(
      fs.readFileSync(path.join(root, file), "utf8"),
      /src="(?:\.\.\/app\/)?help-background\.js"/,
    );
  }
  const { translate } = require("../app/i18n");
  const draw = require("node:vm").runInNewContext(
    fs.readFileSync(source, "utf8") + "\nhelpBackground",
    {
      document: { createElement: (tag) => ({ tag }) },
      Intl,
    },
  );
  const target = () => ({
    replaceChildren(...children) {
      this.children = children;
    },
  });
  const words = (s) =>
    s.match(/[\p{L}\p{N}]+(?:[’'-][\p{L}\p{N}]+)*/gu)?.length || 0;
  for (const [lang, expectedCredit] of [
    ["en", "Inspired by Skydive, Opensky, Freefall and BUADive"],
    ["ko", "Skydive, Opensky, Freefall 및 BUADive에서 영감을 받았습니다"],
    ["zh-Hans", "灵感来自Skydive、Opensky、Freefall和BUADive"],
    ["zh-Hant", "靈感來自Skydive、Opensky、Freefall和BUADive"],
  ]) {
    const body = target(),
      credits = target();
    draw(body, credits, lang, (key, values) => translate(lang, key, values));
    const [inspiration, provenance] = credits.children.map(
      (n) => n.textContent,
    );
    assert.equal(inspiration, expectedCredit, lang);
    assert.match(provenance, /Opensky/);
    assert.doesNotMatch(inspiration + provenance, /\{\w+\}/);
    const story = body.children.map((n) => n.textContent).join(" ");
    if (lang === "en") {
      assert.equal(provenance, "Parachute’s code began from Opensky’s.");
      const steps = body.children
        .filter((n) => n.tag === "h3")
        .map((n) => n.textContent);
      assert.deepEqual(steps, [
        "😩 Step 1: The Problem",
        "💡 Step 2: The Idea",
        "🚀 Step 3: The Solution Delivered",
      ]);
      assert.match(story, /Spoiler:[^😅]+😅/u);
      const count = words("The story behind it " + story);
      assert.ok(count >= 200 && count <= 250, `Story has ${count} words`);
      for (const [i, n] of body.children.entries()) {
        if (n.tag !== "h3") continue;
        const [quote, paragraph, tag] = body.children
          .slice(i + 1, i + 4)
          .map((x) => x.textContent);
        assert.match(quote, /^“.+”$/u);
        assert.ok(words(quote) <= 8);
        assert.ok(words(paragraph) >= 40 && words(paragraph) <= 60);
        assert.match(tag, /^[^.]+\. [^.]+\.$/);
        assert.ok(words(tag) <= 8);
      }
      assert.ok(words(body.children.at(-1).textContent) <= 22);
    } else {
      const script = lang === "ko" ? /[가-힣]/ : /\p{Script=Han}/u;
      for (const { textContent } of body.children)
        assert.match(textContent, script);
      assert.match(provenance, script);
    }
  }
});

test("what the installers say about the app is in plain letters", () => {
  // The Windows installer is put together through a .cmd file, which reads
  // its arguments again. A copyright sign there has ended a quoted string
  // early and stopped the build. These words go to every installer.
  const pack = JSON.parse(fs.readFileSync(path.join(root, "package.json")));
  for (const [name, text] of [
    ["copyright", pack.build.copyright],
    ["description", pack.description],
    ["productName", pack.productName],
    ["author", pack.author],
  ]) {
    assert.equal(typeof text, "string", name + " is set");
    assert.doesNotMatch(text, /[^\x20-\x7e]/, name);
    assert.doesNotMatch(text, /["%^&|<>]/, name);
  }
  // Both who wrote what Parachute began from, and who wrote Parachute.
  assert.match(pack.build.copyright, /Saad Kamal and Opensky contributors/);
  assert.match(
    pack.build.copyright,
    /Stefano Roman and Parachute contributors/,
  );
});

test("every picture in the README is in the repository, with words for it", () => {
  const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
  const pictures = [...readme.matchAll(/<img\s+src="([^"]+)"[^>]*>/g)];
  assert.ok(pictures.length >= 6);
  for (const [tag, file] of pictures) {
    assert.ok(fs.existsSync(path.join(root, file)), file);
    assert.match(tag, /alt="[^"]{8,}"/, file);
  }
});

test("no tracked file has the old name in its path", () => {
  const paths = git(root, "ls-files").split("\n");
  assert.deepEqual(
    paths.filter((file) => /opensky/i.test(file)),
    [],
  );
});

test("every line on the allow list is still there", () => {
  for (const [file, text] of allowed())
    assert.ok(
      fs.readFileSync(path.join(root, file), "utf8").includes(text),
      `${file} no longer has: ${text}`,
    );
});

test("the app's identity is Parachute's own", () => {
  const pack = JSON.parse(fs.readFileSync(path.join(root, "package.json")));
  assert.equal(pack.name, "parachute");
  assert.equal(pack.productName, "Parachute");
  assert.equal(pack.build.appId, "ai.collectiviq.parachute");
  assert.equal(pack.version, "0.1.0");
  assert.match(pack.scripts.pack, /ai\.collectiviq\.parachute\.dev/);
  const lock = JSON.parse(
    fs.readFileSync(path.join(root, "package-lock.json")),
  );
  assert.equal(lock.name, "parachute");
  assert.equal(lock.version, "0.1.0");
  assert.equal(lock.packages[""].version, "0.1.0");
});

test("no code reads a variable with the old name", () => {
  // The search ignores case, and opensky_local is MonstarX Studio's field,
  // not a variable. Only the capital form is one.
  const variables = left("OPENSKY_", "app", "bin", "scripts").filter((line) =>
    line.includes("OPENSKY_"),
  );
  assert.deepEqual(variables, []);
});

test("the article follows the new name", () => {
  assert.deepEqual(grep("\\ban Parachute\\b"), []);
});

test("a spoken greeting with the new name is still dropped", () => {
  const { withoutCommandPrefix } = require("../app/languages");
  assert.equal(
    withoutCommandPrefix("Hey Parachute, scroll down"),
    "scroll down",
  );
  assert.equal(
    withoutCommandPrefix("Hey, Para chute. Scroll down"),
    "Scroll down",
  );
  assert.equal(withoutCommandPrefix("parachute scroll down"), "scroll down");
});

test("names that another program sends stay as that program spells them", async () => {
  // MonstarX Studio answers its health check with this field. Renaming it
  // here would refuse every real Studio while the tests, which fake the
  // server, kept passing.
  const { ready } = require("../app/local-services");
  const answer = (body) => async () => ({
    ok: true,
    status: 200,
    json: async () => body,
  });
  const studio = { status: "ok", engine: "comni", opensky_local: true };
  await ready("minicpm", answer(studio));
  await assert.rejects(
    ready("minicpm", answer({ ...studio, opensky_local: undefined })),
    /loopback/,
  );
});

function scratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parachute-name-"));
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const write = (dir, file, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
};
const rename = (dir) => {
  const done = spawnSync(
    process.execPath,
    [scripts("rename.js"), dir, "--plain"],
    {
      encoding: "utf8",
    },
  );
  assert.equal(done.status, 0, done.stderr);
};
const snapshot = (dir) =>
  git(dir, "ls-files", "-co", "--exclude-standard")
    .split("\n")
    .filter(Boolean)
    .sort()
    .map((file) => [file, fs.readFileSync(path.join(dir, file), "utf8")]);

function sample() {
  const dir = scratch();
  git(dir, "init", "-q", "-b", "main");
  write(
    dir,
    "package.json",
    JSON.stringify({
      name: "opensky",
      productName: "Opensky",
      version: "0.9.19",
      scripts: { pack: "x --config.appId=app.opensky.desktop.dev" },
      build: { appId: "app.opensky.desktop" },
    }),
  );
  write(dir, "bin/opensky-cli.js", "process.env.OPENSKY_MODEL;\n");
  write(
    dir,
    "notes.md",
    "Install an Opensky build. An Opensky update. Hey Open Sky!\n",
  );
  write(
    dir,
    "LICENSE",
    "Copyright (c) 2026 Saad Kamal and Opensky contributors\n",
  );
  write(
    dir,
    "packaging/name-allow.txt",
    "LICENSE\tSaad Kamal and Opensky contributors\n",
  );
  write(dir, "site.md", "See https://github.com/saadkamal/opensky/issues/1\n");
  return dir;
}

test("the rename covers names, paths, variables, IDs and the article", () => {
  const dir = sample();
  rename(dir);
  const read = (file) => fs.readFileSync(path.join(dir, file), "utf8");
  const pack = JSON.parse(read("package.json"));
  assert.equal(pack.name, "parachute");
  assert.equal(pack.productName, "Parachute");
  assert.equal(pack.version, "0.1.0");
  assert.equal(pack.build.appId, "ai.collectiviq.parachute");
  assert.match(pack.scripts.pack, /=ai\.collectiviq\.parachute\.dev$/);
  assert.equal(read("bin/parachute-cli.js"), "process.env.PARACHUTE_MODEL;\n");
  assert.equal(fs.existsSync(path.join(dir, "bin/opensky-cli.js")), false);
  assert.equal(
    read("notes.md"),
    "Install a Parachute build. A Parachute update. Hey Parachute!\n",
  );
  assert.match(
    read("site.md"),
    /github\.com\/stefanoromang\/parachute\/issues\/1/,
  );
});

test("the rename finds addresses written as patterns too", () => {
  const dir = scratch();
  git(dir, "init", "-q", "-b", "main");
  write(
    dir,
    "pattern.js",
    String.raw`/^https:\/\/api.github.com\/repos\/saadkamal\/opensky\/releases\?/;
/href="https:\/\/saadkamal\.github\.io\/opensky\/#demo"/;
"https%3A%2F%2Fgithub.com%2Fsaadkamal%2Fopensky";
` + "\n",
  );
  rename(dir);
  const text = fs.readFileSync(path.join(dir, "pattern.js"), "utf8");
  assert.doesNotMatch(text, /saadkamal/);
  assert.match(text, /repos\\\/stefanoromang\\\/parachute\\\/releases/);
  assert.match(text, /github\\\.com\\\/stefanoromang\\\/parachute\\\/#demo/);
  assert.match(text, /github\.com%2Fstefanoromang%2Fparachute/);
});

test("no address still points at Opensky's owner with our name", () => {
  // The owner can be followed by a slash, an escaped one, or an encoded one.
  assert.deepEqual(left("saadkamal(\\\\?[/.]|%2F)(github|parachute)"), []);
});

test("the rename moves version numbers in addresses and file names", () => {
  const dir = scratch();
  git(dir, "init", "-q", "-b", "main");
  write(
    dir,
    "package.json",
    JSON.stringify({ name: "opensky", version: "0.9.19" }),
  );
  write(
    dir,
    "page.md",
    "[Opensky 0.9.19](https://github.com/saadkamal/opensky/releases/tag/v0.9.19) · " +
      "releases/download/v0.9.19/Opensky-0.9.19-mac-arm64.dmg\n" +
      "Opensky 0.9.18 fixed scrolling. Electron 45.7.0 stays. Updating from 0.8.0?\n",
  );
  rename(dir);
  assert.equal(
    fs.readFileSync(path.join(dir, "page.md"), "utf8"),
    "[Parachute 0.1.0](https://github.com/stefanoromang/parachute/releases/tag/v0.1.0) · " +
      "releases/download/v0.1.0/Parachute-0.1.0-mac-arm64.dmg\n" +
      "Parachute 0.9.18 fixed scrolling. Electron 45.7.0 stays. Updating from 0.8.0?\n",
  );
});

test("the rename leaves the lines on the allow list alone", () => {
  const dir = sample();
  rename(dir);
  assert.equal(
    fs.readFileSync(path.join(dir, "LICENSE"), "utf8"),
    "Copyright (c) 2026 Saad Kamal and Opensky contributors\n",
  );
});

test("renaming twice changes nothing", () => {
  const dir = sample();
  rename(dir);
  const once = snapshot(dir);
  rename(dir);
  assert.deepEqual(snapshot(dir), once);
});

test("an upstream change to a line with the old name merges cleanly", () => {
  // Upstream: a repository that still uses the old name.
  const upstream = scratch();
  git(upstream, "init", "-q", "-b", "main");
  const author = ["-c", "user.name=Test", "-c", "user.email=test@example.org"];
  write(
    upstream,
    "notes.md",
    "one\nOpensky asks first.\ntwo\nthree\nfour\nfive\n",
  );
  write(upstream, "other.md", "untouched\n");
  git(upstream, "add", "-A");
  git(upstream, ...author, "commit", "-q", "-m", "first");

  // The fork: a clone with the tools, synced once.
  const fork = scratch();
  git(fork, "clone", "-q", upstream, ".");
  git(fork, "remote", "rename", "origin", "upstream");
  git(fork, "config", "user.name", "Test");
  git(fork, "config", "user.email", "test@example.org");
  for (const file of ["scripts/rename.js", "scripts/sync-upstream.sh"])
    write(fork, file, fs.readFileSync(path.join(root, file), "utf8"));
  fs.chmodSync(path.join(fork, "scripts/sync-upstream.sh"), 0o755);
  write(fork, "packaging/name-allow.txt", "");
  git(fork, "add", "-A");
  git(fork, "commit", "-q", "-m", "tools");
  const sync = () =>
    spawnSync("bash", ["scripts/sync-upstream.sh", "upstream/main"], {
      cwd: fork,
      encoding: "utf8",
      env: {
        ...process.env,
        PARACHUTE_RENAME_PLAIN: "1",
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "core.autocrlf",
        GIT_CONFIG_VALUE_0: "false",
      },
    });
  let done = sync();
  assert.equal(done.status, 0, done.stdout + done.stderr);
  const notes = () => fs.readFileSync(path.join(fork, "notes.md"), "utf8");
  assert.equal(notes(), "one\nParachute asks first.\ntwo\nthree\nfour\nfive\n");

  // The fork changes one line and upstream the line with the name. They are
  // lines apart, because git reads two neighboring changes as one conflict.
  write(
    fork,
    "notes.md",
    "one\nParachute asks first.\ntwo\nthree\nfour\nfive, ours\n",
  );
  git(fork, "commit", "-q", "-am", "ours");
  write(
    upstream,
    "notes.md",
    "one\nOpensky always asks first.\ntwo\nthree\nfour\nfive\n",
  );
  git(upstream, ...author, "commit", "-q", "-am", "theirs");
  git(fork, "fetch", "-q", "upstream");
  done = sync();
  assert.equal(done.status, 0, done.stdout + done.stderr);
  assert.equal(
    notes(),
    "one\nParachute always asks first.\ntwo\nthree\nfour\nfive, ours\n",
  );
  assert.equal(git(fork, "status", "--porcelain"), "");
});

test("a better rename reaches a snapshot that was already taken", () => {
  const upstream = scratch();
  git(upstream, "init", "-q", "-b", "main");
  write(upstream, "notes.md", "Opensky and Skydive.\n");
  git(upstream, "add", "-A");
  git(
    upstream,
    ...["-c", "user.name=Test", "-c", "user.email=test@example.org"],
    ...["commit", "-q", "-m", "first"],
  );
  const fork = scratch();
  git(fork, "clone", "-q", upstream, ".");
  git(fork, "remote", "rename", "origin", "upstream");
  git(fork, "config", "user.name", "Test");
  git(fork, "config", "user.email", "test@example.org");
  for (const file of ["scripts/rename.js", "scripts/sync-upstream.sh"])
    write(fork, file, fs.readFileSync(path.join(root, file), "utf8"));
  write(fork, "packaging/name-allow.txt", "");
  git(fork, "add", "-A");
  git(fork, "commit", "-q", "-m", "tools");
  const sync = () =>
    spawnSync("bash", ["scripts/sync-upstream.sh", "upstream/main"], {
      cwd: fork,
      encoding: "utf8",
      env: {
        ...process.env,
        PARACHUTE_RENAME_PLAIN: "1",
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "core.autocrlf",
        GIT_CONFIG_VALUE_0: "false",
      },
    });
  const notes = () => fs.readFileSync(path.join(fork, "notes.md"), "utf8");
  let done = sync();
  assert.equal(done.status, 0, done.stdout + done.stderr);
  assert.equal(notes(), "Parachute and Skydive.\n");

  // The rename learns something new. Upstream hasn't moved.
  const tool = path.join(fork, "scripts/rename.js");
  fs.writeFileSync(
    tool,
    fs
      .readFileSync(tool, "utf8")
      .replace(
        "const rename = (text) =>\n  text",
        '$&.replaceAll("Skydive", "Freefall")',
      ),
  );
  assert.match(fs.readFileSync(tool, "utf8"), /Freefall/);
  git(fork, "commit", "-q", "-am", "a better rename");
  done = sync();
  assert.equal(done.status, 0, done.stdout + done.stderr);
  assert.equal(notes(), "Parachute and Freefall.\n");
  // And once it's caught up, another run makes no new snapshot.
  const before = git(fork, "rev-parse", "vendor");
  done = sync();
  assert.equal(done.status, 0, done.stdout + done.stderr);
  assert.equal(git(fork, "rev-parse", "vendor"), before);
});

test("syncing refuses to start with changes that aren't committed", () => {
  const fork = scratch();
  git(fork, "init", "-q", "-b", "main");
  write(
    fork,
    "scripts/sync-upstream.sh",
    fs.readFileSync(scripts("sync-upstream.sh"), "utf8"),
  );
  write(fork, "loose.md", "not committed\n");
  const done = spawnSync("bash", ["scripts/sync-upstream.sh"], {
    cwd: fork,
    encoding: "utf8",
  });
  assert.notEqual(done.status, 0);
  assert.match(done.stderr, /commit|stash/i);
});
