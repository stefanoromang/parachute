const { spawn } = require("node:child_process");
// Windows needs its screen helper built first. That takes about a second, once.
require("./windows-helper").build();
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(
  require("electron"),
  [process.argv[2] || ".", ...process.argv.slice(3)],
  {
    env,
    stdio: "inherit",
  },
);
child.on("exit", (code) => (process.exitCode = code ?? 1));
