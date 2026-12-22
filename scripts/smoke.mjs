import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";
import { connect, sleep } from "./cdp.mjs";
import { createFakeBrain } from "./fake-brain.mjs";
import { checkBadgeTouchAndPhoto } from "./smoke-companion.mjs";

const BRAIN_PORT = Number(process.env.SMOKE_BRAIN_PORT ?? 8788);
const SITE_PORT = Number(process.env.SMOKE_SITE_PORT ?? 5199);
const CONNECTION_SITE_PORT = SITE_PORT + 1;
const KEYED_BRAIN_PORT = BRAIN_PORT + 1;
const BRAIN_KEY = "secret-key-for-smoke";
const DESKTOP = { width: 1000, height: 800, mobile: false };
const PHONE = { width: 390, height: 844, mobile: true };
const TAB_LIMIT = 14;
const LONG_CAPTION = "A long caption sentence that keeps going. ".repeat(80);

const failures = [];
function check(name, condition, detail = "") {
  console.log(`${condition ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  if (!condition) failures.push(name);
}

const typeAndSend = (text) => `(() => { const box = document.getElementById("message"); box.value = ${JSON.stringify(text)}; document.getElementById("composer").requestSubmit(); })()`;
const caption = "document.getElementById('captions').textContent";
const FULL_REPLY_END = "How are you getting on today?";
const SPOKEN_MS_PER_CHAR = 30;

const rectOf = (id) => `(() => { const b = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; })()`;
const insideViewport = (rect, viewport) => rect.width > 0 && rect.height > 0 && rect.left >= 0 && rect.top >= 0 && rect.right <= viewport.width && rect.bottom <= viewport.height;
const topmostIs = (id) => `(() => { const b = document.getElementById(${JSON.stringify(id)}); const r = b.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return hit === b || b.contains(hit); })()`;
const visible = (id) => `(() => { const e = document.getElementById(${JSON.stringify(id)}); const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return !e.hidden && s.visibility === "visible" && s.display !== "none" && Number(s.opacity) > 0 && r.width > 0 && r.height > 0; })()`;

async function pressTab(cdp) {
  const key = { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 };
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...key });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
}

async function openPage(cdp, { width, height, mobile }, portrait) {
  await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
  const { identifier } = await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `localStorage.clear(); localStorage.setItem('artybox.portrait', '${portrait ? "1" : "0"}');`,
  });
  await cdp.send("Page.navigate", { url: `http://127.0.0.1:${SITE_PORT}/` });
  await cdp.waitFor("document.body && document.body.dataset.ready === 'true'", "app ready", 90000);
  await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
}

async function checkLoadVrmByKeyboard(cdp, mode) {
  await cdp.evaluate("document.getElementById('camera-toggle').focus()");
  let reached = false;
  for (let presses = 0; presses < TAB_LIMIT && !reached; presses += 1) {
    await pressTab(cdp);
    reached = (await cdp.evaluate("document.activeElement && document.activeElement.id")) === "load-vrm";
  }
  check(`${mode}: Load VRM is reached with Tab`, reached);
}

async function checkLongCaption(cdp, mode, viewport) {
  await cdp.evaluate(`(() => { const c = document.getElementById("captions"); c.textContent = ${JSON.stringify(LONG_CAPTION)}; c.scrollTop = c.scrollHeight; })()`);
  await sleep(200);
  const captions = await cdp.evaluate(rectOf("captions"));
  const header = await cdp.evaluate("document.querySelector('header').getBoundingClientRect().bottom");
  const scrollable = await cdp.evaluate("(() => { const c = document.getElementById('captions'); return c.scrollHeight > c.clientHeight && c.scrollTop > 0; })()");
  check(`${mode}: a long caption stays below the header`, captions.top >= header, `top ${captions.top}, header bottom ${header}`);
  check(`${mode}: a long caption stays on screen`, insideViewport(captions, viewport), JSON.stringify(captions));
  check(`${mode}: a long caption scrolls to its newest text`, scrollable);
  check(`${mode}: AI badge still visible and on top`, (await cdp.evaluate(visible("ai-badge"))) && (await cdp.evaluate(topmostIs("ai-badge"))));
  check(`${mode}: Exit still on top`, await cdp.evaluate(topmostIs("exit")));
  await cdp.screenshot(`${mode}-long-caption.png`);
  await cdp.evaluate("document.getElementById('captions').textContent = ''");
}

async function checkStatusClearOfToolbar(cdp, mode) {
  const apart = await cdp.evaluate(`(() => { const s = document.getElementById("status").getBoundingClientRect(); const t = document.querySelector(".tools").getBoundingClientRect(); return s.top >= t.bottom || s.bottom <= t.top; })()`);
  check(`${mode}: status line does not overlap the toolbar`, apart);
}

const BACKGROUND_SETTLE_MS = 1200;
const SWITCH_ROUNDS = 30;
const SWITCH_SPACING_MS = 350;
const BRAIN_REQUEST_WAIT_MS = 20000;
const PROGRAM_BUDGET = 120;
const MIN_TAP_TARGET_PX = 44;
const DRAWN_FRAMES = 3;
const nextDrawnFrames = `new Promise((resolve) => { let left = ${DRAWN_FRAMES}; const tick = () => { left -= 1; if (left <= 0) resolve(true); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); })`;
const MAX_TOOLBAR_ROWS = 3;
const SIDEWAYS_PHONE = { width: 640, height: 360, mobile: true };
const SLIM_HEADER_PX = 64;
const WIDER_SIDEWAYS_PHONE = { width: 667, height: 375, mobile: true };
const MIN_LIST_PX = 40;
const LISTED_JOBS = 4;
const SAY_NOW_UNCOVERED = `(() => { const b = document.querySelector('[data-part="now"]'); const r = b.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return hit === b || b.contains(hit); })()`;
const WIDE_FONT = "Verdana, 'DejaVu Sans', sans-serif";
const LARGE_TEXT = "17px";
const WIDE_FONT_WIDTHS = [601, 613, 640, 760, 766, 778];
const TURNED_PHONE = { sideways: { width: 667, height: 375, mobile: true }, upright: { width: 375, height: 667, mobile: true } };
const NARROW_PHONES = [320, 360].map((width) => ({ width, height: 640, mobile: true }));
const GL_COUNTER_SOURCE = `(() => { const counts = { created: 0, deleted: 0, programs: 0 }; window.__gl = counts; for (const name of ["WebGLRenderingContext", "WebGL2RenderingContext"]) { const proto = window[name] && window[name].prototype; if (!proto) continue; const makeProgram = proto.createProgram; proto.createProgram = function () { counts.programs += 1; return makeProgram.apply(this, arguments); }; const create = proto.createBuffer; const remove = proto.deleteBuffer; proto.createBuffer = function () { counts.created += 1; return create.apply(this, arguments); }; proto.deleteBuffer = function (buffer) { if (buffer) counts.deleted += 1; return remove.apply(this, arguments); }; } })()`;
const ROW_GAP_PX = 10;
const toolbarRows = `(() => { const tops = [...document.querySelectorAll(".tools > *")].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0).map((r) => r.top).sort((a, b) => a - b); return tops.filter((top, index) => index === 0 || top - tops[index - 1] > ${ROW_GAP_PX}).length; })()`;

async function pressKey(cdp, key, code, keyCode) {
  const event = { key, code, windowsVirtualKeyCode: keyCode };
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...event });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
}

