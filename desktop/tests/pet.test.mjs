import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { electron, freshElectron, seen, sessionOf } from "./helpers/electron.mjs";
import { HELLO, livePage, madeUpChat } from "./helpers/petpage.mjs";

const { CHAT_MOVE_WAIT_MS } = await import("../src/chatmove.mjs");
const { STORED_WAIT_MS } = await import("../src/pet.mjs");
const { startShell } = await import("../src/shell.mjs");

const SERVER = "https://brain.example";
const SOUND_REQUEST = { mediaTypes: ["audio"], isMainFrame: true, requestingUrl: "artybox://app/" };
const platform = Object.getOwnPropertyDescriptor(process, "platform");
const petFile = () => join(electron.app.folder, "pet.json");
const saved = () => JSON.parse(readFileSync(petFile(), "utf8"));

beforeEach(() => {
  freshElectron();
  Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
});
afterEach(() => {
  for (const window of electron.BrowserWindow.getAllWindows()) window.destroy();
  Object.defineProperty(process, "platform", platform);
  rmSync(electron.app.folder, { recursive: true, force: true });
});

const settled = async () => {
  for (let turn = 0; turn < 30; turn += 1) await settle();
};

const petWindows = () => seen.windows.filter((window) => window.webContents.mainFrame.url === "artybox://app/?view=pet" && !window.isDestroyed());

function mayListen(window) {
  let isAllowed;
  sessionOf(window).request(window.webContents, "media", (value) => (isAllowed = value), SOUND_REQUEST);
  return isAllowed;
}

const isOffered = (window) => sessionOf(window).check(window.webContents, "media", "artybox://app/", { mediaType: "audio", isMainFrame: true });

const { loadURL } = electron.BrowserWindow.prototype;
afterEach(() => (electron.BrowserWindow.prototype.loadURL = loadURL));

async function start({ pet, petAnswers = {}, isReady = true } = {}) {
  if (pet) writeFileSync(petFile(), JSON.stringify(pet));
  const pages = [];
  electron.BrowserWindow.prototype.loadURL = async function load(url) {
    await loadURL.call(this, url);
    if (!url.endsWith("view=pet")) return;
    const page = livePage(this.webContents, { answers: petAnswers });
    pages.push(page);
    setImmediate(() => void page.call("pet:ready"));
  };
  const { window: full } = await startShell({ webRoot: electron.app.folder });
  const fullPage = livePage(full.webContents);
  if (isReady) await fullPage.call("pet:ready");
  await settled();
  return { full, fullPage, pages };
}

const petItem = () => seen.trays[0].menu.find((item) => item.label === "Desktop pet");

test("there is no pet until it is asked for", async () => {
  const { fullPage } = await start();
  assert.deepEqual([petWindows().length, petItem().checked, await fullPage.call("pet:is-chat-here")], [0, false, true]);
  assert.deepEqual(fullPage.kinds(), []);
});

test("the menu opens a see-through window on top with the pages' locks, and closes it", async () => {
  const { fullPage, pages } = await start();
  petItem().click({ checked: true });
  await settled();
  const [pet] = petWindows();
  const { transparent, frame, skipTaskbar, webPreferences } = pet.options;
  assert.deepEqual([transparent, frame, skipTaskbar, pet.isVisible(), pet.isOnTop], [true, false, true, true, true]);
  assert.deepEqual([webPreferences.contextIsolation, webPreferences.sandbox, webPreferences.nodeIntegration, webPreferences.webSecurity], [true, true, false, true]);
  assert.deepEqual([petItem().checked, saved().isOpen, fullPage.settings.at(-1).switches.isOpen], [true, true, true]);
  assert.deepEqual(pages[0].commands.map(({ kind, chat }) => [kind, chat.messages]), [["give", HELLO]]);
  petItem().click({ checked: false });
  await settled();
  assert.deepEqual([petWindows().length, petItem().checked, saved().isOpen], [0, false, false]);
  assert.deepEqual(fullPage.kinds(), ["take", "give"]);
});

test("the settings open and close it too", async () => {
  const { fullPage } = await start();
  await fullPage.call("pet:change", "isOpen", true);
  await settled();
  assert.equal(petWindows().length, 1);
  await fullPage.call("pet:change", "isOpen", false);
  await settled();
  assert.equal(petWindows().length, 0);
});

