import { Menu, Tray } from "electron";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { PET_HABITS } from "./petrules.mjs";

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

export function petItems({ read, change }) {
  const { switches, unavailable } = read();
  const item = (name, label) => ({ label, type: "checkbox", checked: switches[name], enabled: !unavailable.includes(name), click: ({ checked }) => change({ [name]: checked }) });
  const habits = Object.entries(PET_HABITS).map(([name, label]) => item(name, label));
  return [item("isOpen", "Desktop pet"), { label: "Pet habits", submenu: habits }];
}

export function createTray({ show, setMuted, quit, pet = null, platform = process.platform }) {
  const tray = openTray();
  let isMuted = false;
  let isMicrophoneOn = false;
  const refresh = () => {
    if (tray === null || tray.isDestroyed()) return;
    const look = isMicrophoneOn ? LISTENING : QUIET;
    const microphone = isMicrophoneOn ? [{ label: "Microphone is on", enabled: false }] : [];
    const mute = (item) => {
      isMuted = item.checked;
      setMuted(isMuted);
    };
    tray.setImage(look.icon);
    tray.setToolTip(look.text);
    tray.setContextMenu(
      Menu.buildFromTemplate([...microphone, { label: "Show", click: show }, { label: "Mute", type: "checkbox", checked: isMuted, click: mute }, ...(pet === null ? [] : petItems(pet)), { label: "Quit", click: quit }]),
    );
  };
  const showMicrophone = (isOn) => {
    isMicrophoneOn = isOn;
    refresh();
  };
  refresh();
  tray?.on("click", show);
  return {
    showMicrophone,
    refresh,
    works: async () => tray !== null && (await desktopShowsTrays(platform)),
    destroy: () => tray?.destroy(),
  };
}
