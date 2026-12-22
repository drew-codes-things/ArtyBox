import { fileURLToPath } from "node:url";
import { checkedAnswer, requireOwnPage } from "./checks.mjs";
import { ASK_HOST } from "./rules.mjs";
import { createShellWindow } from "./window.mjs";

const PRELOAD = fileURLToPath(new URL("./ask-preload.cjs", import.meta.url));
const SIZE = { width: 480, height: 230 };

export function askPerson({ parent, question, reveal }) {
  return new Promise((resolve, reject) => {
    const { window, loaded } = createShellWindow({
      host: ASK_HOST,
      preload: PRELOAD,
      look: { ...SIZE, useContentSize: true, parent, modal: true, resizable: false, minimizable: false, maximizable: false, title: "ArtyBox" },
    });
    let answer = null;
    const { ipc } = window.webContents;
    ipc.handle("ask:question", (event) => {
      requireOwnPage(event, window.webContents, ASK_HOST);
      return question;
    });
    ipc.handle("ask:answer", (event, given) => {
      requireOwnPage(event, window.webContents, ASK_HOST);
      answer = checkedAnswer(given);
      setImmediate(() => window.close());
    });
    window.once("closed", () => resolve(answer));
    loaded.then(() => reveal(window)).catch((error) => {
      if (window.isDestroyed()) return;
      reject(error);
      window.destroy();
    });
  });
}
