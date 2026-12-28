#!/usr/bin/env node
// Signs a built Parachute.app with Parachute's own identity.
//
// electron-builder only uses identities that macOS calls valid, and macOS
// never says that of a certificate nobody vouches for. So this signs the app
// itself: every program and helper inside first, then the app around them.
//
//   node scripts/sign-mac.js <Parachute.app>
//
// PARACHUTE_SIGN_KEYCHAIN names the keychain with the identity, and
// PARACHUTE_SIGN_PASSWORD opens it. On the computer that made the identity,
// both are found without being set.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const name = "Parachute Self-Signed";
const entitlements = path.join(
  __dirname,
  "..",
  "packaging",
  "entitlements.mac.plist",
);
// Nothing this starts needs the keychain's password, so none of it is given
// the password.
const run = (program, args, options = {}) => {
  const { PARACHUTE_SIGN_PASSWORD: _, ...env } = process.env;
  return execFileSync(program, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env,
    ...options,
  });
};

// Everything macOS loads as code: Mach-O files and the bundles around them.
function isProgram(file) {
  const handle = fs.openSync(file, "r");
  try {
    const head = Buffer.alloc(4);
    if (fs.readSync(handle, head, 0, 4, 0) < 4) return false;
    return [0xfeedfacf, 0xcffaedfe, 0xcafebabe, 0xbebafeca].includes(
      head.readUInt32BE(0),
    );
  } finally {
    fs.closeSync(handle);
  }
}
const isBundle = (folder) => /\.(app|framework|xpc|plugin)$/.test(folder);

// Deepest first. A signature covers what's inside, so the inside is signed
// before the outside, and nothing is signed twice out of order.
function codeIn(app) {
  const found = [];
  const walk = (folder) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const at = path.join(folder, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        walk(at);
        if (isBundle(at)) found.push(at);
      } else if (entry.isFile() && isProgram(at)) {
        // A bundle's own program is signed with the bundle.
        const inMacOS = path.basename(folder) === "MacOS";
        if (!inMacOS) found.push(at);
      }
    }
  };
  walk(app);
  return found;
}

const keychainFile = () =>
  process.env.PARACHUTE_SIGN_KEYCHAIN ||
  path.join(os.homedir(), "Library/Keychains/parachute-signing.keychain-db");
// Whether this computer has the keychain at all. Opening it comes later.
const hasIdentity = () => fs.existsSync(keychainFile());

function keychain(run) {
  const file = keychainFile();
  if (!fs.existsSync(file))
    throw Error(
      `The signing keychain isn't at ${file}.\n` +
        "Make the identity once with scripts/make-mac-identity.sh, or point " +
        "PARACHUTE_SIGN_KEYCHAIN at the keychain that has it.",
    );
  let password = process.env.PARACHUTE_SIGN_PASSWORD;
  if (!password)
    try {
      password = run("security", [
        "find-generic-password",
        "-s",
        "parachute-signing",
        "-w",
      ]).trim();
    } catch {
      throw Error(
        "Set PARACHUTE_SIGN_PASSWORD to the password of the signing keychain.",
      );
    }
  // An unlocked keychain signs without a dialog. security takes the password
  // as an argument only, so other programs of this user can see it briefly.
  try {
    run("security", ["unlock-keychain", "-p", password, file]);
  } catch {
    // The failure's own words repeat the command, password and all.
    throw Error(`The password didn’t open the signing keychain at ${file}.`);
  }
  const listed = run("security", ["find-identity", "-p", "codesigning", file]);
  if (!listed.includes(`"${name}"`))
    throw Error(`${file} has no identity called “${name}”.`);
  return file;
}

function sign(app, start = run) {
  if (!fs.existsSync(path.join(app, "Contents", "Info.plist")))
    throw Error(`${app} isn't an app.`);
  const file = keychainFile();
  try {
    // Find the identity before the first change, so a failure leaves the app
    // as it was.
    const from = keychain(start);
    const base = ["--force", "--sign", name, "--keychain", from];
    // --timestamp=none: Apple's timestamp server only answers for its own
    // certificates. --options runtime turns on the hardened runtime.
    const hardened = [...base, "--options", "runtime", "--timestamp=none"];
    for (const inside of codeIn(app))
      start("codesign", [...hardened, "--entitlements", entitlements, inside]);
    start("codesign", [...hardened, "--entitlements", entitlements, app]);
    start("codesign", ["--verify", "--deep", "--strict", app]);
  } finally {
    // Left open, any program of this user could sign as Parachute.
    if (fs.existsSync(file))
      try {
        start("security", ["lock-keychain", file]);
      } catch {}
  }
}

if (require.main === module) {
  const app = process.argv[2];
  if (!app) {
    console.error("Usage: node scripts/sign-mac.js <Parachute.app>");
    process.exit(2);
  }
  try {
    sign(path.resolve(app));
    console.log(`Signed ${app} as “${name}”.`);
  } catch (error) {
    console.error(error.stderr?.toString().trim() || error.message);
    process.exit(1);
  }
}
module.exports = { sign, codeIn, hasIdentity, run };
