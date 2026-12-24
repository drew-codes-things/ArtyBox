import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { ChatMover, RECALL_WAIT_MS } from "../src/chatmove.mjs";

const CHAT = { messages: [{ role: "user", content: "hello" }], listens: true, isMuted: false, model: "arty", key: null, draft: "", isDraftCut: false };
const WAIT_MS = 20;
const never = () => new Promise(() => undefined);

function rig({ fullStop, fullStart, petStart, petStop, petRecall = async () => CHAT } = {}) {
  const events = [];
  const listening = new Set(["full"]);
  let mostListening = 1;
  const place = (name, start, stop, recall) => ({
    recall: async () => {
      events.push([`${name} is asked`]);
      return recall();
    },
    start: async (chat) => {
      events.push([`${name} starts`, chat]);
      listening.add(name);
      mostListening = Math.max(mostListening, listening.size);
      await start?.();
    },
    stop: async () => {
      events.push([`${name} stops`]);
      await stop?.();
      listening.delete(name);
      return CHAT;
    },
  });
  return {
    full: place("full", fullStart, fullStop),
    pet: place("pet", petStart, petStop, petRecall),
    names: () => events.map(([name]) => name),
    chats: () => events.filter(([, chat]) => chat !== undefined).map(([, chat]) => chat),
    listening,
    mostListening: () => mostListening,
  };
}

const refuses = (message) => async () => {
  throw new Error(message);
};

test("the chat moves whole after the first window stopped", async () => {
  const { full, pet, names, chats, mostListening } = rig();
  assert.deepEqual(await new ChatMover().move(full, pet), { place: "moved", problems: [] });
  assert.deepEqual(names(), ["full stops", "pet starts"]);
  assert.deepEqual(chats(), [CHAT]);
  assert.equal(mostListening(), 1);
});

test("a failed move stops the new window before the chat is put back", async () => {
  const { full, pet, names, chats, mostListening } = rig({ petStart: refuses("no microphone") });
  assert.deepEqual(await new ChatMover().move(full, pet), { place: "restored", problems: ["no microphone"] });
  assert.deepEqual(names(), ["full stops", "pet starts", "pet is asked", "pet stops", "full starts"]);
  assert.deepEqual(chats(), [CHAT, CHAT]);
  assert.equal(mostListening(), 1);
});

test("what was said while the new window failed to start goes back too, and the listening switch with it", async () => {
  const messages = [...CHAT.messages, { role: "user", content: "are you there" }];
  for (const petStart of [refuses("no microphone"), never]) {
    const { full, pet, chats } = rig({ petStart, petRecall: async () => ({ ...CHAT, messages, listens: false }) });
    assert.equal((await new ChatMover({ waitMs: WAIT_MS }).move(full, pet)).place, "restored");
    assert.deepEqual(chats().at(-1), { ...CHAT, messages });
  }
});

test("a new window that does not say what was said cannot keep the chat from going back", async () => {
  for (const petRecall of [refuses("no chat here"), never]) {
    const { full, pet, chats } = rig({ petStart: refuses("no microphone"), petRecall });
    assert.equal((await new ChatMover({ waitMs: WAIT_MS }).move(full, pet)).place, "restored");
    assert.deepEqual(chats().at(-1), CHAT);
  }
});

test("a new window that says nothing keeps the chat for two seconds and no longer", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const { full, pet, names } = rig({ petStart: refuses("no microphone"), petRecall: never });
  const moving = new ChatMover().move(full, pet);
  await settle();
  context.mock.timers.tick(RECALL_WAIT_MS - 1);
  await settle();
  assert.deepEqual([RECALL_WAIT_MS, names().at(-1)], [2000, "pet is asked"]);
  context.mock.timers.tick(1);
  await settle();
  assert.deepEqual(names().slice(-2), ["pet stops", "full starts"]);
  assert.equal((await moving).place, "restored");
});

test("a window that never answers counts as a failed move", async () => {
  const { full, pet } = rig({ petStart: never });
  assert.deepEqual(await new ChatMover({ waitMs: WAIT_MS }).move(full, pet), { place: "restored", problems: ["The chat did not start in time."] });
});

test("no window starts while the first may still be listening", async () => {
  for (const fullStop of [refuses("still busy"), never]) {
    const { full, pet, names } = rig({ fullStop });
    assert.equal((await new ChatMover({ waitMs: WAIT_MS }).move(full, pet)).place, "unknown");
    assert.deepEqual(names(), ["full stops"]);
  }
});

test("the chat is not put back while the failed window may still be listening", async () => {
  const { full, pet, names } = rig({ petStart: refuses("no microphone"), petStop: refuses("stuck") });
  assert.deepEqual(await new ChatMover().move(full, pet), { place: "nowhere", problems: ["no microphone", "stuck"] });
  assert.deepEqual(names(), ["full stops", "pet starts", "pet is asked", "pet stops"]);
});

test("a chat that cannot be put back is reported as gone with both reasons", async () => {
  const { full, pet } = rig({ petStart: refuses("no microphone"), fullStart: refuses("no speaker") });
  assert.deepEqual(await new ChatMover().move(full, pet), { place: "nowhere", problems: ["no microphone", "no speaker"] });
});

test("a second move waits its turn by being refused, then works", async () => {
  const { full, pet, names, listening } = rig();
  const mover = new ChatMover();
  const first = mover.move(full, pet);
  assert.equal((await mover.move(full, pet)).place, "unchanged");
  assert.equal((await first).place, "moved");
  assert.equal((await mover.move(pet, full)).place, "moved");
  assert.deepEqual(names(), ["full stops", "pet starts", "pet stops", "full starts"]);
  assert.deepEqual([...listening], ["full"]);
});

test("a move leaves no clock running behind it", async (context) => {
  const running = new Set();
  const { setTimeout: start, clearTimeout: stop } = globalThis;
  context.mock.method(globalThis, "setTimeout", (...given) => {
    const timer = start(...given);
    running.add(timer);
    return timer;
  });
  context.mock.method(globalThis, "clearTimeout", (timer) => {
    running.delete(timer);
    stop(timer);
  });
  const { full, pet } = rig({ petStart: refuses("no microphone") });
  await new ChatMover({ waitMs: WAIT_MS }).move(full, pet);
  assert.equal(running.size, 0);
});
