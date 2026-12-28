const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// macOS keeps a permission for as long as a new build meets the designated
// requirement of the build that was allowed. A self-made identity gives a
// requirement that stays the same. An unsigned build's changes every time.
const root = path.join(__dirname, "..");
const mac = process.platform === "darwin";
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
  run("security", "delete-keychain", keychain);
  fs.rmSync(dir, { recursive: true, force: true });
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
  "an unsigned build would lose its permissions, and is refused",
  only,
  () => {
    const first = build("loose-first", 1, "-");
    const second = build("loose-second", 2, "-");
    const checked = run(script("check-mac-identity.sh"), first, second);
    assert.notEqual(checked.status, 0);
    assert.match(checked.stderr, /changes with every build/);
  },
);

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
