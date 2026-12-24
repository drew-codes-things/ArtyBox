import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const COMMAND = fileURLToPath(new URL("./check-command.mjs", import.meta.url));
const ROOT = fileURLToPath(new URL("..", import.meta.url));

const { module } = await runnerImport(COMMAND, { root: ROOT, configFile: false, envFile: false, logLevel: "error" });
const { lines, exitCode } = module.runCheck(process.argv.slice(2));
for (const line of lines) console.log(line);
process.exitCode = exitCode;
