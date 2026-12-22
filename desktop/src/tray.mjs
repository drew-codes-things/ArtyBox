import { Menu, Tray } from "electron";
import { fileURLToPath } from "node:url";

const ICON = fileURLToPath(new URL("../icons/tray.png", import.meta.url));

export function createTray({ show, setMuted, quit }) {
  const tray = new Tray(ICON);
  tray.setToolTip("ArtyBox");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Show", click: show },
      { label: "Mute", type: "checkbox", checked: false, click: (item) => setMuted(item.checked) },
      { label: "Quit", click: quit },
    ]),
  );
  tray.on("click", show);
  return tray;
}
