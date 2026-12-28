const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const signing = require("../scripts/sign-mac");

// A folder shaped like an app, and a file standing in for the keychain. No
// keychain is opened here: the commands are written down instead of run.
function stage(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parachute-sign-"));
  const before = { ...process.env };
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    for (const name of ["PARACHUTE_SIGN_KEYCHAIN", "PARACHUTE_SIGN_PASSWORD"])
      if (before[name] === undefined) delete process.env[name];
      else process.env[name] = before[name];
  });
  const app = path.join(dir, "Sample.app");
  fs.mkdirSync(path.join(app, "Contents"), { recursive: true });
  fs.writeFileSync(path.join(app, "Contents", "Info.plist"), "");
  const keychain = path.join(dir, "sample.keychain-db");
  fs.writeFileSync(keychain, "");
  process.env.PARACHUTE_SIGN_KEYCHAIN = keychain;
  process.env.PARACHUTE_SIGN_PASSWORD = "sample-password-123";
  return { app, keychain };
}
function recorder(fails) {
  const calls = [];
  const run = (program, args) => {
    calls.push([program, ...args]);
    const step = program + " " + args[0];
    if (step === fails)
      throw Error("Command failed: " + [program, ...args].join(" "));
    return step === "security find-identity"
      ? '1) 0A1B "Parachute Self-Signed"'
      : "";
  };
  return { calls, run };
}
const step = (calls, name) =>
  calls.findIndex(([program, first]) => program + " " + first === name);

test("the keychain is locked again once the app is signed", (t) => {
  const { app, keychain } = stage(t);
  const { calls, run } = recorder();
  signing.sign(app, run);
  assert.deepEqual(calls.at(-1), ["security", "lock-keychain", keychain]);
  assert.ok(step(calls, "security unlock-keychain") >= 0);
  assert.ok(
    step(calls, "security unlock-keychain") < step(calls, "codesign --force"),
  );
});

test("the keychain is locked again when signing fails", (t) => {
  const { app, keychain } = stage(t);
  const { calls, run } = recorder("codesign --force");
  assert.throws(() => signing.sign(app, run), /codesign/);
  assert.deepEqual(calls.at(-1), ["security", "lock-keychain", keychain]);
});

test("a password that doesn't open the keychain is never repeated", (t) => {
  const { app } = stage(t);
  const { run } = recorder("security unlock-keychain");
  assert.throws(
    () => signing.sign(app, run),
    (error) =>
      !String(error.stack).includes("sample-password-123") &&
      /didn’t open/.test(error.message),
  );
});

test("the programs it starts are not given the password", (t) => {
  stage(t);
  const seen = signing.run(process.execPath, [
    "-e",
    "process.stdout.write(String(process.env.PARACHUTE_SIGN_PASSWORD))",
  ]);
  assert.equal(seen, "undefined");
});
