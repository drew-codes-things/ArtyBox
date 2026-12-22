import { checkedKey, checkedOrigin, checkedQuestion, requireOwnPage } from "./checks.mjs";
import { APP_HOST } from "./rules.mjs";

export function connectBridge(contents, { gate, keys, ask }) {
  contents.ipc.handle("shell:open-server", (event, address) => {
    requireOwnPage(event, contents, APP_HOST);
    const origin = checkedOrigin(address);
    gate.open(origin);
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
