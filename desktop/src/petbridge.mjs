import { checkedPetChange, checkedPetReport, checkedStored, isOwnPage, requireOwnPage } from "./checks.mjs";
import { APP_HOST } from "./rules.mjs";

function ownPageOnly(contents) {
  return (name, run) =>
    contents.ipc.handle(name, (event, ...given) => {
      requireOwnPage(event, contents, APP_HOST);
      return run(...given);
    });
}

function answerStored(contents, read) {
  contents.ipc.on("pet:read-stored", (event) => {
    event.returnValue = isOwnPage(event, contents, APP_HOST) ? read() : null;
  });
}

function connectChat(handle, { page, isChatHere, onReady }) {
  handle("pet:is-chat-here", () => isChatHere());
  handle("pet:ready", () => {
    page.pageIsReady();
    onReady();
  });
  handle("pet:answer", (id, result) => page.answer(id, result));
}

export function connectFullPage(contents, { page, isChatHere, onReady, read, change, hearStored }) {
  const handle = ownPageOnly(contents);
  answerStored(contents, () => null);
  handle("pet:stored", (stored) => hearStored(checkedStored(stored)));
  connectChat(handle, { page, isChatHere, onReady });
  handle("pet:read", () => read());
  handle("pet:change", (name, value) => change(checkedPetChange(name, value)));
}

export function connectPetPage(contents, { page, hear, stored }) {
  const handle = ownPageOnly(contents);
  answerStored(contents, () => stored);
  connectChat(handle, { page, isChatHere: () => false, onReady: () => undefined });
  handle("pet:report", (report) => hear(checkedPetReport(report)));
}

export function petConnection({ gate, door, keys }) {
  return {
    gate,
    door: { admits: async (origin) => door.isOpenTo(origin), isOpenTo: () => true },
    keys: { read: (origin) => keys.read(origin), saveHeld: () => undefined, save: () => true, hold: () => true, forget: () => undefined },
    ask: () => null,
  };
}
