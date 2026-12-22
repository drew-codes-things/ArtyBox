import { app, Menu, protocol, safeStorage, screen, session } from "electron";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { askPerson } from "./ask.mjs";
import { connectBridge } from "./bridge.mjs";
import { answerFile } from "./files.mjs";
import { KeyStore } from "./keystore.mjs";
import { ServerGate } from "./network.mjs";
import { MIN_SIZE, placeWindow } from "./place.mjs";
import { APP_HOST, ASK_HOST, holdsPermission, mayAskForPermission, SCHEME } from "./rules.mjs";
import { readSettings, saveBounds } from "./settings.mjs";
import { createTray } from "./tray.mjs";
import { createShellWindow } from "./window.mjs";

const PRELOAD = fileURLToPath(new URL("./preload.cjs", import.meta.url));
const ASK_ROOT = fileURLToPath(new URL("../ask", import.meta.url));
const SETTINGS_FILE = "settings.json";
const KEY_FILE = "connection.sealed";
const MAC_MENU = [{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }];

function guardSession(target, gate, webRoot) {
  const roots = { [APP_HOST]: webRoot, [ASK_HOST]: ASK_ROOT };
  target.protocol.handle(SCHEME, (request) => answerFile(request, roots));
  target.setPermissionRequestHandler((_contents, permission, done, details) => done(mayAskForPermission(permission, details)));
  target.setPermissionCheckHandler((_contents, permission, origin, details) => holdsPermission(permission, origin, details));
  gate.guard(target);
}

function openShell({ webRoot, mayShow }) {
  const settingsFile = join(app.getPath("userData"), SETTINGS_FILE);
  const settings = readSettings(settingsFile);
  const gate = new ServerGate();
  const keys = new KeyStore({ file: join(app.getPath("userData"), KEY_FILE), vault: safeStorage, platform: process.platform });
  let quitting = false;

  Menu.setApplicationMenu(process.platform === "darwin" ? Menu.buildFromTemplate(MAC_MENU) : null);
  guardSession(session.defaultSession, gate, webRoot);

  const place = placeWindow(settings.bounds, screen.getAllDisplays().map((display) => display.workArea));
  const { window, loaded } = createShellWindow({
    host: APP_HOST,
    preload: PRELOAD,
    look: { ...place, minWidth: MIN_SIZE.width, minHeight: MIN_SIZE.height, title: "ArtyBox" },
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
  connectBridge(window.webContents, {
    gate,
    keys,
    ask: (question) => (quitting ? null : askPerson({ parent: window, question, reveal: revealOverWindow })),
  });

  window.on("close", (event) => {
    saveBounds(settingsFile, window.getNormalBounds());
    if (quitting) return;
    event.preventDefault();
    window.hide();
  });
  app.on("before-quit", () => {
    quitting = true;
  });
  app.on("second-instance", show);
  app.on("activate", show);

  const tray = createTray({ show, setMuted: (muted) => window.webContents.setAudioMuted(muted), quit: () => app.quit() });
  app.once("will-quit", () => tray.destroy());
  if (!settings.startHidden) show();
  return { window, loaded };
}

export async function startShell({ webRoot, mayShow = true }) {
  protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return null;
  }
  await app.whenReady();
  return openShell({ webRoot, mayShow });
}
