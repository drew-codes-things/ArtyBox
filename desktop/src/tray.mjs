import { Menu, Tray } from "electron";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const icon = (name) => fileURLToPath(new URL(`../icons/${name}.png`, import.meta.url));
const QUIET = { icon: icon("tray"), text: "ArtyBox" };
const LISTENING = { icon: icon("tray-microphone"), text: "ArtyBox: microphone on" };
const TRAY_QUESTION = [
  "--session",
  "--print-reply",
  "--dest=org.kde.StatusNotifierWatcher",
  "/StatusNotifierWatcher",
  "org.freedesktop.DBus.Properties.Get",
  "string:org.kde.StatusNotifierWatcher",
  "string:IsStatusNotifierHostRegistered",
];
const TRAY_ANSWER_MS = 2000;

export async function desktopShowsTrays(platform, run = promisify(execFile)) {
  if (platform !== "linux") return true;
  try {
    const { stdout } = await run("dbus-send", TRAY_QUESTION, { timeout: TRAY_ANSWER_MS });
    return /boolean true/.test(stdout);
  } catch {
    return false;
  }
}

function openTray() {
  try {
    return new Tray(QUIET.icon);
  } catch (error) {
    console.error("ArtyBox has no tray icon:", error.message);
    return null;
  }
}

export function createTray({ show, setMuted, quit, platform = process.platform }) {
  const tray = openTray();
  let isMuted = false;
  const showMicrophone = (isOn) => {
    if (tray === null || tray.isDestroyed()) return;
    const look = isOn ? LISTENING : QUIET;
    const microphone = isOn ? [{ label: "Microphone is on", enabled: false }] : [];
    const mute = (item) => {
      isMuted = item.checked;
      setMuted(isMuted);
    };
    tray.setImage(look.icon);
    tray.setToolTip(look.text);
    tray.setContextMenu(
      Menu.buildFromTemplate([...microphone, { label: "Show", click: show }, { label: "Mute", type: "checkbox", checked: isMuted, click: mute }, { label: "Quit", click: quit }]),
    );
  };
  showMicrophone(false);
  tray?.on("click", show);
  return {
    showMicrophone,
    works: async () => tray !== null && (await desktopShowsTrays(platform)),
    destroy: () => tray?.destroy(),
  };
}
