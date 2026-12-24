import { EventEmitter } from "node:events";
import { mkdtempSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const FAKE = "fake:electron";
const NAMES = ["app", "BrowserWindow", "Menu", "powerMonitor", "protocol", "safeStorage", "screen", "session", "shell", "Tray"];

export const seen = { windows: [], trays: [], opened: [], quits: 0, switches: [] };

class Contents extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.sent = [];
    this.crashes = 0;
    this.reloads = 0;
    this.handlers = {};
    this.ipc = Object.assign(new EventEmitter(), { handle: (name, run) => (this.handlers[name] = run) });
    this.mainFrame = { url: "", parent: null };
  }
  setWebRTCIPHandlingPolicy(policy) {
    this.webRtcPolicy = policy;
  }
  setWindowOpenHandler(run) {
    this.openWindow = (url) => run({ url });
  }
  getURL() {
    return this.mainFrame.url;
  }
  send(...message) {
    this.sent.push(message);
  }
  isDestroyed() {
    return false;
  }
  forcefullyCrashRenderer() {
    this.crashes += 1;
  }
  reload() {
    this.reloads += 1;
  }
  setAudioMuted(muted) {
    this.muted = muted;
  }
}

class BrowserWindow extends EventEmitter {
  static getAllWindows() {
    return seen.windows.filter((window) => !window.isDestroyed());
  }
  constructor(options) {
    super();
    this.options = options;
    this.visible = false;
    this.minimized = false;
    this.destroyed = false;
    this.webContents = new Contents(options);
    seen.windows.push(this);
  }
  async loadURL(url) {
    this.webContents.mainFrame.url = url;
  }
  isVisible() {
    return this.visible;
  }
  isMinimized() {
    return this.minimized;
  }
  isDestroyed() {
    return this.destroyed;
  }
  restore() {
    this.minimized = false;
  }
  show() {
    this.visible = true;
    this.emit("show");
  }
  showInactive() {
    this.show();
  }
  focus() {}
  getBounds() {
    const { x, y, width, height } = this.options;
    return { x, y, width, height };
  }
  setBounds(bounds) {
    Object.assign(this.options, bounds);
  }
  setAlwaysOnTop(isOnTop) {
    this.isOnTop = isOnTop;
  }
  setIgnoreMouseEvents(isIgnored) {
    this.ignoresMouse = isIgnored;
  }
  hide() {
    this.visible = false;
    this.emit("hide");
  }
  getNormalBounds() {
    return { x: 1, y: 2, width: 900, height: 700 };
  }
  close() {
    let isKept = false;
    this.emit("close", { preventDefault: () => (isKept = true) });
    if (!isKept) this.destroy();
  }
  destroy() {
    this.destroyed = true;
    this.emit("closed");
  }
}

class Tray extends EventEmitter {
  static broken = false;
  constructor(icon) {
    super();
    if (Tray.broken) throw new Error("no tray");
    this.icon = icon;
    seen.trays.push(this);
  }
  setImage(icon) {
    this.icon = icon;
  }
  setToolTip(text) {
    this.text = text;
  }
  setContextMenu(menu) {
    this.menu = menu;
  }
  isDestroyed() {
    return false;
  }
  destroy() {}
}

const MAIN_DISPLAY = { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
const app = new EventEmitter();
Object.assign(app, {
  requestSingleInstanceLock: () => true,
  whenReady: async () => undefined,
  getPath: () => app.folder,
  commandLine: { appendSwitch: (...given) => seen.switches.push(given) },
  quit: () => {
    seen.quits += 1;
    app.emit("before-quit");
  },
});

function fakeSession() {
  const made = {
    schemes: [],
    proxies: [],
    resolveProxy: async () => "DIRECT",
    setProxy: async (proxy) => void made.proxies.push(proxy),
    protocol: { handle: (scheme) => made.schemes.push(scheme) },
    setPermissionRequestHandler: (run) => (made.request = run),
    setPermissionCheckHandler: (run) => (made.check = run),
    webRequest: { onBeforeRequest: (run) => (made.beforeRequest = run), onCompleted: () => undefined, onErrorOccurred: () => undefined },
  };
  return made;
}

const defaultSession = fakeSession();
const partitions = new Map();
function fromPartition(name) {
  if (!partitions.has(name)) partitions.set(name, fakeSession());
  return partitions.get(name);
}

export function sessionOf(window) {
  const { partition } = window.options.webPreferences;
  return partition === undefined ? defaultSession : fromPartition(partition);
}

export const electron = {
  app,
  BrowserWindow,
  Tray,
  Menu: { buildFromTemplate: (items) => items, setApplicationMenu: () => undefined },
  protocol: { registerSchemesAsPrivileged: () => undefined },
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptString: (text) => Buffer.from(text).reverse(),
    decryptString: (sealed) => Buffer.from(sealed).reverse().toString(),
  },
  screen: Object.assign(new EventEmitter(), {
    getAllDisplays: () => [MAIN_DISPLAY],
    getPrimaryDisplay: () => MAIN_DISPLAY,
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
  }),
  powerMonitor: { getSystemIdleTime: () => 0 },
  session: { defaultSession, fromPartition },
  shell: { openExternal: async (address) => void seen.opened.push(address) },
};

globalThis.fakeElectron = electron;
registerHooks({
  resolve: (name, context, next) => (name === "electron" ? { url: FAKE, shortCircuit: true } : next(name, context)),
  load: (url, context, next) =>
    url === FAKE ? { format: "module", source: `export const { ${NAMES.join(", ")} } = globalThis.fakeElectron;`, shortCircuit: true } : next(url, context),
});

export function freshElectron() {
  app.removeAllListeners();
  electron.screen.removeAllListeners();
  Object.assign(seen, { windows: [], trays: [], opened: [], quits: 0, switches: [] });
  partitions.clear();
  defaultSession.setProxy = async () => undefined;
  Tray.broken = false;
  app.folder = mkdtempSync(join(tmpdir(), "artybox-shell-"));
}
