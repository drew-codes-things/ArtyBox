import { app, BrowserWindow } from "electron";
import { lockedOptions } from "./windowoptions.mjs";
import { shellPage, staysInWindow } from "./rules.mjs";

const QUIT_KEY = "q";

export function isQuitKey({ type, key, control, meta, alt, shift }, platform) {
  const isHeld = platform === "darwin" ? meta && !control : control && !meta;
  return type === "keyDown" && key.toLowerCase() === QUIT_KEY && isHeld && !alt && !shift;
}

export function lockContents(contents, openOutside) {
  const keepInside = (event) => {
    if (staysInWindow(contents.getURL(), event.url)) return;
    event.preventDefault();
    openOutside(event.url);
  };
  contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
  contents.on("will-frame-navigate", keepInside);
  contents.on("will-redirect", keepInside);
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.on("will-prevent-unload", (event) => event.preventDefault());
  contents.on("before-input-event", (event, input) => {
    if (!isQuitKey(input, process.platform)) return;
    event.preventDefault();
    app.quit();
  });
  contents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: "deny" };
  });
}

export function createShellWindow({ host, preload, look, openOutside = () => undefined }) {
  const window = new BrowserWindow(lockedOptions(look, preload));
  lockContents(window.webContents, openOutside);
  const loaded = window.loadURL(shellPage(host));
  return { window, loaded };
}
