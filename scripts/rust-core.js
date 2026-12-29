// Build or verify the exact Rust module that ships in app.asar. No generated JS,
// npm extension, host imports, network fetch or per-platform binary is required.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.join(__dirname, "..");
const dest = path.join(root, "app/rust/parachute-core.wasm");
const flags = process.argv.slice(2);
if (flags.length > 1 || (flags.length && flags[0] !== "--check"))
  throw Error("Usage: node scripts/rust-core.js [--check]");
const target = path.resolve(root, process.env.CARGO_TARGET_DIR || "target");
const out = path.join(
  target,
  "wasm32-unknown-unknown/release/parachute_core.wasm",
);
execFileSync(
  "cargo",
  [
    "build",
    "--offline",
    "--locked",
    "--release",
    "--target",
    "wasm32-unknown-unknown",
    "--target-dir",
    target,
    "-p",
    "parachute-core",
  ],
  { cwd: root, stdio: "inherit" },
);
const bytes = fs.readFileSync(out);
const moduleInfo = new WebAssembly.Module(bytes);
if (WebAssembly.Module.imports(moduleInfo).length !== 0)
  throw Error("The Rust core must not import any host capability.");
if (flags[0] === "--check") {
  if (!fs.existsSync(dest) || !fs.readFileSync(dest).equals(bytes))
    throw Error(
      "The bundled Rust core differs from source. Run npm run rust:build.",
    );
} else {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  // It is app data, not a host executable. Do not inherit rustc's execute bit.
  fs.writeFileSync(dest, bytes);
  fs.chmodSync(dest, 0o644);
}
console.log(
  `${flags.length ? "Verified" : "Built"} app/rust/parachute-core.wasm (${bytes.length} bytes, no host imports).`,
);
