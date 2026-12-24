import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { electron, freshElectron, seen } from "./helpers/electron.mjs";

const { startShell } = await import("../src/shell.mjs");
const { createTray, desktopShowsTrays } = await import("../src/tray.mjs");
const { isQuitKey } = await import("../src/window.mjs");

const SERVER = "https://brain.example";
const LINK = "https://example.com/page?a=1";
const CLICK = { type: "mouseUp", button: "left" };
const SOUND_REQUEST = { mediaTypes: ["audio"], isMainFrame: true, requestingUrl: "artybox://app/" };
const platform = Object.getOwnPropertyDescriptor(process, "platform");
const usePlatform = (value) => Object.defineProperty(process, "platform", { ...platform, value });

beforeEach(() => {
  freshElectron();
  usePlatform("win32");
});
afterEach(() => {
  Object.defineProperty(process, "platform", platform);
  rmSync(electron.app.folder, { recursive: true, force: true });
});

const settingsFile = () => join(electron.app.folder, "settings.json");

async function open(settings) {
  if (settings) writeFileSync(settingsFile(), JSON.stringify(settings));
  const { window, microphone } = await startShell({ webRoot: electron.app.folder });
  const contents = window.webContents;
  const event = { senderFrame: contents.mainFrame };
  const call = (name, ...given) => contents.handlers[name](event, ...given);
  return { window, microphone, contents, event, call };
}

const questions = () => seen.windows.slice(1).filter((window) => !window.isDestroyed());

async function answer(given) {
  const [dialog] = questions();
  const event = { senderFrame: dialog.webContents.mainFrame };
  const question = dialog.webContents.handlers["ask:question"](event);
  dialog.webContents.handlers["ask:answer"](event, given);
  await settle();
  await settle();
  return question;
}

function askForMicrophone() {
  const { request, check } = electron.session.defaultSession;
  const [{ webContents }] = seen.windows;
  let isAllowed;
  request(webContents, "media", (value) => (isAllowed = value), SOUND_REQUEST);
  assert.equal(check(webContents, "media", "artybox://app/", { mediaType: "audio", isMainFrame: true }), isAllowed);
  return isAllowed;
}

test("the window starts shown, or hidden when the settings say so", async () => {
  assert.equal((await open()).window.isVisible(), true);
  freshElectron();
  assert.equal((await open({ startHidden: true })).window.isVisible(), false);
});

test("no window opens before the ways out are closed, and no name is ever looked up", async () => {
  let close;
  electron.session.defaultSession.setProxy = () => new Promise((resolve) => (close = resolve));
  const opening = open();
  await settle();
  assert.equal(typeof close, "function");
  assert.equal(seen.windows.length, 0);
  assert.deepEqual(seen.switches, [["host-resolver-rules", "MAP * ~NOTFOUND"]]);
  close();
  await opening;
  assert.equal(seen.windows.length, 1);
});

test("starting a second time shows the running window", async () => {
  const { window } = await open({ startHidden: true });
  electron.app.emit("second-instance");
  assert.equal(window.isVisible(), true);
  window.minimized = true;
  electron.app.emit("second-instance");
  assert.equal(window.isMinimized(), false);
});

test("a new server waits for the person's yes, which is remembered", async () => {
  const { call } = await open();
  const opening = call("shell:open-server", `${SERVER}/v1`);
  await settle();
  const question = await answer("");
  assert.deepEqual([question.address, question.end, question.accept], [SERVER, "brain.example", "Allow"]);
  assert.equal(await opening, null);
  assert.deepEqual(JSON.parse(readFileSync(settingsFile(), "utf8")).servers, [SERVER]);
  await call("shell:open-server", SERVER);
  assert.equal(questions().length, 0);
});

test("a refused server stays closed, and no second question comes without a click", async () => {
  const { call, contents } = await open();
  const opening = assert.rejects(call("shell:open-server", SERVER), /not allowed/);
  await settle();
  await answer(null);
  await opening;
  await assert.rejects(call("shell:open-server", SERVER), /not allowed/);
  await assert.rejects(call("shell:open-server", "https://other.example"), /not allowed/);
  assert.equal(questions().length, 0);
  contents.emit("input-event", {}, CLICK);
  void call("shell:open-server", SERVER);
  await settle();
  assert.equal(questions().length, 1);
});

