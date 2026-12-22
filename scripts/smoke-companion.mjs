import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sleep } from "./cdp.mjs";

const TAP_HEIGHTS = { head: 0.33, body: 0.75 };
const REACTION_FRAMES = 18;
const SETTLE_FRAMES = 25;
const FRAME_TIMEOUT_MS = 90000;
const badge = "document.getElementById('status-badge')";
const announced = "document.getElementById('touch-announcer').textContent";

const send = (text) => `(() => { const box = document.getElementById("message"); box.value = ${JSON.stringify(text)}; document.getElementById("composer").requestSubmit(); })()`;
const click = (id) => `document.getElementById(${JSON.stringify(id)}).click()`;
const choose = (id, value) => `(() => { const s = document.getElementById(${JSON.stringify(id)}); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event("input", { bubbles: true })); })()`;

async function drawFrames(cdp, count) {
  await cdp.evaluate(`(() => { window.__framesLeft = ${count}; const step = () => { window.__framesLeft -= 1; if (window.__framesLeft > 0) requestAnimationFrame(step); }; requestAnimationFrame(step); })()`);
  await cdp.waitFor("window.__framesLeft <= 0", `${count} drawn frames`, FRAME_TIMEOUT_MS);
}

async function mouse(cdp, type, x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
}

async function tapAt(cdp, x, y) {
  await mouse(cdp, "mousePressed", x, y);
  await mouse(cdp, "mouseReleased", x, y);
}

async function checkBadge(cdp, check) {
  await cdp.evaluate(send("check the weather"));
  await cdp.waitFor(`!${badge}.hidden && ${badge}.dataset.activity === 'thinking'`, "thinking badge");
  await sleep(300);
  await cdp.screenshot("badge-thinking.png");
  await cdp.waitFor(`${badge}.dataset.activity === 'searching'`, "searching badge");
  await sleep(100);
  await cdp.screenshot("badge-searching.png");
  check("badge: a tool call shows its own icon", true);
  await cdp.evaluate(click("stop"));
  await drawFrames(cdp, 2);
  check("badge: Stop clears it by the next frame", await cdp.evaluate(`${badge}.hidden`));
  await cdp.evaluate(click("camera-toggle"));
  await drawFrames(cdp, SETTLE_FRAMES);
  await cdp.evaluate(send("check again"));
  await cdp.waitFor(`!${badge}.hidden`, "full length badge");
  await sleep(300);
  await cdp.screenshot("badge-full-length.png");
  await cdp.waitFor(`${badge}.hidden`, "badge gone once the reply arrives", 40000);
  check("badge: hidden once the reply arrives", true);
  await cdp.evaluate(`${click("stop")}; ${click("camera-toggle")}`);
  await cdp.evaluate(click("status-badge-setting"));
  await cdp.evaluate(send("check once more"));
  await drawFrames(cdp, 2);
  check("badge: turned off in settings it stays hidden", await cdp.evaluate(`${badge}.hidden && localStorage.getItem('artybox.status-badge') === '0'`));
  await cdp.evaluate(`${click("stop")}; ${click("status-badge-setting")}`);
  await drawFrames(cdp, SETTLE_FRAMES);
}

async function checkTouch(cdp, check) {
  const size = await cdp.evaluate("({ width: innerWidth, height: innerHeight })");
  const middle = size.width / 2;
  await mouse(cdp, "mousePressed", middle, size.height * TAP_HEIGHTS.head);
  await mouse(cdp, "mouseMoved", middle + 60, size.height * TAP_HEIGHTS.head);
  await mouse(cdp, "mouseReleased", middle + 60, size.height * TAP_HEIGHTS.head);
  check("touch: an orbit drag is not a tap", (await cdp.evaluate(announced)) === "");
  await cdp.evaluate(click("view-reset"));
  await drawFrames(cdp, SETTLE_FRAMES);
  await tapAt(cdp, middle, size.height * TAP_HEIGHTS.head);
  await drawFrames(cdp, 7);
  check("touch: a tap on the head reacts", /head/.test(await cdp.evaluate(announced)), await cdp.evaluate(announced));
  await cdp.screenshot("touch-head.png");
  await drawFrames(cdp, REACTION_FRAMES);
  await cdp.evaluate("document.getElementById('touch-announcer').textContent = ''");
  await tapAt(cdp, middle, size.height * TAP_HEIGHTS.body);
  check("touch: a tap on the body reacts differently", /hop/.test(await cdp.evaluate(announced)), await cdp.evaluate(announced));
  await drawFrames(cdp, REACTION_FRAMES);
  await cdp.evaluate("document.getElementById('touch-announcer').textContent = ''");
  await tapAt(cdp, 40, size.height * TAP_HEIGHTS.body);
  check("touch: a tap on the background does nothing", (await cdp.evaluate(announced)) === "");
  await cdp.evaluate("document.querySelector('[data-touch=\"arm\"]').focus()");
  check("touch: the keyboard buttons show when focused", await cdp.evaluate("document.querySelector('[data-touch=\"arm\"]').getBoundingClientRect().width > 40"));
  await cdp.evaluate("document.activeElement.click()");
  check("touch: the keyboard button reacts", /arm/.test(await cdp.evaluate(announced)));
  await drawFrames(cdp, 7);
  await cdp.screenshot("touch-arm.png");
  await cdp.evaluate("document.activeElement.blur()");
  await drawFrames(cdp, REACTION_FRAMES);
}

