import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";
import { connect, sleep } from "./cdp.mjs";
import { createFakeBrain } from "./fake-brain.mjs";

const BRAIN_PORT = Number(process.env.SOUND_BRAIN_PORT ?? 8793);
const SITE_PORT = Number(process.env.SOUND_SITE_PORT ?? 5219);
const VIEWPORTS = { desktop: { width: 1000, height: 800, mobile: false }, phone: { width: 390, height: 844, mobile: true } };
const SPOKEN_MS_PER_CHAR = 60;
const COME_BACK_MS = 4000;
const STAY_ASLEEP_MS = 800;

const failures = [];
function check(name, condition, detail = "") {
  console.log(`${condition ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  if (!condition) failures.push(name);
}

const SPY = `(() => {
  localStorage.clear();
  localStorage.setItem('artybox.portrait', '1');
  const sound = { contexts: [], starts: 0, live: 0, most: 0 };
  window.__sound = sound;
  window.AudioContext = class extends AudioContext {
    constructor(...options) {
      super(...options);
      sound.contexts.push(this);
    }
    createBufferSource() {
      const source = super.createBufferSource();
      const start = source.start.bind(source);
      source.start = (...when) => {
        sound.starts += 1;
        sound.live += 1;
        sound.most = Math.max(sound.most, sound.live);
        source.addEventListener('ended', () => { sound.live -= 1; });
        start(...when);
      };
      return source;
    }
  };
})()`;

async function click(cdp, id) {
  const at = await cdp.evaluate(`(() => { const r = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  for (const type of ["mousePressed", "mouseReleased"]) await cdp.send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
}

async function reaches(cdp, expression) {
  try {
    await cdp.waitFor(expression, expression, COME_BACK_MS);
    return true;
  } catch {
    return false;
  }
}

async function phase(cdp, mode, { width, height, mobile }) {
  await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, mobile, deviceScaleFactor: 1 });
  await cdp.send("Page.navigate", { url: `http://127.0.0.1:${SITE_PORT}/` });
  await cdp.waitFor("window.__sound !== undefined && document.body && document.body.dataset.ready === 'true'", "app ready", 90000);
  check(`${mode}: no audio context before a click`, (await cdp.evaluate("__sound.contexts.length")) === 0);
  await cdp.evaluate("document.getElementById('message').value = 'hello arty'");
  await click(cdp, "send");
  check(`${mode}: the reply is heard after the click`, await reaches(cdp, "__sound.starts > 0"));
  const state = "__sound.contexts[0].state";
  await cdp.evaluate("__sound.contexts[0].suspend()");
  check(`${mode}: sound comes back after the system suspends it`, await reaches(cdp, `${state} === 'running'`), await cdp.evaluate(state));
  await cdp.evaluate("Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); __sound.contexts[0].suspend()");
  await sleep(STAY_ASLEEP_MS);
  check(`${mode}: a hidden tab is left alone`, (await cdp.evaluate(state)) === "suspended", await cdp.evaluate(state));
  await cdp.evaluate("delete document.hidden; document.dispatchEvent(new Event('visibilitychange'))");
  check(`${mode}: sound comes back with the tab`, await reaches(cdp, `${state} === 'running'`), await cdp.evaluate(state));
  await cdp.evaluate("document.getElementById('message').value = 'and again'");
  await click(cdp, "send");
  const before = await cdp.evaluate("__sound.starts");
  check(`${mode}: the next reply is heard`, await reaches(cdp, `__sound.starts > ${before}`));
  check(`${mode}: one context and never two sounds at once`, (await cdp.evaluate("__sound.contexts.length")) === 1 && (await cdp.evaluate("__sound.most")) <= 1, JSON.stringify(await cdp.evaluate("({ contexts: __sound.contexts.length, most: __sound.most, starts: __sound.starts })")));
  await click(cdp, "exit");
}

async function stopBrowser(chrome) {
  const gone = new Promise((resolve) => chrome.once("exit", resolve));
  chrome.kill();
  await gone;
}

async function main() {
  const { server: brain } = createFakeBrain({ delayMs: 40, speakMsPerChar: SPOKEN_MS_PER_CHAR });
  await new Promise((resolve) => brain.listen(BRAIN_PORT, "127.0.0.1", resolve));
  process.env.VITE_ARTY_BASE_URL = `http://127.0.0.1:${BRAIN_PORT}`;
  const site = await createServer({ server: { port: SITE_PORT, host: "127.0.0.1", strictPort: true }, logLevel: "error" });
  await site.listen();
  const profile = mkdtempSync(join(tmpdir(), "artybox-sound-"));
  let session = null;
  try {
    session = await connect(profile);
    await session.cdp.send("Page.enable");
    await session.cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: SPY });
    for (const [mode, viewport] of Object.entries(VIEWPORTS)) await phase(session.cdp, mode, viewport);
  } catch (error) {
    failures.push(error.message);
    console.log(`FAIL ${error.message}`);
  } finally {
    if (session) await stopBrowser(session.chrome);
    await site.close();
    brain.close();
    await sleep(300);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  console.log(failures.length === 0 ? "sound check passed" : `sound check failed: ${failures.length}`);
  process.exit(failures.length === 0 ? 0 : 1);
}

await main();
