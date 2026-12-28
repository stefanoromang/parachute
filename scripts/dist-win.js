// Makes the Windows installer and archive.
//
// shortcut: electron-builder up to 26.18.1 starts the installer's compiler
// through makensis.cmd, and the quoting that protects .cmd files breaks its
// arguments ("unterminated string parsing line at <command line>"). This
// points it at the same compiler, in the same checked download, directly.
// Drop this file once electron-builder 26.18.2 or later is installed and
// `electron-builder --win nsis` passes on Windows without it.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { getNsisPluginsPath } = require("app-builder-lib/out/toolsets/windows");
const { build } = require("../package.json");

// The folder electron-builder already downloads and checks against its pinned
// hash. Its Plugins folder sits beside the compiler.
async function compilerFolder(find = getNsisPluginsPath) {
  const folder = path.dirname(await find(build.toolsets.nsis));
  const compiler = path.join(folder, "Bin", "makensis.exe");
  if (!fs.existsSync(compiler))
    throw Error(`The installer's compiler isn't at ${compiler}.`);
  return folder;
}

async function main() {
  const env = {
    ...process.env,
    ELECTRON_BUILDER_NSIS_DIR: await compilerFolder(),
  };
  const cli = require.resolve("electron-builder/cli.js");
  const made = spawnSync(
    process.execPath,
    [cli, "--win", "nsis", "zip", "--x64", "--publish", "never"].concat(
      process.argv.slice(2),
    ),
    { stdio: "inherit", env },
  );
  process.exit(made.status ?? 1);
}

if (require.main === module)
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
module.exports = { compilerFolder };
