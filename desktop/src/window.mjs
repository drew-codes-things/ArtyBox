import { BrowserWindow, shell } from "electron";
import { lockedOptions } from "./windowoptions.mjs";
import { outsideLink, shellPage, staysInWindow } from "./rules.mjs";

function openOutside(address) {
  const link = outsideLink(address);
  if (link !== null) void shell.openExternal(link);
}

export function lockContents(contents) {
  const keepInside = (event) => {
    if (staysInWindow(contents.getURL(), event.url)) return;
    event.preventDefault();
    openOutside(event.url);
  };
  contents.on("will-frame-navigate", keepInside);
  contents.on("will-redirect", keepInside);
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: "deny" };
  });
}

export function createShellWindow({ host, preload, look }) {
  const window = new BrowserWindow(lockedOptions(look, preload));
  lockContents(window.webContents);
  const loaded = window.loadURL(shellPage(host));
  return { window, loaded };
}
