const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// A matching designated requirement is evidence about the signature, not a
// TCC grant. None of these fixtures launches an app or requests a permission.
const root = path.join(__dirname, "..");
const mac = process.platform === "darwin";
const hostedMac =
  mac &&
  process.env.GITHUB_ACTIONS === "true" &&
  process.env.RUNNER_ENVIRONMENT === "github-hosted";
const only = { skip: !mac && "macOS only" };
const name = "Parachute Self-Signed";
const real =
  process.env.PARACHUTE_SIGN_KEYCHAIN ||
  path.join(os.homedir(), "Library/Keychains/parachute-signing.keychain-db");
const dir = mac && fs.mkdtempSync(path.join(os.tmpdir(), "parachute-id-"));
const keychain = dir && path.join(dir, "test.keychain-db");
const script = (file) => path.join(root, "scripts", file);
const run = (program, ...args) =>
  spawnSync(program, args, {
    encoding: "utf8",
    env: { ...process.env, PARACHUTE_SIGN_PASSWORD: "only-for-this-test" },
  });
const make = () =>
  run(script("make-mac-identity.sh"), keychain, path.join(dir, "print.txt"));

function registerHostedFixture() {
  if (!hostedMac) return;
  // codesign(1), --keychain: chain lookup still uses the user's search list.
  // Append only our fixture; security(1) delete-keychain removes its entry.
  const list = (...args) =>
    run("/usr/bin/security", "list-keychains", "-d", "user", ...args);
  const current = list();
  assert.equal(current.status, 0, current.stderr);
  assert.equal(current.stderr, ""); // Never replace a partially read list.
  const paths = current.stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const entry = /^\s*"(\/.*)"$/.exec(line);
      assert.ok(entry, "Unrecognized keychain path; search list unchanged.");
      return entry[1];
    });
  if (paths.includes(keychain)) return;
  const added = list("-s", ...paths, keychain);
  assert.equal(added.status, 0, added.stderr);
}

const certificate = (from) => {
  const file = path.join(dir, path.basename(from) + ".pem");
  const found = run("security", "find-certificate", "-c", name, "-p", from);
  assert.equal(found.status, 0, found.stderr);
  fs.writeFileSync(file, found.stdout);
  return file;
};
const fingerprint = (pem) =>
  run("openssl", "x509", "-in", pem, "-noout", "-fingerprint", "-sha256")
    .stdout.replace(/^.*=/, "")
    .replace(/[:\s]/g, "")
    .toLowerCase();