async function checkNoGpuBufferGrowth(cdp, ids) {
  const live = () => cdp.evaluate("window.__gl.created - window.__gl.deleted");
  const programs = () => cdp.evaluate("window.__gl.programs");
  const choose = async (id) => {
    await cdp.evaluate(`(() => { const s = document.getElementById("background"); s.value = ${JSON.stringify(id)}; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    await sleep(SWITCH_SPACING_MS);
    await cdp.evaluate(nextDrawnFrames);
  };
  await choose("starry");
  await choose("starry");
  await cdp.evaluate(nextDrawnFrames);
  const baseline = await live();
  const programsBefore = await programs();
  for (let round = 0; round < SWITCH_ROUNDS; round += 1) await choose(ids[round % ids.length]);
  await choose("starry");
  await cdp.evaluate(nextDrawnFrames);
  const after = await live();
  const compiled = (await programs()) - programsBefore;
  check(`backgrounds: GPU buffers stay balanced over ${SWITCH_ROUNDS} switches`, after === baseline, `live before ${baseline}, after ${after}`);
  check(`backgrounds: shader programs compiled over ${SWITCH_ROUNDS} switches stay within ${PROGRAM_BUDGET}`, compiled <= PROGRAM_BUDGET, `${compiled} compiled`);
}

async function checkBackgrounds(cdp) {
  const counter = await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: GL_COUNTER_SOURCE });
  await openPage(cdp, DESKTOP, false);
  await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: counter.identifier });
  await sleep(1500);
  const ids = await cdp.evaluate("[...document.getElementById('background').options].map((o) => o.value)");
  check("backgrounds: at least five are offered", ids.length >= 5, ids.join(","));
  check("backgrounds: starry night is the default", (await cdp.evaluate("document.getElementById('background').value")) === "starry");
  await cdp.evaluate("document.getElementById('camera-toggle').focus()");
  let reached = false;
  for (let presses = 0; presses < TAB_LIMIT && !reached; presses += 1) {
    await pressTab(cdp);
    reached = (await cdp.evaluate("document.activeElement && document.activeElement.id")) === "background";
  }
  check("backgrounds: the control is reached with Tab", reached);
  const before = await cdp.evaluate("document.getElementById('background').value");
  await pressKey(cdp, "ArrowDown", "ArrowDown", 40);
  await sleep(300);
  const afterKey = await cdp.evaluate("[document.getElementById('background').value, localStorage.getItem('artybox.background')]");
  check("backgrounds: the arrow keys change the background and save it", afterKey[0] !== before && afterKey[0] === ids[1] && afterKey[1] === afterKey[0], JSON.stringify(afterKey));
  await checkNoGpuBufferGrowth(cdp, ids);
  await cdp.evaluate("window.__errors = []; window.addEventListener('error', (e) => window.__errors.push(e.message))");
  const chooseBackground = async (id, shot) => {
    await cdp.evaluate(`(() => { const s = document.getElementById("background"); s.value = ${JSON.stringify(id)}; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    await sleep(BACKGROUND_SETTLE_MS);
    await cdp.screenshot(`backgrounds/${shot}.png`);
  };
  for (const id of ids) {
    await chooseBackground(id, id);
    check(`backgrounds: ${id} is remembered`, (await cdp.evaluate("localStorage.getItem('artybox.background')")) === id);
  }
  await cdp.evaluate("document.getElementById('camera-toggle').click()");
  await sleep(3000);
  for (const id of ids) await chooseBackground(id, `${id}-full`);
  await cdp.evaluate("document.getElementById('camera-toggle').click()");
  const errors = await cdp.evaluate("window.__errors");
  check("backgrounds: switching raised no page errors", errors.length === 0, errors.join(" | "));
  await cdp.evaluate("window.__previousDocument = true");
  await cdp.send("Page.reload");
  await cdp.waitFor("window.__previousDocument === undefined && document.body && document.body.dataset.ready === 'true'", "app ready after reload", 90000);
  const last = ids[ids.length - 1];
  const afterReload = await cdp.evaluate("[document.getElementById('background').value, localStorage.getItem('artybox.background')]");
  check("backgrounds: the choice survives a reload", afterReload[0] === last, JSON.stringify(afterReload));
}

async function phone(cdp) {
  await openPage(cdp, PHONE, false);
  await sleep(800);
  const viewport = await cdp.evaluate("({ width: innerWidth, height: innerHeight })");
  check("phone: viewport is 390 wide", viewport.width === 390, JSON.stringify(viewport));
  await cdp.screenshot("phone-ready.png");
  for (const id of ["send", "exit", "message"]) {
    check(`phone: ${id} is inside the viewport`, insideViewport(await cdp.evaluate(rectOf(id)), viewport), JSON.stringify(await cdp.evaluate(rectOf(id))));
  }
  const shortest = await cdp.evaluate(`Math.min(...[...document.querySelectorAll(".tools > *")].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0).map((r) => r.height))`);
  check(`phone: every toolbar control is at least ${MIN_TAP_TARGET_PX}px tall`, shortest >= MIN_TAP_TARGET_PX, `shortest ${shortest}`);
  const rows = await cdp.evaluate(toolbarRows);
  check(`phone: the toolbar fits in ${MAX_TOOLBAR_ROWS} rows`, rows <= MAX_TOOLBAR_ROWS, `${rows} rows`);
  check("phone: AI badge visible", await cdp.evaluate(visible("ai-badge")));
  check("phone: AI badge inside the viewport", insideViewport(await cdp.evaluate(rectOf("ai-badge")), viewport));
  await checkStatusClearOfToolbar(cdp, "phone");
  await cdp.evaluate(typeAndSend("hello arty"));
  await cdp.waitFor("!document.getElementById('stop').hidden", "stop button", 30000);
  const stop = await cdp.evaluate(rectOf("stop"));
  const send = await cdp.evaluate(rectOf("send"));
  check("phone: Stop is fully inside the viewport", insideViewport(stop, viewport), JSON.stringify(stop));
  check("phone: Send is fully inside the viewport", insideViewport(send, viewport), JSON.stringify(send));
  check("phone: Stop is tappable, nothing covers it", await cdp.evaluate(topmostIs("stop")));
  check("phone: Send is tappable, nothing covers it", await cdp.evaluate(topmostIs("send")));
  await cdp.screenshot("phone-streaming.png");
  await checkLongCaption(cdp, "phone", viewport);
  await cdp.evaluate("document.getElementById('stop').click()");
}

async function phoneNarrow(cdp) {
  for (const viewport of NARROW_PHONES) {
    const name = `phone ${viewport.width}`;
    await openPage(cdp, viewport, false);
    await sleep(800);
    const controls = await cdp.evaluate(`[...document.querySelectorAll(".tools > *")].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0).map((r) => ({ left: r.left, right: r.right, top: r.top, height: r.height }))`);
    check(`${name}: every toolbar control is at least ${MIN_TAP_TARGET_PX}px tall`, controls.every((control) => control.height >= MIN_TAP_TARGET_PX), JSON.stringify(controls.map((control) => control.height)));
    check(`${name}: the toolbar stays one row inside the viewport`, (await cdp.evaluate(toolbarRows)) === 1 && controls.every((control) => control.left >= 0 && control.right <= viewport.width), JSON.stringify(controls));
    await cdp.screenshot(`phone-${viewport.width}.png`);
  }
}

async function sidewaysPhone(cdp) {
  await openPage(cdp, SIDEWAYS_PHONE, false);
  await sleep(800);
  const header = await cdp.evaluate("document.querySelector('header').getBoundingClientRect().bottom");
  check("sideways phone: the header is one slim row", header <= SLIM_HEADER_PX, `header bottom ${header}`);
  for (const id of ["ai-badge", "health", "status", "tools-toggle", "camera-toggle", "mute", "exit"]) {
    check(`sideways phone: ${id} is on screen and uncovered`, insideViewport(await cdp.evaluate(rectOf(id)), SIDEWAYS_PHONE) && (await cdp.evaluate(topmostIs(id))), JSON.stringify(await cdp.evaluate(rectOf(id))));
  }
  await cdp.screenshot("sideways-phone.png");
  await cdp.evaluate("document.getElementById('tools-toggle').click()");
  for (const id of ["load-vrm", "connection", "background"]) {
    check(`sideways phone: Menu shows ${id}`, insideViewport(await cdp.evaluate(rectOf(id)), SIDEWAYS_PHONE) && (await cdp.evaluate(topmostIs(id))), JSON.stringify(await cdp.evaluate(rectOf(id))));
  }
  await cdp.screenshot("sideways-phone-menu.png");
}

async function sidewaysPhoneWithStream(cdp) {
  for (const viewport of [SIDEWAYS_PHONE, WIDER_SIDEWAYS_PHONE]) {
    const name = `sideways phone ${viewport.width} with Hide stream`;
    await openPage(cdp, viewport, false);
    await sleep(800);
    await cdp.evaluate("document.getElementById('stream-pause').hidden = false");
    const header = await cdp.evaluate("document.querySelector('header').getBoundingClientRect().bottom");
    const rows = await cdp.evaluate(toolbarRows);
    const rowTops = await cdp.evaluate(`["ai-badge", "stream-pause"].map((id) => document.getElementById(id).getBoundingClientRect()).map((box) => box.top)`);
    check(`${name}: the header is one row`, rows === 1 && Math.abs(rowTops[0] - rowTops[1]) <= ROW_GAP_PX && header <= SLIM_HEADER_PX, `${rows} rows, tops ${rowTops}, header bottom ${header}`);
    for (const id of ["ai-badge", "stream-pause", "exit"]) {
      check(`${name}: ${id} is on screen and uncovered`, insideViewport(await cdp.evaluate(rectOf(id)), viewport) && (await cdp.evaluate(topmostIs(id))), JSON.stringify(await cdp.evaluate(rectOf(id))));
    }
    await cdp.screenshot(`sideways-phone-stream-${viewport.width}.png`);
  }
}

async function sidewaysPhoneWithWideFont(cdp) {
  await openPage(cdp, SIDEWAYS_PHONE, false);
  await sleep(800);
  await cdp.evaluate(`document.getElementById('stream-pause').hidden = false; document.body.style.fontFamily = ${JSON.stringify(WIDE_FONT)}; document.documentElement.style.fontSize = ${JSON.stringify(LARGE_TEXT)}`);
  for (const width of WIDE_FONT_WIDTHS) {
    await cdp.send("Emulation.setDeviceMetricsOverride", { ...SIDEWAYS_PHONE, width, deviceScaleFactor: 1 });
    await sleep(200);
    const header = await cdp.evaluate("document.querySelector('header').getBoundingClientRect().bottom");
    check(`sideways phone ${width} in a wide font: the header is one slim row`, header <= SLIM_HEADER_PX, `header bottom ${header}`);
    for (const id of ["ai-badge", "stream-pause", "exit"]) {
      check(`sideways phone ${width} in a wide font: ${id} is on screen and uncovered`, insideViewport(await cdp.evaluate(rectOf(id)), { ...SIDEWAYS_PHONE, width }) && (await cdp.evaluate(topmostIs(id))), JSON.stringify(await cdp.evaluate(rectOf(id))));
    }
  }
}

async function jobListBesideFilm(cdp) {
  for (const viewport of NARROW_PHONES) {
    const name = `job list ${viewport.width}`;
    await openPage(cdp, viewport, false);
    await cdp.evaluate("document.getElementById('together-toggle').click()");
    for (let job = 0; job < LISTED_JOBS; job += 1) {
      await cdp.evaluate(typeAndSend("background job approve"));
      await sleep(300);
    }
    await cdp.waitFor("!document.getElementById('jobs-waiting').hidden", "jobs waiting", 40000);
    await cdp.evaluate("document.getElementById('jobs-waiting').click()");
    await sleep(300);
    await cdp.evaluate(`document.querySelector('[data-part="now"]').scrollIntoView({ block: "nearest" })`);
    const list = await cdp.evaluate(rectOf("jobs-panel"));
    check(`${name}: the job list is on screen and readable`, insideViewport(list, viewport) && list.height >= MIN_LIST_PX && (await cdp.evaluate(topmostIs("jobs-panel"))), JSON.stringify(list));
    check(`${name}: Say something now stays uncovered`, await cdp.evaluate(SAY_NOW_UNCOVERED), JSON.stringify([list, await cdp.evaluate(`document.querySelector('[data-part="now"]').getBoundingClientRect().toJSON()`)]));
    await cdp.screenshot(`job-list-${viewport.width}.png`);
    await cdp.evaluate("document.getElementById('stop').click()");
  }
}

async function jobListAfterTurningUpright(cdp) {
  await openPage(cdp, TURNED_PHONE.sideways, false);
  await cdp.evaluate("document.getElementById('together-toggle').click()");
  for (let job = 0; job < LISTED_JOBS; job += 1) {
    await cdp.evaluate(typeAndSend("background job approve"));
    await sleep(300);
  }
  await cdp.waitFor("!document.getElementById('jobs-waiting').hidden", "jobs waiting", 40000);
  await cdp.evaluate("document.getElementById('jobs-waiting').click()");
  await sleep(300);
  await cdp.send("Emulation.setDeviceMetricsOverride", { ...TURNED_PHONE.upright, deviceScaleFactor: 1 });
  await cdp.waitFor("document.getElementById('together').getBoundingClientRect().top >= document.querySelector('header').getBoundingClientRect().bottom", "film panel below the upright header");
  await sleep(700);
  const list = await cdp.evaluate(rectOf("jobs-panel"));
  const film = await cdp.evaluate(rectOf("together"));
  check("turned upright: the job list leaves the film uncovered", list.height >= MIN_LIST_PX && list.top >= film.bottom, JSON.stringify({ list, film }));
  await cdp.screenshot("job-list-turned-upright.png");
  await cdp.evaluate("document.getElementById('stop').click()");
}

async function run(cdp, brain, mode) {
  await openPage(cdp, DESKTOP, mode === "portrait");
  await sleep(1500);
  check(`${mode}: AI disclosure visible`, await cdp.evaluate(visible("ai-badge")));
  check(`${mode}: AI disclosure says AI`, (await cdp.evaluate("document.getElementById('ai-badge').textContent")).includes("AI"));
  check(`${mode}: AI disclosure on top of other elements`, await cdp.evaluate(topmostIs("ai-badge")));
  check(`${mode}: product name is ArtyBox in title and header`, (await cdp.evaluate("document.title")) === "ArtyBox" && (await cdp.evaluate("document.querySelector('header strong').textContent")) === "ArtyBox");
  check(`${mode}: mode attribute`, (await cdp.evaluate("document.body.dataset.mode")) === (mode === "portrait" ? "portrait" : "scene"));
  const notice = await cdp.evaluate("document.getElementById('notice').hidden ? '' : document.getElementById('notice').textContent");
  check(`${mode}: no load notice`, notice === "", notice);
  check(`${mode}: caption box is hidden from screen readers and the live region is separate`, await cdp.evaluate(`(() => { const c = document.getElementById("captions"); const a = document.getElementById("announcer"); return c.getAttribute("aria-hidden") === "true" && !c.hasAttribute("aria-live") && a !== null && a.getAttribute("aria-live") === "polite"; })()`));
  await cdp.screenshot(`${mode}-ready.png`);
  await checkLoadVrmByKeyboard(cdp, mode);
  await checkStatusClearOfToolbar(cdp, mode);
  await checkLongCaption(cdp, mode, DESKTOP);

  if (mode === "scene") {
    await cdp.evaluate("document.getElementById('camera-toggle').click()");
    await sleep(3000);
    await cdp.screenshot("scene-full-length.png");
    await cdp.evaluate("document.getElementById('camera-toggle').click()");
  }

  await cdp.evaluate(`window.__mutations = { captions: 0, announcer: 0 }; window.__statuses = []; for (const key of ["captions", "announcer"]) { const node = document.getElementById(key); if (node) new MutationObserver((records) => { window.__mutations[key] += records.length; }).observe(node, { childList: true, characterData: true, subtree: true }); } new MutationObserver(() => { window.__statuses.push(document.getElementById("status").textContent); }).observe(document.getElementById("status"), { childList: true, characterData: true, subtree: true });`);
  await cdp.evaluate("window.__mouths = []; new MutationObserver(() => window.__mouths.push(document.body.dataset.mouth)).observe(document.body, { attributes: true, attributeFilter: ['data-mouth'] });");
  const speechesBefore = brain.speeches.length;
  await cdp.evaluate(typeAndSend("hello arty"));
  await cdp.waitFor(`${caption}.includes('Hello')`, "reply caption");
  check(`${mode}: caption appears from fake brain`, (await cdp.evaluate(caption)).includes("Hello"), await cdp.evaluate(caption));
  check(`${mode}: stop button shown while replying`, await cdp.evaluate("!document.getElementById('stop').hidden"));
  await cdp.evaluate("document.getElementById('stop').click()");
  const frozen = await cdp.evaluate(caption);
  check(`${mode}: stop cut the reply short`, !frozen.includes("today?"), frozen);
  await cdp.screenshot(`${mode}-stopped.png`);
  await sleep(1200);
  check(`${mode}: stop freezes the caption`, (await cdp.evaluate(caption)) === frozen, frozen);
  check(`${mode}: stop button hidden after stop`, await cdp.evaluate("document.getElementById('stop').hidden"));

  await cdp.evaluate("window.__mutations.captions = 0; window.__mutations.announcer = 0");
  await cdp.evaluate(typeAndSend("check the weather"));
  await cdp.waitFor("document.body.dataset.tool === 'web_search'", "tool status");
  await cdp.waitFor(`${caption}.includes('${FULL_REPLY_END}')`, "full reply", 40000);
  const statuses = await cdp.evaluate("window.__statuses");
  check(`${mode}: tool call showed the checking status`, statuses.includes("Checking: web_search"), JSON.stringify(statuses));
  const mutations = await cdp.evaluate("window.__mutations");
  check(`${mode}: screen reader region changes once per sentence at most`, mutations.announcer <= 5, JSON.stringify(mutations));
  check(`${mode}: full reply captioned`, (await cdp.evaluate(caption)).endsWith(FULL_REPLY_END), await cdp.evaluate(caption));
  await cdp.screenshot(`${mode}-reply.png`);
  const announced = await cdp.evaluate("(document.getElementById('announcer') || { textContent: '' }).textContent");
  check(`${mode}: the finished reply was announced`, announced.includes(FULL_REPLY_END), announced);
  check(`${mode}: the reply was spoken sentence by sentence`, brain.speeches.length - speechesBefore >= 3, JSON.stringify(brain.speeches.slice(speechesBefore)));
  if (mode === "scene") {
    const mouths = await cdp.evaluate("window.__mouths");
    check(`${mode}: the mouth followed the real audio`, mouths.includes("audio") && mouths.at(-1) === "text", JSON.stringify(mouths));
  }

  await exitMidReply(cdp, brain, mode);
  await exitAfterFullReply(cdp, brain, mode);
}

async function exitMidReply(cdp, brain, mode) {
  const requestsBefore = brain.requests.length;
  await cdp.evaluate(typeAndSend("tell me more"));
  for (let waited = 0; brain.requests.length <= requestsBefore; waited += 50) {
    if (waited > BRAIN_REQUEST_WAIT_MS) throw new Error("the fake brain never received the request");
    await sleep(50);
  }
  const abortedBefore = brain.stats.aborted;
  await cdp.evaluate("document.getElementById('exit').click()");
  const atExit = await cdp.evaluate(caption);
  check(`${mode}: exit shows the left-ArtyBox screen`, await cdp.evaluate("!document.getElementById('exited').hidden"));
  await cdp.screenshot(`${mode}-exited.png`);
  await sleep(1500);
  check(`${mode}: exit stops the reply, the caption stays frozen`, (await cdp.evaluate(caption)) === atExit && !atExit.includes("today?"), atExit);
  check(`${mode}: exit hung up the stream to the brain`, brain.stats.aborted > abortedBefore, `${abortedBefore} -> ${brain.stats.aborted}`);
  check(`${mode}: exit leaves the status at Listening`, (await cdp.evaluate("document.getElementById('status').textContent")) === "Listening");
  await checkRoomIsInert(cdp, brain, mode);
  await cdp.evaluate("document.getElementById('reenter').click()");
  check(`${mode}: coming back makes the room active again`, await cdp.evaluate("!document.querySelector('header').inert && !document.querySelector('main').inert"));
}

async function checkRoomIsInert(cdp, brain, mode) {
  check(`${mode}: exit makes the header and controls inert`, await cdp.evaluate("document.querySelector('header').inert && document.querySelector('main').inert"));
  check(`${mode}: exit moves focus to Come back in`, (await cdp.evaluate("document.activeElement.id")) === "reenter");
  await cdp.evaluate("document.getElementById('message').focus(); document.getElementById('ptt').focus();");
  const focused = await cdp.evaluate("document.activeElement.id");
  check(`${mode}: controls behind the overlay cannot take focus`, focused === "reenter", focused);
  const before = brain.requests.length;
  await cdp.evaluate(typeAndSend("typed behind the overlay"));
  await sleep(500);
  check(`${mode}: sending while exited reaches nobody`, brain.requests.length === before, `${before} -> ${brain.requests.length}`);
  const micStarted = await cdp.evaluate(`(() => { const p = document.getElementById("ptt"); p.dispatchEvent(new KeyboardEvent("keydown", { key: " " })); p.dispatchEvent(new PointerEvent("pointerdown")); return p.dataset.active === "true"; })()`);
  check(`${mode}: hold to talk cannot start the microphone while exited`, !micStarted);
}

async function exitAfterFullReply(cdp, brain, mode) {
  await cdp.evaluate(typeAndSend("last one"));
  await cdp.waitFor(`${caption}.includes('${FULL_REPLY_END}')`, "second full reply", 40000);
  await sleep(300);
  await cdp.evaluate("document.getElementById('exit').click()");
  await cdp.evaluate("document.getElementById('reenter').click()");
  await cdp.evaluate("document.getElementById('exit').click()");
  await cdp.evaluate("document.getElementById('reenter').click()");
  const requestsBefore = brain.requests.length;
  await cdp.evaluate(typeAndSend("once more"));
  const deadline = Date.now() + 10000;
  while (brain.requests.length === requestsBefore && Date.now() < deadline) await sleep(50);
  const request = brain.requests.at(-1).messages;
  const fullReplies = request.filter((message) => message.role === "assistant" && message.content === `Hello, I'm Arty. I'm an AI assistant and this is a canned reply from the fake brain. ${FULL_REPLY_END}`);
  check(`${mode}: a request after Exit carries the finished reply exactly once`, fullReplies.length === 2 && request.at(-1).content === "once more", `${fullReplies.length} full replies in the history of ${brain.requests.length} requests`);
  const adjacent = request.some((message, index) => index > 0 && message.role === "assistant" && request[index - 1].role === "assistant");
  check(`${mode}: history never holds two assistant messages in a row`, !adjacent, JSON.stringify(request.map((message) => message.role)));
  await cdp.evaluate("document.getElementById('stop').click()");
}

const FAKE_MIC_SOURCE = `(() => {
  window.__mic = { asked: 0, tracks: [], refuse: false, gain: null, constraints: null };
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    window.__mic.asked += 1;
    window.__mic.constraints = constraints;
    if (window.__mic.refuse) throw new DOMException("refused", "NotAllowedError");
    const context = new AudioContext();
    await context.resume();
    const tone = context.createOscillator();
    const gain = context.createGain();
    gain.gain.value = 0;
    const out = context.createMediaStreamDestination();
    tone.connect(gain).connect(out);
    tone.start();
    window.__mic.gain = gain;
    window.__mic.tracks.push(...out.stream.getTracks());
    return out.stream;
  };
  window.SpeechRecognition = class {
    start() { window.__recognition = this; this.text = ""; }
    say(text) { this.text = text; this.onresult?.({ results: [{ 0: { transcript: text }, isFinal: true }] }); }
    stop() { setTimeout(() => this.onend?.(), 20); }
    abort() {}
  };
})()`;
const VOICE_LEVEL = 0.3;
const SPEAK_FOR_MS = 1200;
const HUSH_FOR_MS = 1400;

const handsFreeState = "document.getElementById('handsfree').dataset.state";
const clickHandsFree = "document.getElementById('handsfree').click()";
const micReleased = "window.__mic.tracks.length > 0 && window.__mic.tracks.every((track) => track.readyState === 'ended')";
const setVoice = (level) => `window.__mic.gain.gain.value = ${level}`;

async function waitForRequest(brain, before) {
  for (let waited = 0; brain.requests.length <= before; waited += 50) {
    if (waited > BRAIN_REQUEST_WAIT_MS) throw new Error("the fake brain never received the request");
    await sleep(50);
  }
}

async function openHandsFreePage(cdp) {
  const fake = await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: FAKE_MIC_SOURCE });
  await openPage(cdp, PHONE, true);
  await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: fake.identifier });
}

