import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PAGE_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const PERSONAL_SETTINGS = ["VITE_ARTY_BASE_URL", "VITE_ARTY_MODEL", "VITE_ARTY_VRM_URL", "VITE_ARTYBOX_HOSTED"];

const viteEntry = join(dirname(createRequire(join(PAGE_ROOT, "package.json")).resolve("vite/package.json")), "bin", "vite.js");
const env = { ...process.env, ARTYBOX_BASE: "/", ...Object.fromEntries(PERSONAL_SETTINGS.map((name) => [name, ""])) };
const { status, error } = spawnSync(process.execPath, [viteEntry, "build"], { cwd: PAGE_ROOT, env, stdio: "inherit" });
if (error) throw error;
process.exit(status ?? 1);
