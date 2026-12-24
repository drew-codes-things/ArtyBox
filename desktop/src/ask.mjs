import { fileURLToPath } from "node:url";
import { checkedAnswer, requireOwnPage } from "./checks.mjs";
import { ASK_HOST, hostEnd, shellPage } from "./rules.mjs";
import { createShellWindow } from "./window.mjs";

const PRELOAD = fileURLToPath(new URL("./ask-preload.cjs", import.meta.url));
const TEXT_SIZE = { width: 480, height: 230 };
const ADDRESS_SIZE = { width: 480, height: 340 };

export function askPerson({ parent, question, reveal, signal }) {
  return new Promise((resolve, reject) => {
    const size = question.address === undefined ? TEXT_SIZE : ADDRESS_SIZE;
    const { window, loaded } = createShellWindow({
      page: shellPage(ASK_HOST),
      preload: PRELOAD,
      look: { ...size, useContentSize: true, parent, modal: true, resizable: false, minimizable: false, maximizable: false, title: "ArtyBox" },
    });
    let answer = null;
    const { ipc } = window.webContents;
    const shown = new Promise((settle) => window.once("show", settle)).then(() => undefined);
    ipc.handle("ask:question", (event) => {
      requireOwnPage(event, window.webContents, ASK_HOST);
      return question.address === undefined ? question : { ...question, end: hostEnd(question.address) };
    });
    ipc.handle("ask:shown", (event) => {
      requireOwnPage(event, window.webContents, ASK_HOST);
      return shown;
    });
    ipc.handle("ask:answer", (event, given) => {
      requireOwnPage(event, window.webContents, ASK_HOST);
      answer = checkedAnswer(given);
      setImmediate(() => window.isDestroyed() || window.close());
    });
    window.once("closed", () => resolve(answer));
    signal.addEventListener("abort", () => {
      answer = null;
      window.destroy();
    });
    loaded.then(() => window.isDestroyed() || reveal(window)).catch((error) => {
      if (window.isDestroyed()) return;
      reject(error);
      window.destroy();
    });
  });
}
