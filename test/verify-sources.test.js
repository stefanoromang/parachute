const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const { dirname, join } = require("node:path");
const asar = require("@electron/asar");
const {
  verifySources,
  verifyReleaseIdentity,
} = require("../scripts/verify-sources");

async function fixture(t, extra) {
  const dir = fs.mkdtempSync(join(tmpdir(), "parachute-package-"));
  const project = join(dir, "source");
  const archive = join(dir, "app.asar");
  t.after(() => {
    asar.uncache(archive);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.mkdirSync(join(project, "app", "controls"), { recursive: true });
  fs.mkdirSync(join(project, "assets"));
  fs.writeFileSync(join(project, "app", "controls", "review.js"), "original");
  fs.writeFileSync(join(project, "app", "helper.py"), "original");
  fs.writeFileSync(join(project, "assets", "icon.png"), Buffer.from([0, 255]));
  fs.writeFileSync(
    join(project, "package.json"),
    JSON.stringify({
      name: "parachute",
      main: "app/main.js",
      version: "1.2.3",
    }),
  );
  if (extra) fs.writeFileSync(join(project, extra), "fixture");
  await asar.createPackageWithOptions(project, archive, { unpack: "**/*.py" });
  return { project, archive, verify: () => verifySources(archive, project) };
}

test("packaging detects missing, added and same-size changed files", async (t) => {
  const { project, verify } = await fixture(t);
  assert(verify().includes("/app/controls/review.js"));
  const file = join(project, "app", "controls", "review.js");
  fs.writeFileSync(file, "modified");
  assert.throws(verify, /differs from source/);
  fs.writeFileSync(file, "original");
  const missing = join(project, "app", "second.js");
  fs.writeFileSync(missing, "new");
  assert.throws(verify, /Missing application file/);
  fs.unlinkSync(missing);
  fs.unlinkSync(join(project, "assets", "icon.png"));
  assert.throws(verify, /Unexpected packaged source/);
});

test("packaging checks the bytes of the unpacked helper", async (t) => {
  const { archive, verify } = await fixture(t);
  const helper = join(archive + ".unpacked", "app", "helper.py");
  assert(fs.existsSync(helper));
  fs.writeFileSync(helper, "modified");
  assert.throws(verify, /differs from source/);
});

test("packaging rejects private files even when present in the source", async (t) => {
  for (const file of ["app/credentials.json", "assets/signing.PFX"]) {
    const { verify } = await fixture(t, file);
    assert.throws(verify, /Private file in package/);
  }
});

test("packaging verifies external resources against the build inputs", async (t) => {
  const { archive, project } = await fixture(t);
  const output = join(dirname(archive), "parachute.lua");
  const source = join(project, "parachute.lua");
  const check = () => verifySources(archive, project, ["parachute.lua"]);
  fs.writeFileSync(source, "original");
  fs.copyFileSync(source, output);
  check();
  fs.writeFileSync(output, "modified");
  assert.throws(check, /External resource differs/);
});

test("packaging requires the import-free Rust core and the complete BUADive notice, even if the checkout is wrong", async (t) => {
  const verifyPackage = require("../scripts/verify-package");
  const dir = fs.mkdtempSync(join(tmpdir(), "parachute-rust-package-"));
  const project = join(dir, "source");
  const archive = join(dir, "resources", "app.asar");
  t.after(() => {
    asar.uncache(archive);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const rust = join(project, "app", "rust");
  const original = join(__dirname, "..", "app", "rust");
  fs.cpSync(join(__dirname, "..", "app"), join(project, "app"), {
    recursive: true,
  });
  const write = (base, name, contents) => {
    const dest = join(base, name);
    fs.mkdirSync(dirname(dest), { recursive: true });
    fs.writeFileSync(dest, contents);
  };
  write(project, "package.json", JSON.stringify({ main: "app/main.js" }));
  for (const file of [
    "node_modules/tesseract-wasm/dist/tesseract-core.wasm",
    "node_modules/tesseract-wasm/dist/tesseract-core-fallback.wasm",
    "node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz",
  ])
    write(project, file, "fixture");
  for (const file of ["assets/icon.png", "packaging/omarchy/parachute.lua"]) {
    write(project, file, "external fixture");
    write(dirname(archive), file, "external fixture");
  }
  // An inert Linux x64 header; exercise the pack hook without executing a file.
  const elf = Buffer.alloc(64);
  Buffer.from("7f454c46020101", "hex").copy(elf);
  elf.writeUInt16LE(3, 16);
  elf.writeUInt16LE(62, 18);
  write(project, "vendor/rust/linux-x64/parachute", elf);
  write(dirname(archive), "rust/parachute", elf);
  fs.chmodSync(join(dirname(archive), "rust/parachute"), 0o755);
  const check = async () => {
    asar.uncache(archive);
    await asar.createPackageWithOptions(project, archive, {
      pattern: "/{app/**/*,node_modules/**/*,package.json}",
      unpack: "**/*.py",
    });
    await verifyPackage({
      appOutDir: dir,
      electronPlatformName: "linux",
      arch: require("builder-util").Arch.x64,
      packager: { projectDir: project },
    });
  };
  const wasm = "parachute-core.wasm";
  const license = "BUADive-LICENSE.txt";
  await check();
  // A valid Wasm module importing env.f. The pack check must not instantiate it.
  const withImport = Buffer.from(
    "0061736d0100000001040160000002090103656e7601660000",
    "hex",
  );
  for (const [file, data, error] of [
    [wasm, null, /parachute-core\.wasm/],
    [license, null, /BUADive-LICENSE\.txt/],
    [wasm, withImport, /host imports/i],
    [license, "MIT License\n", /BUADive-LICENSE\.txt/],
  ]) {
    const target = join(rust, file);
    if (data === null) fs.unlinkSync(target);
    else fs.writeFileSync(target, data);
    await assert.rejects(check, error);
    fs.copyFileSync(join(original, file), target);
  }
  await check();
  fs.unlinkSync(join(project, "app", "main.js"));
  await assert.rejects(check, /missing app\/main\.js/);
});

test("the downloaded app must match the release tag and reviewed entry point", async (t) => {
  const { archive } = await fixture(t);
  const manifest = { name: "parachute", main: "app/main.js", version: "1.2.3" };
  const check = (tag, source = manifest) =>
    verifyReleaseIdentity(archive, source, tag);
  check("v1.2.3");
  for (const tag of [undefined, "1.2.3", "v1.2.4", "v1.2.3-beta"])
    assert.throws(() => check(tag), /tag/);
  for (const patch of [
    { name: "another" },
    { main: "app/other.js" },
    { version: "1.2.4" },
  ]) {
    const source = { ...manifest, ...patch };
    assert.throws(() => check("v" + source.version, source), /manifest/);
  }
});