async function handsFreePhase(cdp, brain) {
  await openHandsFreePage(cdp);
  const viewport = await cdp.evaluate("({ width: innerWidth, height: innerHeight })");
  await cdp.waitFor("document.getElementById('health').dataset.status === 'ok'", "green health light");
  check("health: the light is green when everything works", true);
  check("health: the light is visible and tappable", (await cdp.evaluate(visible("health"))) && (await cdp.evaluate(topmostIs("health"))));
  check("hands-free: the page says where audio may go before it is first switched on", (await cdp.evaluate("document.body.innerText")).includes("speech service"));
  check("hands-free: off by default and no microphone asked for", (await cdp.evaluate(handsFreeState)) === "off" && (await cdp.evaluate("window.__mic.asked")) === 0);
  check("hands-free: the switch is inside the viewport", insideViewport(await cdp.evaluate(rectOf("handsfree")), viewport));
  await cdp.evaluate(clickHandsFree);
  await cdp.waitFor(`${handsFreeState} === 'listening'`, "listening");
  check("hands-free: says the mic is on", (await cdp.evaluate("document.getElementById('handsfree').textContent")) === "Mic on: listening");
  check("hands-free: asks for echo cancellation", (await cdp.evaluate("window.__mic.constraints.audio.echoCancellation")) === true);
  await cdp.screenshot("handsfree-listening.png");
  await sleep(600);
  const before = brain.requests.length;
  await cdp.evaluate(setVoice(VOICE_LEVEL));
  await cdp.waitFor(`${handsFreeState} === 'hearing'`, "hearing");
  await cdp.evaluate("window.__recognition.say('hello there arty')");
  await cdp.evaluate(setVoice(0));
  await waitForRequest(brain, before);
  await cdp.waitFor("document.body.dataset.state === 'speaking'", "reply to the spoken words", 30000);
  check("hands-free: the finished utterance is sent once", brain.requests.length === before + 1 && brain.requests.at(-1).messages.at(-1).content === "hello there arty", JSON.stringify(brain.requests.at(-1)?.messages.at(-1)));
  const turnId = brain.requests.at(-1).turn_id;
  check("hands-free: the turn is named for the brain", typeof turnId === "string" && turnId.length > 0, String(turnId));
  await sleep(900);
  await cdp.evaluate(setVoice(VOICE_LEVEL));
  await cdp.waitFor("document.getElementById('stop').hidden", "talk-over", 5000);
  const frozen = await cdp.evaluate(caption);
  check("talk-over: speaking over the reply cuts it short", !frozen.includes(FULL_REPLY_END), frozen);
  await sleep(SPEAK_FOR_MS);
  check("talk-over: the caption stays cut and the mouth is not on audio", (await cdp.evaluate(caption)) === frozen && (await cdp.evaluate("document.body.dataset.mouth")) !== "audio", String(await cdp.evaluate(caption)));
  check("talk-over: the brain is told what was heard", brain.stops.length === 1 && brain.stops[0].turnId === turnId && frozen.startsWith(brain.stops[0].heard), JSON.stringify(brain.stops));
  await cdp.evaluate("window.__recognition.say('please stop')");
  await cdp.evaluate(setVoice(0));
  await sleep(HUSH_FOR_MS);
  check("talk-over: what the person said is sent", brain.requests.at(-1).messages.at(-1).content === "please stop", brain.requests.at(-1).messages.at(-1).content);
  await cdp.evaluate("Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange'))");
  check("hands-free: a hidden page switches it off and releases the mic", (await cdp.evaluate(handsFreeState)) === "off" && (await cdp.evaluate(micReleased)));
  await cdp.evaluate("delete document.hidden");
  await cdp.evaluate(`${clickHandsFree}; ${clickHandsFree}; ${clickHandsFree}; ${clickHandsFree}`);
  await sleep(500);
  check("hands-free: rapid on and off leaves it off with the mic released", (await cdp.evaluate(handsFreeState)) === "off" && (await cdp.evaluate(micReleased)));
  await cdp.evaluate(clickHandsFree);
  await cdp.waitFor(`${handsFreeState} === 'listening'`, "listening again");
  await cdp.evaluate("document.getElementById('mute').click()");
  check("hands-free: mute switches it off and releases the mic", (await cdp.evaluate(handsFreeState)) === "off" && (await cdp.evaluate(micReleased)));
  await cdp.evaluate("document.getElementById('mute').click()");
  await cdp.evaluate(clickHandsFree);
  await cdp.waitFor(`${handsFreeState} === 'listening'`, "listening before a refused key");
  await cdp.evaluate(`window.__asked = 0; window.prompt = () => { window.__asked += 1; return null; }; window.__fetch = window.fetch; window.fetch = async () => new Response("{}", { status: 401 }); ${typeAndSend("refuse me")}`);
  await cdp.waitFor("window.__asked > 0", "key prompt");
  await sleep(200);
  check("hands-free: a refused key with the prompt cancelled releases the mic", (await cdp.evaluate(handsFreeState)) === "off" && (await cdp.evaluate(micReleased)));
  await cdp.evaluate("window.fetch = window.__fetch");
  await cdp.evaluate(clickHandsFree);
  await cdp.waitFor(`${handsFreeState} === 'listening'`, "listening before forgetting");
  await cdp.evaluate("window.prompt = () => ''; document.getElementById('connection').click()");
  check("hands-free: forgetting the connection switches it off and releases the mic", (await cdp.evaluate(handsFreeState)) === "off" && (await cdp.evaluate(micReleased)));
  await openHandsFreePage(cdp);
  await cdp.evaluate(clickHandsFree);
  await cdp.waitFor(`${handsFreeState} === 'listening'`, "listening once more");
  await cdp.evaluate("document.getElementById('exit').click()");
  check("hands-free: exit switches it off and releases the mic", (await cdp.evaluate(handsFreeState)) === "off" && (await cdp.evaluate(micReleased)));
  await cdp.evaluate("document.getElementById('reenter').click(); window.__mic.refuse = true");
  await cdp.evaluate(clickHandsFree);
  await cdp.waitFor("document.getElementById('health').dataset.status === 'trouble'", "trouble light");
  await cdp.evaluate("document.getElementById('health').click()");
  const told = await cdp.evaluate("document.getElementById('health-panel').textContent");
  check("health: a blocked mic is explained with what to do", /microphone is blocked/.test(told) && /Allow the microphone/.test(told), told);
  check("health: the explanation leaves Exit uncovered", await cdp.evaluate(topmostIs("exit")));
  await cdp.screenshot("health-trouble.png");
}