test("a refused server leaves the older server's key in place", async () => {
  const { call, contents } = await open({ servers: [SERVER] });
  await call("shell:save-key", SERVER, "made-up-old");
  const change = async (given) => {
    contents.emit("input-event", {}, CLICK);
    assert.equal(await call("shell:save-key", "https://other.example", "made-up-new"), true);
    const opening = call("shell:open-server", "https://other.example").catch(() => "refused");
    await settle();
    await answer(given);
    return opening;
  };
  assert.equal(await change(null), "refused");
  assert.equal(await call("shell:open-server", SERVER), "made-up-old");
  assert.equal(await change(""), "made-up-new");
  assert.equal(await call("shell:open-server", SERVER), null);
});

test("the server question closes a question of the page, which cannot cover it", async () => {
  const { call, contents, event } = await open();
  contents.ipc.emit("shell:ask", event, "Address?", "");
  await settle();
  const opening = assert.rejects(call("shell:open-server", SERVER), /not allowed/);
  await settle();
  assert.equal(event.returnValue, null);
  assert.equal(questions().length, 1);
  const later = { senderFrame: contents.mainFrame };
  contents.ipc.emit("shell:ask", later, "Address?", "");
  await settle();
  assert.equal(later.returnValue, null);
  assert.equal(questions().length, 1);
  assert.equal((await answer(null)).address, SERVER);
  await opening;
});

test("a question blocks the window it belongs to", async () => {
  const { window, contents, event } = await open();
  contents.ipc.emit("shell:ask", event, "Address?", "");
  await settle();
  const [dialog] = questions();
  assert.equal(dialog.options.modal, true);
  assert.equal(dialog.options.parent, window);
});

test("a server allowed at an earlier start is opened without a question", async () => {
  const { call } = await open({ servers: [SERVER] });
  assert.equal(await call("shell:open-server", SERVER), null);
  assert.equal(questions().length, 0);
});

test("a flood of links without a click opens and asks nothing", async () => {
  const { contents } = await open();
  for (let count = 0; count < 20; count += 1) assert.deepEqual(contents.openWindow(LINK), { action: "deny" });
  await settle();
  assert.equal(questions().length, 0);
  assert.deepEqual(seen.opened, []);
});

test("one click opens one link, after the person has seen its full address", async () => {
  const { contents } = await open();
  contents.emit("input-event", {}, CLICK);
  for (let count = 0; count < 20; count += 1) contents.openWindow(`${LINK}&n=${count}`);
  await settle();
  assert.equal(questions().length, 1);
  assert.deepEqual(seen.opened, []);
  const question = await answer("");
  assert.deepEqual([question.address, question.end, question.accept], [`${LINK}&n=0`, "example.com", "Open"]);
  assert.deepEqual(seen.opened, [`${LINK}&n=0`]);
  contents.emit("input-event", {}, CLICK);
  contents.openWindow(LINK);
  await settle();
  await answer(null);
  assert.equal(seen.opened.length, 1);
});

test("an address that holds the key is never offered", async () => {
  const { contents, call } = await open();
  const key = "Made-up+key/1";
  call("shell:save-key", SERVER, key);
  const shapes = [key, encodeURIComponent(key), "%4dade-up%2Bkey%2f1", Buffer.from(key).toString("base64"), Buffer.from(key).toString("base64url")];
  for (const shape of shapes) {
    contents.emit("input-event", {}, CLICK);
    contents.openWindow(`https://example.com/?x=${shape}&broken=%`);
    await settle();
    assert.equal(questions().length, 0, shape);
  }
});

for (const name of ["will-frame-navigate", "will-redirect"]) {
  test(`${name} cannot leave the page`, async () => {
    const { contents } = await open();
    let stops = 0;
    const event = { preventDefault: () => (stops += 1) };
    contents.emit(name, { ...event, url: "artybox://app/index.html" });
    assert.equal(stops, 0);
    contents.emit(name, { ...event, url: LINK });
    assert.equal(stops, 1);
    contents.emit("input-event", {}, CLICK);
    contents.emit(name, { ...event, url: LINK });
    await settle();
    assert.equal(questions().length, 1);
  });
}

