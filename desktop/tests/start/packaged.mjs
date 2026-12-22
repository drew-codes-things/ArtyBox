import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Cdp, sleep } from "../../../scripts/cdp.mjs";
import { startStrictServer } from "./server.mjs";

const PACKED = fileURLToPath(new URL("../../dist", import.meta.url));
const OTHER_ARCH = process.arch === "x64" ? "" : `-${process.arch}`;
const PROGRAMS = {
  win32: `win${OTHER_ARCH}-unpacked/ArtyBox.exe`,
  linux: `linux${OTHER_ARCH}-unpacked/artybox-desktop`,
  darwin: `mac${OTHER_ARCH}/ArtyBox.app/Contents/MacOS/ArtyBox`,
};
const PROGRAM = process.env.ARTYBOX_PROGRAM ?? join(PACKED, PROGRAMS[process.platform]);
const TEXTS = join(dirname(PROGRAM), process.platform === "darwin" ? ".." : ".");
const DEBUG_PORT = Number(process.env.SMOKE_DEBUG_PORT ?? 9377);
const WAIT_MS = 60000;
const KEY = `made-up-${randomBytes(24).toString("hex")}`;

async function pageAt(address) {
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    const targets = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`).then((response) => response.json()).catch(() => []);
    const found = targets.find((target) => target.url === address);
    if (found) {
      const socket = new WebSocket(found.webSocketDebuggerUrl);
      await new Promise((resolve, reject) => {
        socket.addEventListener("open", resolve);
        socket.addEventListener("error", reject);
      });
      return { cdp: new Cdp(socket), socket };
    }
    await sleep(200);
  }
  throw new Error(`timed out waiting for ${address}`);
}

async function answer(value) {
  const { cdp, socket } = await pageAt("artybox://ask/");
  await cdp.waitFor("document.getElementById('message')?.textContent", "the question");
  const closed = new Promise((resolve) => socket.addEventListener("close", resolve));
  void cdp.evaluate(`document.getElementById("answer").value = ${JSON.stringify(value)}; document.getElementById("ask").requestSubmit()`).catch(() => undefined);
  await closed;
}

test("the licence texts are packed with the program", () => {
  assert.ok(existsSync(PROGRAM), `pack the program first: npm run pack:folder makes ${PROGRAM}`);
  const texts = { LICENSE: /Apache License/, NOTICE: /ArtyBox/, "licenses/three.txt": /three\.js authors/, "licenses/three-vrm.txt": /pixiv/, "licenses/three-vrm-animation.txt": /pixiv/ };
  for (const [name, words] of Object.entries(texts)) assert.match(readFileSync(join(TEXTS, name), "utf8"), words, name);
});

test("the packaged program starts hidden, connects and shows its page", async () => {
  const folder = mkdtempSync(join(tmpdir(), "artybox-packaged-"));
  const data = join(folder, "data");
  mkdirSync(data);
  writeFileSync(join(data, "settings.json"), '{"startHidden":true}');
  const { server, seen, address } = await startStrictServer(KEY);
  const program = spawn(PROGRAM, [`--user-data-dir=${data}`, `--remote-debugging-port=${DEBUG_PORT}`, "--mute-audio", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"], { stdio: "ignore" });
  const ended = new Promise((resolve) => program.once("exit", resolve));
  try {
    await answer(address);
    await answer(KEY);
    await answer("");
    const { cdp } = await pageAt("artybox://app/");
    await cdp.waitFor("document.body?.dataset.ready === 'true'", "the page", WAIT_MS);
    assert.equal(await cdp.evaluate("document.body.dataset.mode"), "scene");
    assert.match(await cdp.evaluate("document.getElementById('notice').textContent"), /Plain chat server mode/);
    assert.ok(seen.some((request) => request.url === "/v1/models" && request.authorization === `Bearer ${KEY}`));
    if (process.env.HOLD_MS) await sleep(Number(process.env.HOLD_MS));
  } finally {
    program.kill();
    await ended;
    server.close();
    rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  }
});