test("only the window that holds the chat gets the microphone, and the other's page is ended first", async () => {
  const { full, fullPage } = await start();
  assert.equal(mayListen(full), true);
  await fullPage.call("pet:change", "isOpen", true);
  await settled();
  const [pet] = petWindows();
  assert.deepEqual([full.webContents.crashes, fullPage.loads], [1, 2]);
  assert.deepEqual([mayListen(full), isOffered(full), isOffered(pet)], [false, false, true]);
  assert.equal(seen.trays[0].text, "ArtyBox");
  assert.equal(mayListen(pet), true);
  assert.match(seen.trays[0].text, /microphone on/);
  await fullPage.call("pet:change", "isOpen", false);
  await settled();
  assert.deepEqual([pet.webContents.crashes, mayListen(pet), mayListen(full)], [1, false, true]);
});

test("a pet that cannot listen closes, and the full window has the chat and the reason", async () => {
  const { full, fullPage } = await start({ petAnswers: { give: () => ({ problem: "The microphone is blocked." }) } });
  await fullPage.call("pet:change", "isOpen", true);
  await settled();
  assert.deepEqual([petWindows().length, saved().isOpen, mayListen(full)], [0, false, true]);
  assert.deepEqual(fullPage.chat, madeUpChat());
  assert.match(fullPage.settings.at(-1).problem, /microphone is blocked/);
});

test("words said to a pet whose microphone then fails come back to the full window", async () => {
  const messages = [...HELLO, { role: "user", content: "are you there" }];
  const { fullPage } = await start({ petAnswers: { give: () => ({ problem: "The microphone is blocked." }), take: () => ({ chat: madeUpChat({ messages, listens: false }) }) } });
  await fullPage.call("pet:change", "isOpen", true);
  await settled();
  assert.deepEqual([petWindows().length, fullPage.chat], [0, madeUpChat({ messages })]);
});

test("words said to a full window that then fails go back to the pet", async () => {
  const messages = [...HELLO, { role: "user", content: "are you there" }];
  const { fullPage, pages } = await start({ pet: { isOpen: true } });
  Object.assign(fullPage.answers, { give: () => ({ problem: "still loading" }), take: () => ({ chat: madeUpChat({ messages, listens: false }) }) });
  await fullPage.call("pet:change", "isOpen", false);
  await settled();
  assert.deepEqual([petWindows().length, pages[0].chat], [1, madeUpChat({ messages })]);
});

test("a pet left open opens again at the next start, once the page is ready", async () => {
  const { fullPage } = await start({ pet: { isOpen: true, bounds: { x: 100, y: 200, width: 200, height: 300 } }, isReady: false });
  assert.equal(petWindows().length, 0);
  await fullPage.call("pet:ready");
  await settled();
  const [{ options }] = petWindows();
  assert.deepEqual([options.x, options.y, options.width, options.height], [100, 200, 200, 300]);
});

test("a pet left on a screen that is gone opens on the main one", async () => {
  await start({ pet: { isOpen: true, bounds: { x: 5000, y: 200, width: 200, height: 300 } } });
  const [{ options }] = petWindows();
  assert.deepEqual([options.x, options.y], [1720, 740]);
});

test("unplugging a screen brings the pet back on the one that is left", async () => {
  await start({ pet: { isOpen: true } });
  const [pet] = petWindows();
  const { getPrimaryDisplay, getAllDisplays } = electron.screen;
  const small = { id: 2, workArea: { x: 0, y: 0, width: 800, height: 600 } };
  Object.assign(electron.screen, { getPrimaryDisplay: () => small, getAllDisplays: () => [small] });
  electron.screen.emit("display-removed");
  Object.assign(electron.screen, { getPrimaryDisplay, getAllDisplays });
  assert.deepEqual([pet.options.x, pet.options.y], [520, 180]);
});

test("closing the pet's own window gives the chat back, and quitting keeps it for the next start", async () => {
  const { fullPage } = await start({ pet: { isOpen: true } });
  petWindows()[0].close();
  await settled();
  assert.deepEqual([petWindows().length, fullPage.kinds()], [0, ["take", "give"]]);
  await fullPage.call("pet:change", "isOpen", true);
  await settled();
  electron.app.quit();
  petWindows()[0].close();
  await settled();
  assert.deepEqual([petWindows().length, saved().isOpen, fullPage.kinds().length], [0, true, 3]);
});