const DIALOG_KINDS = [
  ["key", /API key/i],
  ["server", /^Server type/],
  ["model", /model/i],
  ["address", /address/i],
];

async function connectionPhase(cdp, keyed) {
  const url = `http://127.0.0.1:${CONNECTION_SITE_PORT}/`;
  const brainUrl = `http://127.0.0.1:${KEYED_BRAIN_PORT}`;
  const prompts = [];
  const answers = { address: brainUrl, key: BRAIN_KEY };
  cdp.on("Page.javascriptDialogOpening", ({ message, defaultPrompt }) => {
    prompts.push(message);
    const kind = DIALOG_KINDS.find(([, pattern]) => pattern.test(message))?.[0];
    const answer = kind === "address" || kind === "key" ? answers[kind] : defaultPrompt;
    cdp.send("Page.handleJavaScriptDialog", answer === null ? { accept: false } : { accept: true, promptText: answer });
  });
  await cdp.send("Page.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1000, height: 800, deviceScaleFactor: 1, mobile: false });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `localStorage.setItem('artybox.portrait', '1'); window.__notices = []; new MutationObserver(() => { const n = document.getElementById('notice'); if (n) window.__notices.push(n.textContent); }).observe(document, { childList: true, subtree: true, characterData: true });`,
  });
  const load = async (reload) => {
    prompts.length = 0;
    await cdp.evaluate("window.__previousDocument = true");
    if (reload) await cdp.send("Page.reload");
    else await cdp.send("Page.navigate", { url });
    await cdp.waitFor("window.__previousDocument === undefined && document.body && document.body.dataset.ready === 'true'", "connection page ready", 60000);
  };
  const askAndExpectReply = async (text, label) => {
    const before = keyed.requests.length;
    await cdp.evaluate("document.getElementById('captions').textContent = ''");
    await cdp.evaluate(typeAndSend(text));
    await cdp.waitFor(`${caption}.includes('Hello')`, `${label} reply`, 30000);
    return keyed.requests.length - before;
  };

  await load(false);
  check("connection: a new session asks for the address, then the key", prompts.length === 2 && /address/i.test(prompts[0]) && /API key/i.test(prompts[1]), JSON.stringify(prompts));
  check("connection: the first request is accepted", (await askAndExpectReply("hi", "first")) === 1);

  await cdp.evaluate("sessionStorage.clear()");
  await load(true);
  check("connection: a later session with a saved address asks only for the key", prompts.length === 1 && /API key/i.test(prompts[0]), JSON.stringify(prompts));
  check("connection: the request is accepted after the key is entered", (await askAndExpectReply("again", "second")) === 1);

  await cdp.evaluate("sessionStorage.setItem('artybox.api-key', 'wrong-key')");
  await load(true);
  check("connection: a stored key is not asked for again", prompts.length === 0, JSON.stringify(prompts));
  await cdp.evaluate("window.__notices = []; document.getElementById('message').value = 'third'; document.getElementById('composer').requestSubmit();");
  await cdp.waitFor("document.getElementById('notice').textContent.includes('Key saved')", "key re-prompt", 30000);
  const notices = await cdp.evaluate("window.__notices.join(' | ')");
  check("connection: a refused key clears the session key and asks again", prompts.length === 1 && /API key/i.test(prompts[0]), JSON.stringify(prompts));
  check("connection: the refusal message never mentions a local config file", /refused the key/.test(notices) && !/config\.local|local config|public\//i.test(notices), notices);
  check("connection: the new key works", (await askAndExpectReply("fourth", "after refusal")) === 1);

  await cdp.evaluate("localStorage.setItem('artybox.base-url', 'arty.example')");
  answers.address = null;
  await load(true);
  const badNotice = await cdp.evaluate("document.getElementById('notice').textContent");
  check("connection: a bad saved address is reported and offered for correction", prompts.length === 1 && /http/.test(badNotice), `${prompts.length} prompts, ${badNotice}`);
  answers.address = brainUrl;
  prompts.length = 0;
  await cdp.evaluate("document.getElementById('connection').click()");
  await cdp.waitFor("document.getElementById('notice').hidden", "notice cleared after fixing the connection", 20000);
  await cdp.waitFor("!document.getElementById('ai-model').disabled", "reconnected after fixing the connection", 20000);
  const asked = prompts.map((message) => DIALOG_KINDS.find(([, pattern]) => pattern.test(message))?.[0]);
  check("connection: the Connection control fixes the address", asked.join() === "address,key,server,model", JSON.stringify(prompts));
  check("connection: the request is accepted after the fix", (await askAndExpectReply("fifth", "after fix")) === 1);

  answers.address = `http://localhost:${KEYED_BRAIN_PORT}`;
  answers.key = null;
  prompts.length = 0;
  await cdp.evaluate("document.getElementById('connection').click()");
  await cdp.waitFor("localStorage.getItem('artybox.base-url') === " + JSON.stringify(answers.address), "new address saved", 20000);
  check("connection: a new address with the key prompt cancelled does not carry the old key over", (await cdp.evaluate("sessionStorage.getItem('artybox.api-key')")) === "", String(await cdp.evaluate("sessionStorage.getItem('artybox.api-key')")));
  answers.key = BRAIN_KEY;

  answers.address = "";
  await cdp.evaluate("document.getElementById('connection').click()");
  await cdp.waitFor("document.getElementById('notice').textContent.includes('forgotten')", "forget notice", 20000);
  const stored = await cdp.evaluate("[localStorage.getItem('artybox.base-url'), sessionStorage.getItem('artybox.api-key')]");
  check("connection: the Connection control can forget the address and key", stored[0] === null && stored[1] === null, JSON.stringify(stored));
}

