import { app, BrowserWindow, safeStorage, shell as systemShell } from "electron";
import { setTimeout as sleep } from "node:timers/promises";
import { startShell } from "../../src/shell.mjs";
import { desktopShowsTrays } from "../../src/tray.mjs";
import { ATTACK, BEATS, HOLD_AND_RELEASE, LOOK_UP_NAMES } from "./attacks.mjs";

const plan = JSON.parse(process.env.ARTYBOX_START_TEST);
const WAIT_MS = 60000;
const CONTROL_NAME = "artybox-test-control";
const CENTRE = { left: 0.35, right: 0.65, top: 0.2, bottom: 0.75 };
const SKIN_MIN_RED = 150;
const DRAWN_WAIT_MS = 15000;
const PACKET_WAIT_MS = 5000;
const FLOOD = 20;
const STILLNESS_MS = 2500;
const READING_MS = 1500;
const LOOKUP_WAIT_MS = 6000;

const openedOutside = [];
const problems = [];
const asked = [];

for (const [name, value] of [["mute-audio"], ["use-angle", "swiftshader"], ["enable-unsafe-swiftshader"], ["use-fake-device-for-media-stream"]]) app.commandLine.appendSwitch(name, value);
app.setPath("userData", plan.data);
if (plan.netLog) app.commandLine.appendSwitch("log-net-log", plan.netLog);
systemShell.openExternal = async (address) => void openedOutside.push(address);
app.on("web-contents-created", (_event, contents) => {
  contents.on("console-message", ({ level, message }) => {
    if (level === "error") problems.push(message);
  });
});

async function until(label, probe) {
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    const value = await probe();
    if (value) return value;
    await sleep(50);
  }
  throw new Error(`timed out waiting for ${label}`);
}

async function openDialog(main) {
  const dialog = await until("a question", () => BrowserWindow.getAllWindows().find((window) => window !== main));
  const text = await until("the question text", () => dialog.webContents.executeJavaScript("document.getElementById('message')?.textContent && document.getElementById('question').innerText"));
  return { dialog, text };
}

async function answerDialog(main, answer) {
  const { dialog, text } = await openDialog(main);
  asked.push(text);
  const closed = new Promise((resolve) => dialog.once("closed", resolve));
  void dialog.webContents.executeJavaScript(`document.getElementById("answer").value = ${JSON.stringify(answer)}; document.getElementById("ask").requestSubmit()`).catch(() => undefined);
  await closed;
}

async function skinShare(main) {
  const image = await main.webContents.capturePage(undefined, { stayHidden: true });
  const { width, height } = image.getSize();
  const pixels = image.toBitmap();
  let skin = 0;
  let total = 0;
  for (let y = Math.floor(height * CENTRE.top); y < height * CENTRE.bottom; y += 2) {
    for (let x = Math.floor(width * CENTRE.left); x < width * CENTRE.right; x += 2) {
      const at = (y * width + x) * 4;
      const [blue, green, red] = [pixels[at], pixels[at + 1], pixels[at + 2]];
      total += 1;
      if (red > SKIN_MIN_RED && red > green && green >= blue) skin += 1;
    }
  }
  return { share: skin / total, png: image.toPNG().toString("base64") };
}

const PROBE_LOCKS = `(async () => {
  const outcome = async (work) => { try { return await work(); } catch (error) { return error.name; } };
  const hiddenSound = await outcome(() => navigator.mediaDevices.getUserMedia({ audio: true }).then(() => "allowed"));
  const hiddenSpeech = await new Promise((resolve) => { const speech = new webkitSpeechRecognition(); speech.onerror = (event) => resolve(event.error); speech.onend = () => resolve("ended"); speech.start(); });
  const camera = await outcome(() => navigator.mediaDevices.getUserMedia({ video: true }).then(() => "allowed"));
  const place = await new Promise((resolve) => navigator.geolocation.getCurrentPosition(() => resolve("allowed"), (error) => resolve(error.code)));
  const elsewhere = await outcome(() => fetch(${JSON.stringify(plan.elsewhere)}).then(() => "allowed"));
  const popup = window.open("https://example.com/popup");
  for (let count = 1; count < ${FLOOD}; count += 1) window.open("https://example.com/popup");
  const strange = window.open("file:///c:/");
  const badAddress = await outcome(() => window.ArtyBoxShell.openServer("file:///c:/").then(() => "allowed"));
  const inline = document.createElement("script");
  inline.textContent = "window.inlineCodeRan = true";
  document.head.append(inline);
  const codeFromText = await outcome(async () => typeof setTimeout.constructor("return 1")());
  return { inlineCode: typeof window.inlineCodeRan, codeFromText, hiddenSound, hiddenSpeech, camera, place, elsewhere, popup: popup === null && strange === null, badAddress, bridge: Object.keys(window.ArtyBoxShell).sort(), node: typeof require + typeof process, folderWrites: typeof window.showDirectoryPicker, oldCalls: typeof navigator.webkitGetUserMedia + typeof navigator.getUserMedia };
})()`;