async function savedPhoto(cdp, folder) {
  await cdp.evaluate(click("photo-save"));
  await cdp.waitFor("document.getElementById('photo-status').textContent.includes('download')", "photo download requested");
  for (let waited = 0; waited < 5000; waited += 100) {
    const name = readdirSync(folder).find((file) => file.endsWith(".png"));
    if (name) return readFileSync(join(folder, name));
    await sleep(100);
  }
  return null;
}

const cornerAlpha = (bytes) => `(async () => { const image = await createImageBitmap(new Blob([Uint8Array.from(atob(${JSON.stringify(bytes)}), (c) => c.charCodeAt(0))], { type: "image/png" })); const canvas = new OffscreenCanvas(image.width, image.height); const context = canvas.getContext("2d"); context.drawImage(image, 0, 0); return context.getImageData(2, 2, 1, 1).data[3]; })()`;

const graphicsContext = (method) => `(() => { window.__lose ??= document.getElementById("stage").getContext("webgl2").getExtension("WEBGL_lose_context"); window.__lose.${method}(); })()`;

async function checkLostPicture(cdp, check) {
  await cdp.evaluate(graphicsContext("loseContext"));
  await cdp.evaluate(click("photo-save"));
  await cdp.waitFor("document.getElementById('photo-status').textContent.startsWith('Could not save')", "refused photo");
  const status = await cdp.evaluate("document.getElementById('photo-status').textContent");
  check("photo: a lost graphics context is reported, not downloaded", status.includes("lost its graphics context"), status);
  await cdp.evaluate(graphicsContext("restoreContext"));
  await drawFrames(cdp, 3);
}

async function checkPhoto(cdp, check) {
  const folder = mkdtempSync(join(tmpdir(), "artybox-photo-"));
  try {
    await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: folder });
    const before = await cdp.evaluate("document.getElementById('camera-toggle').getAttribute('aria-pressed')");
    await cdp.evaluate(click("photo-open"));
    check("photo: the interface is hidden", await cdp.evaluate("getComputedStyle(document.getElementById('bar')).display === 'none' && getComputedStyle(document.getElementById('composer')).display === 'none'"));
    check("photo: focus moves to the pose control", (await cdp.evaluate("document.activeElement.id")) === "photo-pose");
    await cdp.evaluate(`${choose("photo-pose", "wave")}; ${choose("photo-expression", "happy")}; ${choose("photo-backdrop", "clear")}`);
    await cdp.evaluate(click("zoom-out"));
    await cdp.evaluate(click("zoom-out"));
    await cdp.evaluate(click("zoom-out"));
    await drawFrames(cdp, SETTLE_FRAMES);
    await cdp.screenshot("photo-mode.png");
    const png = await savedPhoto(cdp, folder);
    check("photo: a PNG is downloaded", png !== null && png.subarray(1, 4).toString() === "PNG");
    if (png) {
      if (process.env.SMOKE_SHOTS) await import("node:fs").then(({ writeFileSync }) => writeFileSync(join(process.env.SMOKE_SHOTS, "saved-photo.png"), png));
      const alpha = await cdp.evaluate(cornerAlpha(png.toString("base64")));
      check("photo: the see-through background is transparent in the file", alpha === 0, `alpha ${alpha}`);
    }
    await cdp.evaluate(choose("photo-backdrop", "plain"));
    await drawFrames(cdp, 3);
    await cdp.screenshot("photo-plain.png");
    await checkLostPicture(cdp, check);
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await drawFrames(cdp, SETTLE_FRAMES);
    const restored = await cdp.evaluate("[document.body.dataset.photo ?? null, document.body.dataset.backdrop ?? null, document.getElementById('photo-panel').hidden, document.getElementById('camera-toggle').getAttribute('aria-pressed')]");
    check("photo: Escape restores the interface and the camera", JSON.stringify(restored) === JSON.stringify([null, null, true, before]), JSON.stringify(restored));
    await cdp.screenshot("photo-left.png");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export async function checkBadgeTouchAndPhoto(cdp, check) {
  await sleep(3000);
  await checkBadge(cdp, check);
  await checkTouch(cdp, check);
  await checkPhoto(cdp, check);
}