test("a pet whose page dies gives the chat back", async () => {
  const { fullPage } = await start({ pet: { isOpen: true } });
  petWindows()[0].webContents.emit("render-process-gone");
  await settled();
  assert.deepEqual([petWindows().length, saved().isOpen], [0, false]);
  assert.deepEqual(fullPage.chat, madeUpChat({ listens: false }));
  assert.match(fullPage.settings.at(-1).problem, /stopped working/);
});

test("the pet's page can use the kept key but can neither ask, change the key nor open a new server", async () => {
  const { fullPage, pages } = await start({ pet: { isOpen: true } });
  writeFileSync(join(electron.app.folder, "settings.json"), JSON.stringify({ servers: [SERVER] }));
  await fullPage.call("shell:save-key", SERVER, "made-up-key");
  const [page] = pages;
  assert.equal(await page.call("shell:open-server", SERVER), "made-up-key");
  await assert.rejects(page.call("shell:open-server", "https://other.example"), /not allowed/);
  await page.call("shell:save-key", SERVER, null);
  await page.call("shell:save-key", SERVER, "other");
  assert.equal(await fullPage.call("shell:open-server", SERVER), "made-up-key");
  const [{ webContents }] = petWindows();
  const event = { senderFrame: webContents.mainFrame };
  webContents.ipc.emit("shell:ask", event, "Address?", "");
  await settled();
  assert.equal(event.returnValue, null);
  assert.equal(seen.windows.length, 2);
});

test("only its own page may speak for a window, and only the full window changes settings", async () => {
  const { full, pages } = await start({ pet: { isOpen: true } });
  const [{ webContents }] = petWindows();
  const foreign = { senderFrame: { url: "https://example.com/", parent: null } };
  for (const contents of [webContents, full.webContents]) {
    for (const name of Object.keys(contents.handlers).filter((known) => known.startsWith("pet:"))) assert.throws(() => contents.handlers[name](foreign), /Only the ArtyBox page/);
  }
  assert.equal(webContents.handlers["pet:change"], undefined);
  assert.equal(full.webContents.handlers["pet:report"], undefined);
  assert.equal(await pages[0].call("pet:is-chat-here"), false);
});

test("Mute in the tray silences the pet as well, also one opened later", async () => {
  const { fullPage } = await start();
  const mute = (checked) => seen.trays[0].menu.find((item) => item.label === "Mute").click({ checked });
  mute(true);
  await fullPage.call("pet:change", "isOpen", true);
  await settled();
  const [pet] = petWindows();
  assert.equal(pet.webContents.muted, true);
  mute(false);
  assert.equal(pet.webContents.muted, false);
});

test("each habit has its own switch in the menu, and the size is kept", async () => {
  const { fullPage } = await start();
  const habits = () => seen.trays[0].menu.find((item) => item.label === "Pet habits").submenu;
  assert.deepEqual(habits().map(({ checked, enabled }) => [checked, enabled]), Array(4).fill([false, true]));
  habits()[1].click({ checked: true });
  assert.deepEqual(habits().map(({ checked }) => checked), [false, true, false, false]);
  await fullPage.call("pet:change", "size", "small");
  const { naps, walks, bounds } = saved();
  assert.deepEqual([naps, walks, bounds.width, bounds.height], [true, false, 200, 300]);
  assert.equal((await fullPage.call("pet:read")).size, "small");
});

test("a full page that listens and answers too late keeps its chat, its microphone and its life", async (context) => {
  const { full, fullPage } = await start();
  assert.equal(mayListen(full), true);
  fullPage.answers.take = () => "nothing";
  context.mock.timers.enable({ apis: ["setTimeout"] });
  await fullPage.call("pet:change", "isOpen", true);
  for (let ask = 0; ask < 2; ask += 1) {
    await settled();
    assert.equal(petWindows().length, 1);
    context.mock.timers.tick(CHAT_MOVE_WAIT_MS);
  }
  await settled();
  assert.deepEqual([petWindows().length, fullPage.kinds()], [0, ["take", "take", "carry-on"]]);
  for (const { id } of fullPage.commands.slice(0, 2)) await fullPage.call("pet:answer", id, { chat: madeUpChat() });
  await settled();
  assert.deepEqual([full.webContents.crashes, await fullPage.call("pet:is-chat-here"), mayListen(full)], [0, true, true]);
});

