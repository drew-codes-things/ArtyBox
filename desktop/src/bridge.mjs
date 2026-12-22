import { checkedKey, checkedOrigin, checkedQuestion, requireOwnPage } from "./checks.mjs";
import { APP_HOST } from "./rules.mjs";

function saveHeldKey(keys, origin) {
  try {
    keys.saveHeld(origin);
  } catch (error) {
    console.error("ArtyBox could not keep the key:", error.code ?? error.message);
  }
}

export function connectBridge(contents, { gate, door, keys, ask }) {
  contents.ipc.handle("shell:open-server", async (event, address) => {
    requireOwnPage(event, contents, APP_HOST);
    const origin = checkedOrigin(address);
    if (!(await door.admits(origin))) throw new Error("This server was not allowed");
    await gate.open(origin);
    saveHeldKey(keys, origin);
    return keys.read(origin);
  });
  contents.ipc.handle("shell:save-key", (event, address, key) => {
    requireOwnPage(event, contents, APP_HOST);
    if (key === null) {
      keys.forget();
      return true;
    }
    const origin = checkedOrigin(address);
    return door.isOpenTo(origin) ? keys.save(origin, checkedKey(key)) : keys.hold(origin, checkedKey(key));
  });
  contents.ipc.on("shell:ask", async (event, message, initial) => {
    let answer = null;
    try {
      requireOwnPage(event, contents, APP_HOST);
      answer = await ask(checkedQuestion(message, initial));
    } finally {
      event.returnValue = answer;
    }
  });
}
