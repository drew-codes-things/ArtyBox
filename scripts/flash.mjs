import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";
import { connect, sleep } from "./cdp.mjs";
import { STREAM_SCENARIOS, runStreamScenario } from "./flash-stream.mjs";
import { runInTime } from "./timelimit.mjs";

const SITE_PORT = Number(process.env.FLASH_SITE_PORT ?? 5217);
const SCENARIO_SECONDS = Number(process.env.FLASH_SCENARIO_SECONDS ?? 180);
const TOTAL_SECONDS = Number(process.env.FLASH_TOTAL_SECONDS ?? 7200);
const LIMIT = 3;
const LARGEST_SAFE_SHARE = 0.25;
const JUDGED_BY_AREA = /starter animation|cover turn 4 a second|^desktop stream /;
const JUDGED_BY_PIXELS = /^\w+ hostile /;
const MOST_HELD_SHARES = [[/^\w+ (scene|speaking mouth|built-in) /, 0], [/starter animation/, 0.1]];
const CELL_PIXELS = Number(process.env.FLASH_CELL_PIXELS ?? 10);
const VIEWPORTS = { desktop: { width: 320, height: 180 }, phone: { width: 180, height: 390 } };
const CAPTION_FRAMES_PER_SECOND = 10;
const CAPTION_FRAMES = 60;
const CAPTION = "A caption sentence that is long enough to cover a good part of the picture for a while. ";
const SPOKEN_CHARS_PER_SECOND = 14;
const REPLY_SECONDS = 3;
const REPLY = CAPTION.repeat(3);

const captionAt = (frame) => {
  const seconds = (frame / CAPTION_FRAMES_PER_SECOND) % REPLY_SECONDS;
  return REPLY.slice(0, 1 + Math.floor(seconds * SPOKEN_CHARS_PER_SECOND));
};
const HELD_FRAME_BRIGHTNESS = 80;
const only = process.argv[2] ? new RegExp(process.argv[2]) : null;
const failures = [];

function judge(name, report) {
  const movementOnly = JUDGED_BY_AREA.test(name) && report.area <= LIMIT && report.share <= LARGEST_SAFE_SHARE;
  const pixelsStaySafe = JUDGED_BY_PIXELS.test(name) && report.area <= LIMIT;
  const isHeldTooOften = MOST_HELD_SHARES.some(([calm, most]) => calm.test(name) && report.held > most * report.frames);
  const passed = ((report.luminance <= LIMIT && report.red <= LIMIT) || movementOnly || pixelsStaySafe) && !isHeldTooOften;
  console.log(`${passed ? "PASS" : "FAIL"} ${name}: flashes/s light ${report.luminance}, red ${report.red}, cells over ${report.cellsOver} of ${report.cells} (${Math.round(report.share * 100)}% of a view field), by area ${report.area}${report.frames ? `, held ${report.held} of ${report.frames} frames, still for ${report.longestStill} at most` : ""}${report.pictures ? `, different pictures ${report.pictures}` : ""}${report.cellsOver > 0 ? `, first at ${report.where.join(" ")}` : ""}`);
  if (!passed) failures.push(name);
}

async function openHarness(cdp, { width, height }) {
  await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await cdp.send("Page.navigate", { url: `http://127.0.0.1:${SITE_PORT}/tests/flash/harness.html?cell=${CELL_PIXELS}` });
  await cdp.waitFor("window.flash !== undefined && window.previousScenario === undefined && window.innerWidth === " + width, "flash harness", 90000);
  await cdp.evaluate("window.previousScenario = true");
}

async function captionScenario(cdp, viewport, background, label) {
  await openHarness(cdp, viewport);
  await cdp.evaluate(`window.flash.captionsBegin(${JSON.stringify(background)}, ${CAPTION_FRAMES_PER_SECOND})`);
  for (let frame = 0; frame < CAPTION_FRAMES; frame += 1) {
    await cdp.evaluate(`window.flash.caption(${JSON.stringify(captionAt(frame))})`);
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
    await cdp.evaluate(`window.flash.captionsFrame(${JSON.stringify(data)})`);
  }
  judge(label, await cdp.evaluate("window.flash.captionsReport()"));
}