test("closing a pet that hangs with the microphone on puts the tray's sign out", async (context) => {
  const { fullPage, pages } = await start({ pet: { isOpen: true } });
  const [pet] = petWindows();
  assert.equal(mayListen(pet), true);
  assert.match(seen.trays[0].text, /microphone on/);
  pages[0].answers.take = () => "nothing";
  context.mock.timers.enable({ apis: ["setTimeout"] });
  await fullPage.call("pet:change", "isOpen", false);
  for (let ask = 0; ask < 2; ask += 1) {
    await settled();
    context.mock.timers.tick(CHAT_MOVE_WAIT_MS);
  }
  await settled();
  assert.deepEqual([petWindows().length, seen.trays[0].text], [0, "ArtyBox"]);
});

test("settings of the pet that cannot be read or written stop neither the start nor the pet", async () => {
  mkdirSync(join(petFile(), "in-the-way"), { recursive: true });
  const { fullPage } = await start();
  assert.equal((await fullPage.call("pet:read")).switches.isOpen, false);
  const { switches, problem } = await fullPage.call("pet:change", "isOpen", true);
  assert.equal(switches.isOpen, true);
  assert.match(problem, /could not be saved/);
  await settled();
  assert.equal(petWindows().length, 1);
  petWindows()[0].close();
  await settled();
  assert.equal(petWindows().length, 0);
});

test("the pet has a session, and so a process, of its own behind the same locks", async () => {
  const { full, fullPage } = await start({ pet: { isOpen: true } });
  const [pet] = petWindows();
  const own = sessionOf(pet);
  assert.equal(full.options.webPreferences.partition, undefined);
  assert.notEqual(own, electron.session.defaultSession);
  assert.doesNotMatch(pet.options.webPreferences.partition, /^persist:/);
  assert.deepEqual(own.schemes, ["artybox", "http", "https"]);
  assert.equal(own.proxies[0].proxyRules, "http://127.0.0.1:1");
  let isCancelled;
  own.beforeRequest({ id: 1, url: "https://elsewhere.example/", method: "GET" }, ({ cancel }) => (isCancelled = cancel));
  assert.equal(isCancelled, true);
  let isAllowed;
  own.request(pet.webContents, "geolocation", (value) => (isAllowed = value), SOUND_REQUEST);
  assert.equal(isAllowed, false);
  assert.equal(await fullPage.call("pet:is-chat-here"), false);
});

test("the pet's session is refused the memory routes, and the full window's is not", async () => {
  const { full, fullPage } = await start({ pet: { isOpen: true } });
  writeFileSync(join(electron.app.folder, "settings.json"), JSON.stringify({ servers: [SERVER] }));
  await fullPage.call("shell:open-server", SERVER);
  const isCancelled = (window, path) => {
    let answer;
    sessionOf(window).beforeRequest({ id: 1, url: `${SERVER}${path}`, method: "GET" }, ({ cancel }) => (answer = cancel));
    return answer;
  };
  const [pet] = petWindows();
  for (const path of ["/v1/artybox/memory", "/v1/artybox/memory/facts", "/arty/v1/artybox/memory/undo"]) assert.deepEqual([isCancelled(pet, path), isCancelled(full, path)], [true, false], path);
  assert.equal(isCancelled(pet, "/v1/chat/completions"), false);
});

const storedIn = (window) => {
  const { webContents } = window;
  const event = { senderFrame: webContents.mainFrame };
  webContents.ipc.emit("pet:read-stored", event);
  return event.returnValue;
};

test("the pet's page starts with what the full page has stored now", async () => {
  const { full, fullPage } = await start();
  fullPage.stored = { "artybox.base-url": SERVER };
  await fullPage.call("pet:change", "isOpen", true);
  await settled();
  const [pet] = petWindows();
  assert.deepEqual(storedIn(pet), { "artybox.base-url": SERVER });
  assert.equal(storedIn(full), null);
  const foreign = { senderFrame: { url: "https://example.com/", parent: null } };
  pet.webContents.ipc.emit("pet:read-stored", foreign);
  assert.equal(foreign.returnValue, null);
});