test("a web view is never attached, WebRTC is held back and the page cannot refuse to close", async () => {
  const { contents } = await open();
  for (const name of ["will-attach-webview", "will-prevent-unload"]) {
    let isStopped = false;
    contents.emit(name, { preventDefault: () => (isStopped = true) });
    assert.equal(isStopped, true, name);
  }
  assert.equal(contents.webRtcPolicy, "disable_non_proxied_udp");
});

test("the microphone is refused while the window is hidden or minimised", async () => {
  const { window } = await open({ startHidden: true });
  assert.equal(askForMicrophone(), false);
  window.show();
  assert.equal(askForMicrophone(), true);
  window.minimized = true;
  assert.equal(askForMicrophone(), false);
});

test("a page with an inner frame gets no microphone", async () => {
  const { contents } = await open();
  contents.emit("frame-created", {}, { frame: contents.mainFrame });
  assert.equal(askForMicrophone(), true);
  contents.emit("frame-created", {}, { frame: { parent: contents.mainFrame } });
  assert.equal(askForMicrophone(), false);
  contents.emit("did-navigate");
  assert.equal(askForMicrophone(), true);
  contents.emit("frame-created", {}, { frame: null });
  assert.equal(askForMicrophone(), false);
});

test("the tray says the microphone is on from the yes until the page's process is gone", async () => {
  const { contents, microphone } = await open();
  const [tray] = seen.trays;
  const quiet = tray.icon;
  assert.equal(tray.text, "ArtyBox");
  askForMicrophone();
  assert.equal(microphone.isOn(), true);
  assert.match(tray.text, /microphone on/);
  assert.notEqual(tray.icon, quiet);
  assert.match(tray.menu[0].label, /Microphone is on/);
  contents.ipc.emit("shell:microphone", { senderFrame: contents.mainFrame }, false);
  contents.emit("did-navigate");
  assert.equal(microphone.isOn(), true);
  contents.emit("render-process-gone");
  assert.equal(tray.text, "ArtyBox");
  assert.equal(tray.icon, quiet);
  assert.equal(contents.reloads, 0);
});

for (const [name, leave] of [["hiding", (window) => window.hide()], ["minimising", (window) => window.emit("minimize")]]) {
  test(`${name} the window ends the process of a page that got the microphone, and loads it again`, async () => {
    const { window, contents, microphone } = await open();
    leave(window);
    assert.equal(contents.crashes, 0);
    window.show();
    askForMicrophone();
    leave(window);
    leave(window);
    assert.deepEqual([contents.crashes, contents.reloads, microphone.isOn()], [1, 0, true]);
    window.show();
    assert.equal(askForMicrophone(), false);
    contents.emit("render-process-gone");
    assert.deepEqual([contents.crashes, contents.reloads, microphone.isOn()], [1, 1, false]);
    leave(window);
    assert.equal(contents.crashes, 1);
    window.show();
    assert.equal(askForMicrophone(), true);
  });
}

test("a server question of a page that was ended comes again from the new page", async () => {
  const { window, contents, call } = await open();
  askForMicrophone();
  void call("shell:open-server", SERVER);
  await settle();
  assert.equal(questions().length, 1);
  window.hide();
  contents.emit("render-process-gone");
  await settle();
  assert.equal(questions().length, 0);
  window.show();
  const opening = call("shell:open-server", SERVER);
  await settle();
  await answer("");
  assert.equal(await opening, null);
});

test("closing hides the window when the tray works", async () => {
  const { window } = await open();
  window.close();
  await settle();
  assert.deepEqual([window.isVisible(), window.isDestroyed(), seen.quits], [false, false, 0]);
});

test("closing quits when there is no tray, and a hidden start shows the window", async () => {
  electron.Tray.broken = true;
  const { window } = await open({ startHidden: true });
  assert.equal(window.isVisible(), true);
  window.close();
  await settle();
  assert.equal(seen.quits, 1);
});

