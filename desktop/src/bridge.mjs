import { checkedKey, checkedOrigin, checkedQuestion, requireOwnPage } from "./checks.mjs";
import { APP_HOST } from "./rules.mjs";

export function connectBridge(contents, { gate, door, keys, ask }) {
  contents.ipc.handle("shell:open-server", async (event, address) => {
    requireOwnPage(event, contents, APP_HOST);
    const origin = checkedOrigin(address);
    if (!(await door.admits(origin))) throw new Error("This server was not allowed");
    await gate.open(origin);
    return keys.read(origin);
  });
  contents.ipc.handle("shell:save-key", (event, address, key) => {
    requireOwnPage(event, contents, APP_HOST);
    if (key === null) {
      keys.forget();
      return true;
    }
    return keys.save(checkedOrigin(address), checkedKey(key));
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
