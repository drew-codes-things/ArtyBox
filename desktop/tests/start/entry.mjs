import { app, BrowserWindow, shell as systemShell } from "electron";
import { setTimeout as sleep } from "node:timers/promises";
import { startShell } from "../../src/shell.mjs";

const plan = JSON.parse(process.env.ARTYBOX_START_TEST);
const WAIT_MS = 60000;
const CONTROL_NAME = "artybox-test-control";
const CENTRE = { left: 0.35, right: 0.65, top: 0.2, bottom: 0.75 };
const SKIN_MIN_RED = 150;
const DRAWN_WAIT_MS = 15000;

const openedOutside = [];
const problems = [];
const asked = [];

for (const [name, value] of [["mute-audio"], ["use-angle", "swiftshader"], ["enable-unsafe-swiftshader"], ["use-fake-device-for-media-stream"]]) app.commandLine.appendSwitch(name, value);
app.setPath("userData", plan.data);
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

async function answerDialog(main, answer) {
  const dialog = await until("a question", () => BrowserWindow.getAllWindows().find((window) => window !== main));
  const read = "document.getElementById('message').textContent";
  await until("the question text", () => dialog.webContents.executeJavaScript(read));
  asked.push(await dialog.webContents.executeJavaScript(read));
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
  const sound = await outcome(() => navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => { stream.getTracks().forEach((track) => track.stop()); return "allowed"; }));
  const camera = await outcome(() => navigator.mediaDevices.getUserMedia({ video: true }).then(() => "allowed"));
  const place = await new Promise((resolve) => navigator.geolocation.getCurrentPosition(() => resolve("allowed"), (error) => resolve(error.code)));
  const elsewhere = await outcome(() => fetch(${JSON.stringify(plan.elsewhere)}).then(() => "allowed"));
  const popup = window.open("https://example.com/popup");
  const strange = window.open("file:///c:/");
  const badAddress = await outcome(() => window.ArtyBoxShell.openServer("file:///c:/").then(() => "allowed"));
  const inline = document.createElement("script");
  inline.textContent = "window.inlineCodeRan = true";
  document.head.append(inline);
  const codeFromText = await outcome(async () => typeof setTimeout.constructor("return 1")());
  return { inlineCode: typeof window.inlineCodeRan, codeFromText, sound, camera, place, elsewhere, popup: popup === null && strange === null, badAddress, bridge: Object.keys(window.ArtyBoxShell).sort(), node: typeof require + typeof process, folderWrites: typeof window.showDirectoryPicker };
})()`;

async function pictureOfCharacter(main) {
  const deadline = Date.now() + DRAWN_WAIT_MS;
  let picture = await skinShare(main);
  while (picture.share < plan.characterShare && Date.now() < deadline) {
    await sleep(250);
    picture = await skinShare(main);
  }
  return picture;
}

async function probeLocks(main) {
  const run = (code) => main.webContents.executeJavaScript(code, true);
  const locks = await run(PROBE_LOCKS);
  await run("location.href = 'https://example.com/away'; undefined");
  await sleep(500);
  return { ...locks, stillAt: main.webContents.getURL(), windows: BrowserWindow.getAllWindows().length, openedOutside };
}

async function chat(main) {
  await main.webContents.executeJavaScript(`document.getElementById("message").value = "hello"; document.getElementById("composer").requestSubmit()`);
  return until("the reply", () => main.webContents.executeJavaScript(`(() => { const text = document.getElementById("captions").textContent; return text.includes(${JSON.stringify(plan.reply)}) && text; })()`));
}

async function run(shell) {
  const main = shell.window;
  main.webContents.setBackgroundThrottling(false);
  for (const answer of plan.answers) await answerDialog(main, answer);
  await until("the page", () => main.webContents.executeJavaScript("document.body?.dataset.ready === 'true'"));
  const report = { asked, bounds: main.getNormalBounds(), notice: await main.webContents.executeJavaScript("document.getElementById('notice').textContent") };
  Object.assign(report, await pictureOfCharacter(main));
  if (plan.chat) report.caption = await chat(main);
  report.problems = [...problems];
  if (plan.locks) report.locks = await probeLocks(main);
  if (plan.control) await main.webContents.executeJavaScript(`sessionStorage.setItem(${JSON.stringify(CONTROL_NAME)}, ${JSON.stringify(plan.control)})`);
  if (plan.moveTo) main.setBounds(plan.moveTo);
  main.close();
  await sleep(1000);
  report.closedOnlyHides = !main.isDestroyed();
  report.everVisible = main.isVisible();
  return report;
}

async function finish() {
  const shell = await startShell({ webRoot: plan.webRoot, mayShow: false });
  if (shell === null) return;
  const report = await run(shell);
  if (plan.holdMs) {
    console.log("HOLDING");
    await sleep(plan.holdMs);
  }
  console.log(`REPORT ${JSON.stringify(report)}`);
  app.quit();
}

finish().catch((error) => {
  console.error(`FAILED ${error.stack}\n${problems.join("\n")}`);
  app.exit(1);
});
