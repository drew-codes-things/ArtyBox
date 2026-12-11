import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const port = process.env.PORT ?? "8787";
const env = { ...process.env, PORT: port, VITE_ARTY_BASE_URL: `http://127.0.0.1:${port}` };
const viteEntry = join(dirname(createRequire(import.meta.url).resolve("vite/package.json")), "bin", "vite.js");
const children = [
  spawn(process.execPath, ["scripts/fake-brain.mjs"], { env, stdio: "inherit" }),
  spawn(process.execPath, [viteEntry], { env, stdio: "inherit" }),
];

function shutdown() {
  for (const child of children) child.kill("SIGTERM");
}

for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, shutdown);
for (const child of children) child.on("exit", shutdown);
