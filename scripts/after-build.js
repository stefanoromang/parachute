#!/usr/bin/env node
// What happens after electron-builder has put the app together.
//
// On a Mac: sign the app with Parachute's identity, and with --installers make
// the disk image and the ZIP from the signed app. electron-builder would sign
// first and can't use this identity, so the app is built unpacked and the
// installers are made from it here.
//
//   node scripts/after-build.js [--installers]
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const dist = path.join(root, "dist");
const { version } = require("../package.json");
const run = (program, args, options = {}) =>
  execFileSync(program, args, { stdio: "inherit", cwd: root, ...options });

function mac() {
  const folder = fs
    .readdirSync(dist)
    .find((name) => /^mac(-arm64)?$/.test(name));
  if (!folder) throw Error("There is no Mac build in dist.");
  const arch = folder === "mac" ? "x64" : "arm64";
  const name = fs
    .readdirSync(path.join(dist, folder))
    .find((entry) => entry.endsWith(".app"));
  const app = path.join(dist, folder, name);
  const installers = process.argv.includes("--installers");
  const { sign, hasIdentity } = require("./sign-mac");
  if (!hasIdentity()) {
    // Somebody who builds Parachute for themselves has no identity yet, and
    // neither has a pull request. An installer is never made without one.
    if (installers)
      throw Error(
        "Installers need the signing identity. Make one with scripts/make-mac-identity.sh.",
      );
    console.log(
      `Left ${path.relative(root, app)} unsigned: there is no signing identity here.`,
    );
    return [];
  }
  sign(app);
  console.log(`Signed ${path.relative(root, app)}.`);
  if (!installers) return [];

  const base = `Parachute-${version}-mac-${arch}`;
  const zip = path.join(dist, base + ".zip");
  const dmg = path.join(dist, base + ".dmg");
  for (const file of [zip, dmg]) fs.rmSync(file, { force: true });
  // ditto keeps the signature's extended attributes and symbolic links.
  run("ditto", ["-c", "-k", "--sequesterRsrc", "--keepParent", app, zip]);
  // A folder with the app and a link to Applications, as people expect.
  const stage = fs.mkdtempSync(path.join(dist, "dmg-"));
  try {
    run("ditto", [app, path.join(stage, name)]);
    fs.symlinkSync("/Applications", path.join(stage, "Applications"));
    run("hdiutil", [
      ...["create", "-volname", "Parachute", "-srcfolder", stage],
      ...["-fs", "HFS+", "-format", "UDZO", "-ov", "-quiet", dmg],
    ]);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
  return [zip, dmg];
}

const made = process.platform === "darwin" ? mac() : [];
if (made.length) {
  const sums = made
    .map((file) => {
      const digest = createHash("sha256")
        .update(fs.readFileSync(file))
        .digest("hex");
      return `${digest}  ${path.basename(file)}`;
    })
    .join("\n");
  fs.writeFileSync(path.join(dist, "SHA256SUMS"), sums + "\n");
  console.log(sums);
}
