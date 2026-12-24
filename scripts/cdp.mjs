import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";

const DEBUG_PORT = Number(process.env.SMOKE_DEBUG_PORT ?? 9333);
const MAC_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const LINUX_CHROMES = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"];

export function chromeBinary(env, platform) {
  if (env.CHROME_BIN) return env.CHROME_BIN;
  if (platform === "darwin") return MAC_CHROME;
  const folders = (env.PATH ?? "").split(delimiter).filter(Boolean);
  return LINUX_CHROMES.find((name) => folders.some((folder) => existsSync(join(folder, name)))) ?? LINUX_CHROMES[0];
}

const CHROME = chromeBinary(process.env, process.platform);
const SHOT_DIR = process.env.SMOKE_SHOTS ?? "";
const WAIT_MS = 20000;

export const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

export class Cdp {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Map();
    socket.addEventListener("message", (message) => {
      const data = JSON.parse(message.data);
      if (data.method) this.handlers.get(data.method)?.(data.params);
      const waiter = this.pending.get(data.id);
      if (!waiter) return;
      this.pending.delete(data.id);
      if (data.error) waiter.reject(new Error(`${waiter.method}: ${data.error.message}`));
      else waiter.resolve(data.result);
    });
  }

  on(method, handler) {
    this.handlers.set(method, handler);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(`page threw: ${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}`);
    return result.result.value;
  }

  async waitFor(expression, label, timeoutMs = WAIT_MS) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        if (await this.evaluate(expression)) return;
      } catch (error) {
        if (Date.now() + 100 >= deadline) throw error;
      }
      await sleep(100);
    }
    throw new Error(`timed out waiting for ${label}`);
  }

  async screenshot(name) {
    if (!SHOT_DIR) return;
    const target = join(SHOT_DIR, name);
    mkdirSync(dirname(target), { recursive: true });
    const { data } = await this.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(target, Buffer.from(data, "base64"));
  }
}

export async function connect(profile) {
  const chrome = spawn(CHROME, [
    "--headless=new", `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${profile}`, "--no-first-run",
    "--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist",
    "--window-size=1000,800", "--autoplay-policy=no-user-gesture-required", "--mute-audio", "--use-fake-device-for-media-stream", "about:blank",
  ], { stdio: "ignore" });
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json();
      const page = targets.find((target) => target.type === "page");
      if (page) {
        const socket = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
          socket.addEventListener("open", resolve);
          socket.addEventListener("error", reject);
        });
        return { chrome, cdp: new Cdp(socket) };
      }
    } catch {
      await sleep(100);
    }
  }
  chrome.kill();
  throw new Error("chrome did not expose a debugging port");
}
