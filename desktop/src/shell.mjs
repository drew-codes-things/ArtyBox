import { app, BrowserWindow, Menu, protocol, safeStorage, screen, session, shell as system } from "electron";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { askPerson } from "./ask.mjs";
import { connectBridge } from "./bridge.mjs";
import { ClickPass, createLinkOpener, QuestionDesk, ServerDoor } from "./consent.mjs";
import { answerFile } from "./files.mjs";
import { KeyStore } from "./keystore.mjs";
import { Microphone } from "./microphone.mjs";
import { ServerGate, switchOffNameLookups } from "./network.mjs";
import { PET_SESSION, setupPet } from "./pet.mjs";
import { MIN_SIZE, placeWindow } from "./place.mjs";
import { APP_HOST, ASK_HOST, holdsPermission, isMemoryRoute, mayAskForPermission, SCHEME, shellPage } from "./rules.mjs";
import { allowServer, readSettings, saveBounds } from "./settings.mjs";
import { createTray } from "./tray.mjs";
import { createShellWindow } from "./window.mjs";

const PRELOAD = fileURLToPath(new URL("./preload.cjs", import.meta.url));
const ASK_ROOT = fileURLToPath(new URL("../ask", import.meta.url));
const SETTINGS_FILE = "settings.json";
const PET_FILE = "pet.json";
const KEY_FILE = "connection.sealed";
const SYSTEM_PROXY_SESSION = "system-proxy";
const QUIT_WAIT_MS = 3000;
const MAC_MENU = [{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }];

function guardSession(target, { gate, microphoneOf, webRoot, mayPass }) {
  const roots = { [APP_HOST]: webRoot, [ASK_HOST]: ASK_ROOT };
  target.protocol.handle(SCHEME, (request) => answerFile(request, roots));
  target.setPermissionRequestHandler((contents, permission, done, details) => {
    const microphone = microphoneOf(contents);
    const isAllowed = mayAskForPermission(permission, details) && microphone !== null && microphone.mayStart();
    if (isAllowed) microphone.started();
    done(isAllowed);
  });
  target.setPermissionCheckHandler((contents, permission, origin, details) => holdsPermission(permission, origin, details) && microphoneOf(contents)?.mayStart() === true);
  return gate.guard(target, mayPass);
}

function destroyWindows() {
  for (const window of BrowserWindow.getAllWindows()) window.destroy();
}

async function openShell({ webRoot, mayShow }) {
  const settingsFile = join(app.getPath("userData"), SETTINGS_FILE);
  const settings = readSettings(settingsFile);
  const gate = new ServerGate((origin) => session.fromPartition(SYSTEM_PROXY_SESSION).resolveProxy(origin));
  const keys = new KeyStore({ file: join(app.getPath("userData"), KEY_FILE), vault: safeStorage, platform: process.platform });
  const isShown = () => window.isVisible() && !window.isMinimized();
  const showMicrophone = () => tray.showMicrophone(microphone.isOn() || pet.isListening());
  const microphone = new Microphone({ isShown: () => pet.mayFullListen() && isShown(), onChange: showMicrophone, onPageEnded: () => questions.abandon() });
  const microphoneOf = (contents) => (contents === window.webContents ? microphone : pet.microphoneOf(contents));
  const pass = new ClickPass();
  let quitting = false;
  let isMuted = false;

  const questions = new QuestionDesk((question, signal) => (quitting ? null : askPerson({ parent: window, question, reveal: revealOverWindow, signal })));
  const unlessQuitting = async (answering) => {
    const answer = await answering;
    return quitting ? new Promise(() => undefined) : answer;
  };
  const confirmServer = (message, address) => unlessQuitting(questions.confirmServer(message, address));
  const door = new ServerDoor({ allowed: () => readSettings(settingsFile).servers, allow: (origin) => allowServer(settingsFile, origin), confirm: confirmServer });
  const openLink = createLinkOpener({ pass, holdsKey: (link) => keys.appearsIn(link), confirm: (message, address) => unlessQuitting(questions.confirmLink(message, address)), open: (link) => system.openExternal(link) });

  Menu.setApplicationMenu(process.platform === "darwin" ? Menu.buildFromTemplate(MAC_MENU) : null);
  await guardSession(session.defaultSession, { gate, microphoneOf, webRoot });
  await guardSession(session.fromPartition(PET_SESSION), { gate, microphoneOf, webRoot, mayPass: (address) => !isMemoryRoute(address) });

  const place = placeWindow(settings.bounds, screen.getAllDisplays().map((display) => display.workArea));
  const { window, loaded } = createShellWindow({
    page: shellPage(APP_HOST),
    preload: PRELOAD,
    look: { ...place, minWidth: MIN_SIZE.width, minHeight: MIN_SIZE.height, title: "ArtyBox" },
    openOutside: (address) => void openLink(address),
  });
  microphone.watch(window.webContents);
  window.webContents.on("input-event", (_event, input) => {
    pass.hear(input);
    door.hear(input);
  });

  const show = () => {
    if (!mayShow) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  };
  const revealOverWindow = (dialog) => {
    if (!mayShow) return;
    if (window.isVisible()) dialog.show();
    else window.once("show", () => dialog.isDestroyed() || dialog.show());
  };
  connectBridge(window.webContents, { gate, door, keys, ask: (question) => questions.askForPage(question) });

  const leaveWindow = async () => {
    if (await tray.works()) window.hide();
    else app.quit();
  };
  window.on("close", (event) => {
    saveBounds(settingsFile, window.getNormalBounds());
    if (quitting) return;
    event.preventDefault();
    void leaveWindow();
  });
  window.on("hide", () => void microphone.endPageThatHadIt());
  window.on("minimize", () => void microphone.endPageThatHadIt());
  app.on("before-quit", () => {
    if (quitting) return;
    quitting = true;
    setTimeout(destroyWindows, QUIT_WAIT_MS);
  });
  app.on("second-instance", show);
  app.on("activate", show);

  const pet = setupPet({
    file: join(app.getPath("userData"), PET_FILE),
    preload: PRELOAD,
    connection: { gate, door, keys },
    full: { window, microphone, isShown },
    mayShow,
    isQuitting: () => quitting,
    isMuted: () => isMuted,
    onChange: () => tray.refresh(),
    onMicrophone: showMicrophone,
  });
  const setMuted = (muted) => {
    isMuted = muted;
    window.webContents.setAudioMuted(muted);
    pet.setMuted(muted);
  };
  const tray = createTray({ show, setMuted, quit: () => app.quit(), pet });
  app.once("will-quit", () => tray.destroy());
  if (!settings.startHidden || !(await tray.works())) show();
  return { window, loaded, microphone };
}

export async function startShell({ webRoot, mayShow = true }) {
  protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return null;
  }
  switchOffNameLookups(app.commandLine);
  await app.whenReady();
  return openShell({ webRoot, mayShow });
}