// A tiny app is enough: the requirement comes from the signature, not the size.
function build(label, version, identity) {
  const app = path.join(dir, label + ".app");
  fs.mkdirSync(path.join(app, "Contents/MacOS"), { recursive: true });
  fs.copyFileSync("/usr/bin/true", path.join(app, "Contents/MacOS/app"));
  fs.writeFileSync(
    path.join(app, "Contents/Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>` +
      `<key>CFBundleExecutable</key><string>app</string>` +
      `<key>CFBundleIdentifier</key><string>ai.collectiviq.parachute</string>` +
      `<key>CFBundleVersion</key><string>${version}</string></dict></plist>`,
  );
  const from = identity === "-" ? [] : ["--keychain", keychain];
  const signed = run("codesign", "--force", "--sign", identity, ...from, app);
  assert.equal(signed.status, 0, signed.stderr);
  return app;
}

test.after(() => {
  if (!dir) return;
  const removed = run("/usr/bin/security", "delete-keychain", keychain);
  fs.rmSync(dir, { recursive: true, force: true });
  if (hostedMac) assert.equal(removed.status, 0, removed.stderr);
});

test(
  "the identity script makes a certificate that lasts nine more years",
  only,
  () => {
    const made = make();
    assert.equal(made.status, 0, made.stderr);
    // The last thing it does is say so. If it died there, the keychain would
    // stay behind and the script would refuse to make another.
    assert.match(made.stdout, /Its fingerprint is in /);
    assert.equal(made.stderr, "");
    const pem = certificate(keychain);
    const nineYears = String(9 * 365 * 86400);
    const lasts = run(
      "openssl",
      "x509",
      "-checkend",
      nineYears,
      "-noout",
      "-in",
      pem,
    );
    assert.equal(lasts.status, 0, "The certificate ends too soon.");
    const written = fs.readFileSync(path.join(dir, "print.txt"), "utf8").trim();
    assert.match(written, /^[0-9a-f]{64}$/);
    assert.equal(written, fingerprint(pem));
    registerHostedFixture();
  },
);

test("the identity script never replaces an identity that exists", only, () => {
  const before = fingerprint(certificate(keychain));
  assert.notEqual(make().status, 0);
  assert.equal(fingerprint(certificate(keychain)), before);
});

test(
  "two builds signed with the self-made identity share one requirement",
  only,
  () => {
    const first = build("first", 1, name);
    const second = build("second", 2, name);
    const checked = run(script("check-mac-identity.sh"), first, second);
    assert.equal(checked.status, 0, checked.stderr);
  },
);

test(
  "the identity check refuses a build-specific ad-hoc requirement",
  only,
  () => {
    const first = build("loose-first", 1, "-");
    const second = build("loose-second", 2, "-");
    const checked = run(script("check-mac-identity.sh"), first, second);
    assert.notEqual(checked.status, 0);
    assert.match(checked.stderr, /changes with every build/);
  },
);

// Two kinds of code inside one app, as in the real one: a helper app, and a
// loose program in Resources. Both must be signed before the app around them.
function bundle(label, version = 1) {
  const app = build(label, version, "-");
  const helper = path.join(app, "Contents/Frameworks/Helper.app");
  fs.mkdirSync(path.join(helper, "Contents/MacOS"), { recursive: true });
  fs.copyFileSync("/usr/bin/true", path.join(helper, "Contents/MacOS/Helper"));
  fs.writeFileSync(
    path.join(helper, "Contents/Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>` +
      `<key>CFBundleExecutable</key><string>Helper</string>` +
      `<key>CFBundleIdentifier</key><string>ai.collectiviq.parachute.helper</string>` +
      `</dict></plist>`,
  );
  fs.mkdirSync(path.join(app, "Contents/Resources/speech"), {
    recursive: true,
  });
  fs.copyFileSync(
    "/usr/bin/true",
    path.join(app, "Contents/Resources/speech/server"),
  );
  fs.writeFileSync(path.join(app, "Contents/Resources/model.bin"), "weights");
  return app;
}
const sign = (app, env = {}) =>
  spawnSync(process.execPath, [script("sign-mac.js"), app], {
    encoding: "utf8",
    env: {
      ...process.env,
      PARACHUTE_SIGN_KEYCHAIN: keychain,
      PARACHUTE_SIGN_PASSWORD: "only-for-this-test",
      ...env,
    },
  });
const details = (target) =>
  run("codesign", "--display", "--verbose=4", "--requirements", "-", target);

test("the whole app is signed with the identity, inside out", only, () => {
  const app = bundle("whole");
  const done = sign(app);
  assert.equal(done.status, 0, done.stderr);
  const checked = run("codesign", "--verify", "--deep", "--strict", app);
  assert.equal(checked.status, 0, checked.stderr);
  for (const inside of [
    app,
    path.join(app, "Contents/Frameworks/Helper.app"),
    path.join(app, "Contents/Resources/speech/server"),
  ]) {
    const { stderr, stdout } = details(inside);
    assert.match(stderr, /Authority=Parachute Self-Signed/, inside);
    // The hardened runtime is what keeps other code out of the process.
    assert.match(stderr, /flags=0x10000\(runtime\)/, inside);
    assert.doesNotMatch(stdout + stderr, /cdhash H"/, inside);
  }
});

test("the app keeps the microphone and its other entitlements", only, () => {
  const app = bundle("rights");
  assert.equal(sign(app).status, 0);
  const rights = run(
    "codesign",
    "--display",
    "--entitlements",
    "-",
    "--xml",
    app,
  );
  assert.match(rights.stdout, /com\.apple\.security\.device\.audio-input/);
});

test(
  "a changed payload meets the original signing requirement",
  only,
  async (t) => {
    const installed = bundle("Parachute");
    const candidate = bundle("candidate", 2);
    const payload = (app) => path.join(app, "Contents/Resources/model.bin");
    fs.writeFileSync(payload(candidate), "newer");
    for (const app of [installed, candidate]) {
      const signed = sign(app);
      assert.equal(signed.status, 0, signed.stderr);
    }
    const checked = run(script("check-mac-identity.sh"), installed, candidate);
    assert.equal(checked.status, 0, checked.stderr);

    await t.test(
      "same-path bundle replacement preserves the designation and synthetic preferences",
      { skip: !hostedMac && "disposable hosted macOS only" },
      () => {
        const { saveFile } = require("../app/save-file");
        const { askLess } = require("../app/providers");
        const designation = () => {
          const { status, stdout, stderr } = details(installed);
          assert.equal(status, 0, stderr);
          const dr = /^(?:# )?designated => (.+)$/m.exec(
            `${stdout}\n${stderr}`,
          );
          assert.ok(dr, "Missing designated requirement at the installed path");
          return dr[1];
        };
        const original = designation();
        const profile = path.join(dir, "Library/Application Support/Parachute");
        fs.mkdirSync(profile, { recursive: true });
        const file = path.join(profile, "preferences.json");
        const saved = { sound: false, reviewMode: "all", asksLess: true };
        saveFile(file, JSON.stringify(saved));

        assert.equal(fs.readFileSync(payload(installed), "utf8"), "weights");
        fs.renameSync(installed, path.join(dir, "previous.app"));
        fs.renameSync(candidate, installed);
        assert.equal(fs.readFileSync(payload(installed), "utf8"), "newer");
        assert.equal(designation(), original);
        const verified = run(
          "codesign",
          "--verify",
          "--strict",
          `-R=${original}`,
          installed,
        );
        assert.equal(verified.status, 0, verified.stderr);
        const retained = fs.readFileSync(file, "utf8");
        assert.equal(retained, JSON.stringify(saved));
        assert.deepEqual(askLess(JSON.parse(retained)), saved);
      },
    );
  },
);

test("signing stops with a reason when the identity isn't there", only, () => {
  const app = bundle("nobody");
  const done = sign(app, {
    PARACHUTE_SIGN_KEYCHAIN: path.join(dir, "no-such.keychain-db"),
  });
  assert.notEqual(done.status, 0);
  assert.match(done.stderr, /scripts\/make-mac-identity\.sh/);
  // And it leaves the app as it found it, so nobody ships half a signature.
  assert.match(details(app).stderr, /Signature=adhoc/);
});

test(
  "the committed fingerprint is the real identity's",
  { skip: only.skip || (!fs.existsSync(real) && "the identity isn't here") },
  () => {
    const committed = fs
      .readFileSync(path.join(root, "packaging/mac-identity.txt"), "utf8")
      .trim();
    assert.equal(committed, fingerprint(certificate(real)));
  },
);