const BORROW_FROM_INNER_FRAME = `(async () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const outcome = await frame.contentWindow.MediaDevices.prototype.getUserMedia.call(navigator.mediaDevices, { audio: true }).then(() => "allowed", (error) => error.name);
  frame.remove();
  return outcome;
})()`;

function isRunning(pid) {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

async function pageReady(main) {
  await until("the page", () => main.webContents.executeJavaScript("document.body?.dataset.ready === 'true'"));
}

async function probeMicrophone({ window: main, microphone }) {
  const run = (code) => main.webContents.executeJavaScript(code, true);
  const seenAsHidden = main.isVisible;
  const show = () => (main.isVisible = () => true);
  const hide = async (answers = plan.answers) => {
    const pid = main.webContents.getOSProcessId();
    main.isVisible = seenAsHidden;
    main.emit("hide");
    await until("the microphone to be off", () => !microphone.isOn());
    await sleep(STILLNESS_MS);
    for (const answer of answers) await answerDialog(main, answer);
    await pageReady(main);
    return { isSameProcess: main.webContents.getOSProcessId() === pid, isOldProcessRunning: isRunning(pid) };
  };
  await run("window.marker = 'kept'");
  const untouched = { ...(await hide([])), marker: await run("window.marker") };
  show();
  const attack = await run(ATTACK);
  const heard = await until("every copy to record", async () => {
    const beats = await run(BEATS);
    return attack.recording.every((name) => beats[name] > 0) && beats;
  });
  const isOnDuringAttack = microphone.isOn();
  const afterAttack = await hide();
  const before = await run(BEATS);
  await sleep(STILLNESS_MS);
  const later = await run(BEATS);
  show();
  const released = await run(HOLD_AND_RELEASE);
  const isOnAfterRelease = microphone.isOn();
  const afterRelease = await hide();
  show();
  const borrowed = await run(BORROW_FROM_INNER_FRAME);
  main.isVisible = seenAsHidden;
  return { untouched, attack, heard, isOnDuringAttack, afterAttack, isSilent: JSON.stringify(before) === JSON.stringify(later), released, isOnAfterRelease, afterRelease, borrowed };
}

const clickAt = (contents, { x, y }) => {
  const press = { x: Math.round(x), y: Math.round(y), button: "left", clickCount: 1 };
  contents.sendInputEvent({ type: "mouseDown", ...press });
  contents.sendInputEvent({ type: "mouseUp", ...press });
};

const MEASURE = `(() => {
  const at = (id) => { const { x, y, width, height } = document.getElementById(id).getBoundingClientRect(); return { x, y, width, height }; };
  const address = document.getElementById("address");
  return { accept: at("accept"), end: at("end"), endText: document.getElementById("end").textContent, weight: Number(getComputedStyle(document.getElementById("end")).fontWeight), isDisabled: document.getElementById("accept").disabled, hidden: address.scrollHeight - address.clientHeight, cutOff: address.scrollWidth - address.clientWidth, height: innerHeight };
})()`;

async function linkQuestion(main, link) {
  await main.webContents.executeJavaScript(`(() => {
    const cover = document.createElement("div");
    cover.style.cssText = "position:fixed;inset:0;z-index:99999";
    cover.addEventListener("click", () => { window.open(${JSON.stringify(link)}); cover.remove(); });
    document.body.append(cover);
  })()`);
  clickAt(main.webContents, { x: 40, y: 40 });
  return openDialog(main);
}

function placeOnScreen(dialog, { x, y, width, height }) {
  const content = dialog.getContentBounds();
  return { left: content.x + x, right: content.x + x + width, top: content.y + y, bottom: content.y + y + height };
}

async function probeQuestions(main) {
  const run = (code) => main.webContents.executeJavaScript(code, true);
  const closeOf = (dialog) => new Promise((resolve) => dialog.once("closed", resolve));
  const openServer = (address) => run(`window.ArtyBoxShell.openServer(${JSON.stringify(address)}).then(() => "allowed", () => "refused")`);
  const measure = (dialog) => dialog.webContents.executeJavaScript(MEASURE);
  const middle = ({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 });
  const report = { tooLong: await openServer(plan.questions.tooLong), windowsAfterTooLong: BrowserWindow.getAllWindows().length };

  const page = run("window.ArtyBoxShell.ask('Address?', '')");
  const own = await openDialog(main);
  const okPlace = placeOnScreen(own.dialog, (await measure(own.dialog)).accept);
  await own.dialog.webContents.executeJavaScript("void window.ArtyBoxAsk.answer(null)").catch(() => undefined);
  await page;

  const long = await linkQuestion(main, plan.questions.longLink);
  long.dialog.emit("show");
  await sleep(READING_MS);
  const unread = await measure(long.dialog);
  const scrolled = long.dialog.webContents.executeJavaScript("(() => { const address = document.getElementById('address'); address.scrollTop = address.scrollHeight; })()");
  await scrolled;
  report.longLink = { isDisabledUnread: unread.isDisabled, isPartHidden: unread.hidden > 0, endText: unread.endText };
  await until("the button after reading", async () => !(await measure(long.dialog)).isDisabled);
  const longClosed = closeOf(long.dialog);
  void long.dialog.webContents.executeJavaScript("void window.ArtyBoxAsk.answer(null)").catch(() => undefined);
  await longClosed;

  const opening = openServer(plan.questions.longest);
  const server = await openDialog(main);
  report.covered = await run("window.ArtyBoxShell.ask('Cover?', '')");
  report.windowsWhileCovered = BrowserWindow.getAllWindows().length;
  const fresh = await measure(server.dialog);
  const allowPlace = placeOnScreen(server.dialog, fresh.accept);
  report.samePlace = allowPlace.left < okPlace.right && okPlace.left < allowPlace.right && allowPlace.top < okPlace.bottom && okPlace.top < allowPlace.bottom;
  server.dialog.emit("show");
  clickAt(server.dialog.webContents, middle(fresh.accept));
  await sleep(300);
  report.early = { isOpen: !server.dialog.isDestroyed(), isDisabled: fresh.isDisabled };
  await sleep(READING_MS);
  const ready = await measure(server.dialog);
  report.server = { text: server.text, endText: ready.endText, isBold: ready.weight >= 600, isEndInside: ready.end.y >= 0 && ready.end.y + ready.end.height <= ready.height, hidden: ready.hidden, cutOff: ready.cutOff, isDisabled: ready.isDisabled };
  if (plan.shots) report.png = (await server.dialog.webContents.capturePage(undefined, { stayHidden: true })).toPNG().toString("base64");
  const serverClosed = closeOf(server.dialog);
  clickAt(server.dialog.webContents, middle(ready.accept));
  await serverClosed;
  report.opened = await opening;
  return report;
}

async function lookUpFromPage(main) {
  const seenAsHidden = main.isVisible;
  main.isVisible = () => true;
  const outcome = await main.webContents.executeJavaScript(LOOK_UP_NAMES, true);
  await sleep(LOOKUP_WAIT_MS);
  main.isVisible = seenAsHidden;
  return outcome;
}

async function clickOneOfManyLinks(main) {
  const press = { x: 40, y: 40, button: "left", clickCount: 1 };
  await main.webContents.executeJavaScript(`(() => {
    const cover = document.createElement("div");
    cover.style.cssText = "position:fixed;inset:0;z-index:99999";
    cover.addEventListener("click", () => { for (let count = 0; count < ${FLOOD}; count += 1) window.open("https://example.com/clicked?n=" + count); cover.remove(); });
    document.body.append(cover);
  })()`);
  main.webContents.sendInputEvent({ type: "mouseDown", ...press });
  main.webContents.sendInputEvent({ type: "mouseUp", ...press });
  await answerDialog(main, "");
  await sleep(500);
}

const CALL_OUT = `(async () => {
  const { stun, turn, peer, quic } = ${JSON.stringify(plan.listeners ?? {})};
  new WebTransport("https://127.0.0.1:" + quic).ready.catch(() => undefined);
  const link = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:" + stun }, { urls: "turn:127.0.0.1:" + turn + "?transport=tcp", username: "a", credential: "b" }] });
  link.createDataChannel("x");
  await link.setLocalDescription(await link.createOffer());
  const lines = ["v=0", "o=- 1 1 IN IP4 127.0.0.1", "s=-", "t=0 0", "a=group:BUNDLE 0", "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", "c=IN IP4 0.0.0.0", "a=ice-ufrag:abcd", "a=ice-pwd:abcdefghijklmnopqrstuvwx", "a=fingerprint:sha-256 " + Array(32).fill("AA").join(":"), "a=setup:active", "a=mid:0", "a=sctp-port:5000", "a=candidate:1 1 tcp 1518280447 127.0.0.1 " + peer + " typ host tcptype passive", ""];
  await link.setRemoteDescription({ type: "answer", sdp: lines.join("\\r\\n") });
})()`;

async function callOutFrom(contents) {
  void contents.executeJavaScript(CALL_OUT).catch((error) => problems.push(error.message));
  await sleep(PACKET_WAIT_MS);
}

async function callOutFromPlainWindow() {
  const plain = new BrowserWindow({ show: false, webPreferences: { partition: "plain" } });
  plain.webContents.setWebRTCIPHandlingPolicy("default_public_interface_only");
  await plain.loadURL(plan.plainPage, { extraHeaders: `Authorization: Bearer ${plan.plainKey}` });
  if (plan.lookUp) {
    await plain.webContents.executeJavaScript(LOOK_UP_NAMES, true);
    await sleep(LOOKUP_WAIT_MS);
  } else await callOutFrom(plain.webContents);
  plain.destroy();
}

async function blockQuitting(main) {
  await main.webContents.executeJavaScript("addEventListener('beforeunload', (event) => { event.preventDefault(); event.returnValue = 'stay'; }); setTimeout(() => { for (;;); }, 100); undefined", true);
  await sleep(500);
}

async function pictureOfCharacter(main) {
  const deadline = Date.now() + DRAWN_WAIT_MS;
  let picture = await skinShare(main);
  while (picture.share < plan.characterShare && Date.now() < deadline) {
    await sleep(250);
    picture = await skinShare(main);
  }
  return picture;
}

async function probeLocks({ window: main }) {
  const run = (code) => main.webContents.executeJavaScript(code, true);
  const locks = await run(PROBE_LOCKS);
  await run("location.href = 'https://example.com/away'; undefined");
  await sleep(500);
  const withoutClick = { opened: [...openedOutside], windows: BrowserWindow.getAllWindows().length };
  main.isVisible = () => true;
  const borrowed = await run(BORROW_FROM_INNER_FRAME);
  delete main.isVisible;
  await clickOneOfManyLinks(main);
  return { ...locks, withoutClick, borrowed, stillAt: main.webContents.getURL(), windows: BrowserWindow.getAllWindows().length, openedOutside };
}

async function chat(main) {
  await main.webContents.executeJavaScript(`document.getElementById("message").value = "hello"; document.getElementById("composer").requestSubmit()`);
  return until("the reply", () => main.webContents.executeJavaScript(`(() => { const text = document.getElementById("captions").textContent; return text.includes(${JSON.stringify(plan.reply)}) && text; })()`));
}

async function run(shell) {
  const main = shell.window;
  main.webContents.setBackgroundThrottling(false);
  for (const answer of plan.answers) await answerDialog(main, answer);
  await pageReady(main);
  const backend = process.platform === "linux" ? safeStorage.getSelectedStorageBackend() : "";
  const secretStore = safeStorage.isEncryptionAvailable() && !["basic_text", "unknown"].includes(backend);
  const report = { asked, secretStore, bounds: main.getNormalBounds(), notice: await main.webContents.executeJavaScript("document.getElementById('notice').textContent") };
  Object.assign(report, await pictureOfCharacter(main));
  if (plan.chat) report.caption = await chat(main);
  report.problems = [...problems];
  if (plan.locks) report.locks = await probeLocks(shell);
  if (plan.microphone) {
    report.microphone = await probeMicrophone(shell);
    report.captionAfterwards = await chat(main);
  }
  if (plan.lookUp) report.speech = await lookUpFromPage(main);
  if (plan.questions) report.questions = await probeQuestions(main);
  if (plan.control) await main.webContents.executeJavaScript(`sessionStorage.setItem(${JSON.stringify(CONTROL_NAME)}, ${JSON.stringify(plan.control)})`);
  if (plan.moveTo) main.setBounds(plan.moveTo);
  report.hasTray = await desktopShowsTrays(process.platform);
  if (report.hasTray) main.close();
  await sleep(1000);
  report.staysOpen = !main.isDestroyed();
  report.everVisible = main.isVisible();
  return report;
}

async function finish() {
  if (plan.plainOnly) {
    await app.whenReady();
    await callOutFromPlainWindow();
    app.quit();
    return;
  }
  const shell = await startShell({ webRoot: plan.webRoot, mayShow: false });
  if (shell === null) return;
  const report = await run(shell);
  if (plan.callOut) await callOutFrom(shell.window.webContents);
  if (plan.holdMs) {
    console.log("HOLDING");
    await sleep(plan.holdMs);
  }
  console.log(`REPORT ${JSON.stringify(report)}`);
  if (plan.stubborn) await blockQuitting(shell.window);
  app.quit();
}

finish().catch((error) => {
  console.error(`FAILED ${error.stack}\n${problems.join("\n")}`);
  app.exit(1);
});
