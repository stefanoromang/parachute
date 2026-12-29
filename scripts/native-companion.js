// A packaging hook, not an application or npm install hook. Never execute a packaged file here.
const fs = require("node:fs");
const { dirname, join } = require("node:path");
const { tmpdir } = require("node:os");
const { execFileSync } = require("node:child_process");
const { verifyMachine } = require("./verify-programs");

function target(project, platform, arch) {
  const system = { darwin: "mac", win32: "win", linux: "linux" }[platform];
  const abi = {
    darwin: "apple-darwin",
    win32: "pc-windows-msvc",
    linux: "unknown-linux-gnu",
  }[platform];
  const cpu = { x64: "x86_64", arm64: "aarch64" }[arch];
  if (!system || !cpu)
    throw Error(`Unsupported native target: ${platform} ${arch}.`);
  const name = platform === "win32" ? "parachute.exe" : "parachute";
  return {
    name,
    triple: `${cpu}-${abi}`,
    staged: join(project, "vendor", "rust", `${system}-${arch}`, name),
  };
}

function checkMachine(bytes, platform, arch) {
  if (platform === "win32") return verifyMachine(bytes, arch);
  const arm = arch === "arm64";
  if (
    platform === "darwin" &&
    bytes.length >= 32 &&
    bytes.readUInt32LE(0) === 0xfeedfacf &&
    bytes.readUInt32LE(4) === (arm ? 0x0100000c : 0x01000007) &&
    bytes.readUInt32LE(12) === 2
  )
    return;
  if (
    platform === "linux" &&
    bytes.length >= 64 &&
    bytes.readUInt32BE(0) === 0x7f454c46 &&
    bytes[4] === 2 &&
    bytes[5] === 1 &&
    bytes[6] === 1 &&
    [2, 3].includes(bytes.readUInt16LE(16)) &&
    bytes.readUInt16LE(18) === (arm ? 183 : 62)
  )
    return;
  throw Error(`Expected a native ${platform} ${arch} executable.`);
}

function buildCompanion(project, platform, arch) {
  const { name, triple, staged } = target(project, platform, arch);
  if (platform !== process.platform || arch !== process.arch)
    throw Error(
      `Build on the target ${platform} ${arch}; refusing a host-native substitution.`,
    );
  // A fresh target directory prevents stale or pre-seeded binaries entering the package.
  const work = fs.mkdtempSync(join(tmpdir(), "parachute-rust-build-"));
  try {
    execFileSync(
      "cargo",
      [
        "build",
        "--locked",
        "--offline",
        "--release",
        "-p",
        "parachute-app",
        "--target",
        triple,
        "--target-dir",
        work,
      ],
      { cwd: project, stdio: "inherit", windowsHide: true },
    );
    const file = join(work, triple, "release", name);
    checkMachine(fs.readFileSync(file), platform, arch);
    fs.mkdirSync(dirname(staged), { recursive: true });
    fs.copyFileSync(file, staged);
    console.log(`Built native companion: ${triple} (${name}).`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

// Windows signs extra .exe files while copying them, before afterPack. For a
// signed copy, compare the OS-computed Authenticode image hashes and require a valid signature.
function signedWindowsCopy(original, packaged) {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "if ((Get-AuthenticodeSignature -LiteralPath $env:PARACHUTE_PACKAGED).Status -ne 'Valid') { throw 'Invalid companion signature' }",
    "$a = [string]((Get-AppLockerFileInformation -Path $env:PARACHUTE_ORIGINAL).Hash)",
    "$b = [string]((Get-AppLockerFileInformation -Path $env:PARACHUTE_PACKAGED).Hash)",
    "if ($a -notmatch '^SHA256 0x[0-9a-f]{64}$' -or $a -ne $b) { throw 'Signed native companion differs from the Cargo build' }",
  ].join("; ");
  execFileSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    {
      env: {
        SystemRoot: process.env.SystemRoot,
        PATH: process.env.PATH,
        PARACHUTE_ORIGINAL: original,
        PARACHUTE_PACKAGED: packaged,
      },
      windowsHide: true,
    },
  );
}

function verifyCompanionFile(resources, platform, arch) {
  const name = platform === "win32" ? "parachute.exe" : "parachute";
  const folder = join(resources, "rust");
  const file = join(folder, name);
  const entries = fs.readdirSync(folder, { withFileTypes: true });
  if (
    !fs.lstatSync(folder).isDirectory() ||
    entries.length !== 1 ||
    !entries[0].isFile() ||
    entries[0].name !== name
  )
    throw Error(`Expected only the native companion rust/${name}.`);
  if (
    platform !== "win32" &&
    process.platform !== "win32" &&
    !(fs.statSync(file).mode & 0o111)
  )
    throw Error(`Packaged companion ${name} is not executable.`);
  checkMachine(fs.readFileSync(file), platform, arch);
  return file;
}

function verifyCompanion(resources, platform, arch, project) {
  const { staged } = target(project, platform, arch);
  const file = verifyCompanionFile(resources, platform, arch);
  if (!fs.lstatSync(staged).isFile())
    throw Error(`Missing native build: ${staged}`);
  if (fs.readFileSync(file).equals(fs.readFileSync(staged))) return;
  if (platform === "win32" && process.platform === "win32")
    return signedWindowsCopy(staged, file);
  throw Error("Packaged native companion differs from the Cargo build.");
}

function beforePack({ packager, electronPlatformName, arch }) {
  buildCompanion(
    packager.projectDir,
    electronPlatformName,
    require("builder-util").Arch[arch],
  );
}

if (require.main === module)
  buildCompanion(join(__dirname, ".."), process.platform, process.arch);
module.exports = {
  beforePack,
  buildCompanion,
  verifyCompanion,
  verifyCompanionFile,
};
