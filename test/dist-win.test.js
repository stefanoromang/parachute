const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { compilerFolder } = require("../scripts/dist-win");
const pack = require("../package.json");

// A download laid out the way electron-builder's is: Plugins beside Bin.
function download(withCompiler) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parachute-nsis-"));
  fs.mkdirSync(path.join(dir, "windows", "Plugins"), { recursive: true });
  if (withCompiler) {
    fs.mkdirSync(path.join(dir, "windows", "Bin"));
    fs.writeFileSync(path.join(dir, "windows", "Bin", "makensis.exe"), "");
  }
  return dir;
}

test("the Windows installer is made through the script that avoids the .cmd file", () => {
  assert.equal(
    pack.scripts["dist:win"],
    "npm run servers && node scripts/dist-win.js",
  );
});

test("the installer's compiler is the one in electron-builder's own download", async (t) => {
  const dir = download(true);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const asked = [];
  const folder = await compilerFolder(async (toolset) => {
    asked.push(toolset);
    return path.join(dir, "windows", "Plugins");
  });
  assert.equal(folder, path.join(dir, "windows"));
  // The same pinned toolset the build uses, so its hash check still applies.
  assert.deepEqual(asked, [pack.build.toolsets.nsis]);
});

test("a download without the compiler stops the build instead of guessing", async (t) => {
  const dir = download(false);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  await assert.rejects(
    compilerFolder(async () => path.join(dir, "windows", "Plugins")),
    /compiler isn't at .*makensis\.exe/,
  );
});