async function main() {
  const { server: brainServer, requests, stats, speeches, stops } = createFakeBrain({ delayMs: 40, speakMsPerChar: SPOKEN_MS_PER_CHAR, toolHoldMs: 3000 });
  const brain = { requests, stats, speeches, stops };
  const { server: keyedServer, requests: keyedRequests } = createFakeBrain({ delayMs: 20, apiKey: BRAIN_KEY });
  const keyed = { requests: keyedRequests };
  await new Promise((resolve) => keyedServer.listen(KEYED_BRAIN_PORT, "127.0.0.1", resolve));
  await new Promise((resolve) => brainServer.listen(BRAIN_PORT, "127.0.0.1", resolve));
  process.env.VITE_ARTY_BASE_URL = `http://127.0.0.1:${BRAIN_PORT}`;
  const site = await createServer({ server: { port: SITE_PORT, host: "127.0.0.1", strictPort: true }, logLevel: "error" });
  await site.listen();
  delete process.env.VITE_ARTY_BASE_URL;
  const connectionSite = await createServer({ server: { port: CONNECTION_SITE_PORT, host: "127.0.0.1", strictPort: true }, logLevel: "error" });
  await connectionSite.listen();
  const profile = mkdtempSync(join(tmpdir(), "artybox-smoke-"));
  let session = null;
  try {
    session = await connect(profile);
    await session.cdp.send("Page.enable");
    await session.cdp.send("Runtime.enable");
    await run(session.cdp, brain, "scene");
    await run(session.cdp, brain, "portrait");
    await phone(session.cdp);
    await phoneNarrow(session.cdp);
    await sidewaysPhone(session.cdp);
    await sidewaysPhoneWithStream(session.cdp);
    await sidewaysPhoneWithWideFont(session.cdp);
    await jobListBesideFilm(session.cdp);
    await jobListAfterTurningUpright(session.cdp);
    await handsFreePhase(session.cdp, brain);
    await openPage(session.cdp, DESKTOP, false);
    await checkBadgeTouchAndPhoto(session.cdp, check);
    await checkBackgrounds(session.cdp);
    await connectionPhase(session.cdp, keyed);
  } catch (error) {
    failures.push(error.message);
    console.log(`FAIL ${error.message}`);
  } finally {
    session?.chrome.kill();
    await site.close();
    await connectionSite.close();
    brainServer.close();
    keyedServer.close();
    await sleep(300);
    rmSync(profile, { recursive: true, force: true });
  }
  console.log(failures.length === 0 ? "smoke passed" : `smoke failed: ${failures.length}`);
  process.exit(failures.length === 0 ? 0 : 1);
}

await main();