test("a full page that is still loading is not asked what it stored, and the pet waits for it", async () => {
  const { full, fullPage } = await start({ isReady: false });
  const isAsked = () => full.webContents.sent.some(([channel]) => channel === "pet:look-up-stored");
  petItem().click({ checked: true });
  await settled();
  assert.deepEqual([isAsked(), petWindows().length], [false, 0]);
  await fullPage.call("pet:ready");
  await settled();
  assert.deepEqual([isAsked(), petWindows().length], [true, 1]);
});

test("a full page that does not say what it stored keeps its chat, and no pet opens", async (context) => {
  const { fullPage } = await start();
  fullPage.stored = null;
  context.mock.timers.enable({ apis: ["setTimeout"] });
  await fullPage.call("pet:change", "isOpen", true);
  await settled();
  context.mock.timers.tick(STORED_WAIT_MS);
  await settled();
  assert.deepEqual([petWindows().length, saved().isOpen, fullPage.kinds()], [0, false, []]);
  assert.match(fullPage.settings.at(-1).problem, /could not open.*did not answer/);
});

test("a shown pet may not listen once its chat is on the way back", async () => {
  const { fullPage, pages } = await start({ pet: { isOpen: true } });
  const [pet] = petWindows();
  assert.equal(mayListen(pet), true);
  pages[0].answers.take = () => "nothing";
  await fullPage.call("pet:change", "isOpen", false);
  await settled();
  assert.deepEqual([pet.isVisible(), mayListen(pet), isOffered(pet)], [true, false, false]);
});

test("a pet that holds the chat may not listen while it cannot be seen", async () => {
  await start({ pet: { isOpen: true } });
  const [pet] = petWindows();
  pet.minimized = true;
  assert.deepEqual([mayListen(pet), isOffered(pet)], [false, false]);
  pet.minimized = false;
  assert.equal(mayListen(pet), true);
});

test("a pet whose window never loads leaves no window behind", async () => {
  const { fullPage } = await start();
  electron.BrowserWindow.prototype.loadURL = async function fail(url) {
    await loadURL.call(this, url);
    throw new Error("ERR_FAILED");
  };
  await fullPage.call("pet:change", "isOpen", true);
  await settled();
  assert.deepEqual([petWindows().length, saved().isOpen], [0, false]);
  assert.match(fullPage.settings.at(-1).problem, /could not open.*ERR_FAILED/);
});

test("quitting ends the helper that watches for full-screen programs", async (context) => {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), kills: 0, kill: () => (child.kills += 1) });
  context.mock.method(childProcess, "spawn", () => child);
  syncBuiltinESMExports();
  context.after(() => {
    context.mock.restoreAll();
    syncBuiltinESMExports();
  });
  Object.defineProperty(process, "platform", { ...platform, value: "win32" });
  const starting = start({ pet: { isOpen: true } });
  child.stdout.write("0 5\r\n");
  await starting;
  await settled();
  assert.deepEqual([petWindows().length, child.kills], [1, 0]);
  electron.app.emit("will-quit");
  assert.equal(child.kills, 1);
});

test("what a page says about the pet is checked before it is used", async () => {
  const { fullPage, pages } = await start({ pet: { isOpen: true } });
  for (const [name, value] of [["bounds", { x: 1 }], ["walks", "yes"], ["size", "huge"]]) assert.throws(() => fullPage.call("pet:change", name, value));
  assert.equal((await fullPage.call("pet:read")).switches.walks, false);
  for (const stored of [null, "x", { "artybox.portrait": 1 }]) assert.throws(() => fullPage.call("pet:stored", stored));
  for (const report of [null, { isTalking: "yes", isMotionReduced: false, isDraftSent: false, solid: [] }, { isTalking: false, isMotionReduced: false, isDraftSent: false, solid: [{ x: "0" }] }]) assert.throws(() => pages[0].call("pet:report", report));
});

test("after a crash of the pet the full window gets back only a draft that was not sent", async () => {
  for (const [isDraftSent, draft] of [[false, "and then"], [true, ""]]) {
    freshElectron();
    const { fullPage, pages } = await start();
    fullPage.chat = madeUpChat({ draft: "and then" });
    await fullPage.call("pet:change", "isOpen", true);
    await settled();
    assert.equal(pages[0].chat.draft, "and then");
    await pages[0].call("pet:report", { isTalking: true, isMotionReduced: false, isDraftSent, solid: [] });
    petWindows()[0].webContents.emit("render-process-gone");
    await settled();
    assert.deepEqual([petWindows().length, fullPage.chat.draft], [0, draft]);
  }
});
