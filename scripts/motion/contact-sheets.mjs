import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { connect } from "../cdp.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const PORT = Number(process.env.SHEET_PORT ?? 5237);
const CLIPS_PER_SHEET = 5;
const VIEWS = { front: 0, side: 60 };
const CHARACTERS = ["default", "placeholder"];

const output = process.argv[2];
if (!output || resolve(output).startsWith(resolve(ROOT))) throw new Error("give an output folder outside the repository");
mkdirSync(output, { recursive: true });

const clips = readdirSync(join(ROOT, "public", "animations")).filter((file) => file.endsWith(".vrma")).map((file) => file.slice(0, -".vrma".length)).sort();
const server = await createServer({ root: ROOT, server: { port: PORT, strictPort: true, host: "127.0.0.1" }, logLevel: "error" });
await server.listen();
const profile = mkdtempSync(join(tmpdir(), "artybox-sheets-"));
const { chrome, cdp } = await connect(profile);
try {
  await cdp.send("Page.navigate", { url: `http://127.0.0.1:${PORT}/scripts/motion/sheet.html` });
  await cdp.waitFor("typeof window.drawSheet === 'function'", "sheet page", 90000);
  for (const character of CHARACTERS) {
    for (const [view, yaw] of Object.entries(VIEWS)) {
      for (let start = 0; start < clips.length; start += CLIPS_PER_SHEET) {
        const url = await cdp.evaluate(`window.drawSheet(${JSON.stringify(character)}, ${JSON.stringify(clips.slice(start, start + CLIPS_PER_SHEET))}, ${yaw})`);
        const file = join(output, `${character}-${view}-${start / CLIPS_PER_SHEET + 1}.png`);
        writeFileSync(file, Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
        console.log(file);
      }
    }
  }
} finally {
  chrome.kill();
  await server.close();
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