test("a Linux desktop counts as having a tray only when it says so", async () => {
  assert.equal(await desktopShowsTrays("win32", assert.fail), true);
  assert.equal(await desktopShowsTrays("linux", async () => ({ stdout: "variant       boolean true\n" })), true);
  assert.equal(await desktopShowsTrays("linux", async () => ({ stdout: "variant       boolean false\n" })), false);
  assert.equal(await desktopShowsTrays("linux", async () => Promise.reject(new Error("no such name"))), false);
});

test("the tray offers Show, Mute and Quit, and keeps Mute when the microphone changes", () => {
  const muted = [];
  const tray = createTray({ show: () => undefined, setMuted: (value) => muted.push(value), quit: () => electron.app.quit() });
  const [icon] = seen.trays;
  assert.deepEqual(icon.menu.map((item) => item.label), ["Show", "Mute", "Quit"]);
  icon.menu[1].click({ checked: true });
  tray.showMicrophone(true);
  assert.equal(icon.menu.find((item) => item.label === "Mute").checked, true);
  assert.deepEqual(muted, [true]);
  icon.menu.at(-1).click();
  assert.equal(seen.quits, 1);
});

test("Ctrl+Q quits before the page sees the key, from the main window and from a question", async () => {
  const { contents, event } = await open();
  const press = { type: "keyDown", key: "q", control: true, meta: false, alt: false, shift: false };
  contents.ipc.emit("shell:ask", event, "Address?", "");
  await settle();
  let stops = 0;
  for (const window of seen.windows) window.webContents.emit("before-input-event", { preventDefault: () => (stops += 1) }, press);
  assert.deepEqual([seen.windows.length, stops, seen.quits], [2, 2, 2]);
  for (const other of [{ key: "w" }, { control: false }, { alt: true }, { shift: true }, { type: "keyUp" }]) assert.equal(isQuitKey({ ...press, ...other }, "linux"), false);
  assert.equal(isQuitKey({ ...press, control: false, meta: true }, "darwin"), true);
  assert.equal(isQuitKey(press, "darwin"), false);
});

test("quitting ends every window even when a page holds on", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const { window } = await open();
  electron.app.quit();
  assert.equal(window.isDestroyed(), false);
  context.mock.timers.tick(5000);
  assert.equal(window.isDestroyed(), true);
});

test("no question opens while the app is quitting", async () => {
  const { contents, event } = await open();
  electron.app.quit();
  contents.ipc.emit("shell:ask", event, "Address?", "");
  await settle();
  assert.equal(event.returnValue, null);
  assert.equal(seen.windows.length, 1);
});

test("a server question that quitting closes gets no answer, so the page forgets nothing", async () => {
  const { call } = await open();
  let isSettled = false;
  void call("shell:open-server", SERVER).catch(() => undefined).finally(() => (isSettled = true));
  await settle();
  electron.app.quit();
  for (const dialog of questions()) dialog.destroy();
  await settle();
  await settle();
  assert.equal(isSettled, false);
});

test("the question window learns when it is seen, and only itself", async () => {
  const { window, contents, event } = await open({ startHidden: true });
  contents.ipc.emit("shell:ask", event, "Address?", "x");
  await settle();
  const [dialog] = questions();
  const shown = dialog.webContents.handlers["ask:shown"];
  assert.throws(() => shown({ senderFrame: contents.mainFrame }));
  let isSeen = false;
  const waiting = shown({ senderFrame: dialog.webContents.mainFrame }).then(() => (isSeen = true));
  await settle();
  assert.deepEqual([dialog.isVisible(), isSeen], [false, false]);
  window.show();
  await waiting;
  assert.equal(dialog.isVisible(), true);
});

test("only the question window may read its question and answer it", async () => {
  const { contents, event } = await open();
  contents.ipc.emit("shell:ask", event, "Address?", "x");
  await settle();
  const [dialog] = questions();
  const { handlers } = dialog.webContents;
  for (const senderFrame of [null, contents.mainFrame, { url: "artybox://ask/", parent: dialog.webContents.mainFrame }]) {
    assert.throws(() => handlers["ask:question"]({ senderFrame }));
    assert.throws(() => handlers["ask:answer"]({ senderFrame }, "forged"));
  }
  await answer("typed");
  assert.equal(event.returnValue, "typed");
});