async function heldFrameScenario(cdp, viewport, label) {
  await openHarness(cdp, viewport);
  const drawn = await cdp.evaluate("window.flash.holdBrightFrame()");
  await sleep(300);
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
  const brightness = await cdp.evaluate(`window.flash.brightness(${JSON.stringify(data)})`);
  const passed = drawn.join() === "true,true,true,false" && brightness > HELD_FRAME_BRIGHTNESS;
  console.log(`${passed ? "PASS" : "FAIL"} ${label}: drawn ${drawn.join()}, brightness on screen ${brightness.toFixed(0)} of 255`);
  if (!passed) failures.push(label);
}

async function uprightScenario(cdp, viewport, label) {
  await openHarness(cdp, viewport);
  const [top, bottom] = await cdp.evaluate("window.flash.lightAtTopAndBottom()");
  const passed = top === 255 && bottom === 0;
  console.log(`${passed ? "PASS" : "FAIL"} ${label}: top ${top}, bottom ${bottom} of 255`);
  if (!passed) failures.push(label);
}

async function stopBrowser(chrome) {
  const gone = new Promise((resolve) => chrome.once("exit", resolve));
  chrome.kill();
  await gone;
}

async function listJobs(cdp, current) {
  const jobs = [];
  for (const [shape, viewport] of Object.entries(VIEWPORTS)) {
    await openHarness(cdp, viewport);
    for (const name of await cdp.evaluate("window.flash.names()")) {
      const label = `${shape} ${name}`;
      jobs.push({ label, run: async () => {
        const { cdp: page } = current();
        await openHarness(page, viewport);
        judge(label, await page.evaluate(`window.flash.run(${JSON.stringify(name)})`));
      } });
    }
    const held = `${shape} held frame stays on screen`;
    jobs.push({ label: held, run: () => heldFrameScenario(current().cdp, viewport, held) });
    const upright = `${shape} picture is checked the right way up`;
    jobs.push({ label: upright, run: () => uprightScenario(current().cdp, viewport, upright) });
    for (const background of ["beach", "starry"]) {
      const label = `${shape} captions at speaking pace over ${background}`;
      jobs.push({ label, run: () => captionScenario(current().cdp, viewport, background, label) });
    }
  }
  for (const [name, sceneAt] of Object.entries(STREAM_SCENARIOS)) {
    const label = `desktop ${name}`;
    const address = `http://127.0.0.1:${SITE_PORT}/output.html`;
    jobs.push({ label, run: async () => judge(label, await runStreamScenario(current().cdp, VIEWPORTS.desktop, address, sceneAt, CELL_PIXELS)) });
  }
  return jobs.filter(({ label }) => !only || only.test(label));
}

async function main() {
  const site = await createServer({ server: { port: SITE_PORT, host: "127.0.0.1", strictPort: true }, logLevel: "error" });
  await site.listen();
  const profile = mkdtempSync(join(tmpdir(), "artybox-flash-"));
  let session = null;
  const start = async () => {
    session = await connect(profile);
    await session.cdp.send("Page.enable");
  };
  const restart = async () => {
    await stopBrowser(session.chrome);
    await start();
  };
  try {
    await start();
    const jobs = await listJobs(session.cdp, () => session);
    for (const { label, reason } of await runInTime(jobs, { jobSeconds: SCENARIO_SECONDS, totalSeconds: TOTAL_SECONDS, now: Date.now, restart })) {
      console.log(`FAIL ${label}: ${reason}`);
      failures.push(label);
    }
  } finally {
    if (session) await stopBrowser(session.chrome);
    await site.close();
    await sleep(300);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  console.log(failures.length === 0 ? "flash check passed" : `flash check failed: ${failures.length}`);
  process.exit(failures.length === 0 ? 0 : 1);
}

await main();
