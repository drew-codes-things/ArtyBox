import assert from "node:assert/strict";
import { test } from "node:test";
import { connectBridge } from "../src/bridge.mjs";
import { checkedAnswer, checkedChat, checkedKey, checkedOrigin, checkedPetChange, checkedPetReport, checkedQuestion, checkedStored, MAX_ADDRESS, MAX_CHAT_MESSAGES, MAX_CHAT_TEXT, MAX_DRAFT, MAX_KEY, MAX_MODEL, MAX_QUESTION, MAX_SOLID_BOXES, MAX_STORED_ENTRIES, MAX_STORED_TEXT } from "../src/checks.mjs";

const NOT_TEXT = [undefined, null, 7, {}, ["https://a.example"], true];

test("addresses are checked and cut to their origin", () => {
  assert.equal(checkedOrigin("https://brain.example/v1/"), "https://brain.example");
  for (const bad of [...NOT_TEXT, "", "brain.example", "file:///x", `https://a.example/${"x".repeat(MAX_ADDRESS)}`]) assert.throws(() => checkedOrigin(bad));
});

test("keys, questions and answers must be text of a sane length", () => {
  assert.equal(checkedKey(""), "");
  assert.equal(checkedAnswer(null), null);
  for (const bad of [...NOT_TEXT, "x".repeat(MAX_KEY + 1)]) assert.throws(() => checkedKey(bad));
  for (const bad of [undefined, 7, {}, "x".repeat(MAX_KEY + 1)]) assert.throws(() => checkedAnswer(bad));
  assert.deepEqual(checkedQuestion("Address?", "x"), { message: "Address?", initial: "x" });
  for (const bad of [...NOT_TEXT, "", "x".repeat(MAX_QUESTION + 1)]) assert.throws(() => checkedQuestion(bad, ""));
  assert.throws(() => checkedQuestion("Address?", undefined));
});

test("an error never repeats the value it refused", () => {
  const secret = "made-up-secret-".repeat(1000);
  assert.throws(() => checkedKey(secret), (error) => !error.message.includes("made-up-secret"));
});

function bridgeWith({ answer = "typed", ask = async () => answer, admits = async () => true, isOpenTo = () => true, saveHeld } = {}) {
  const handlers = {};
  const calls = [];
  const mainFrame = { url: "artybox://app/" };
  const contents = { mainFrame, ipc: { handle: (name, run) => (handlers[name] = run), on: (name, run) => (handlers[name] = run) } };
  connectBridge(contents, {
    gate: { open: (origin) => calls.push(["open", origin]) },
    door: { admits, isOpenTo },
    keys: { read: (origin) => `key of ${origin}`, save: (...args) => calls.push(["save", ...args]) > 0, hold: (...args) => calls.push(["hold", ...args]) > 0, saveHeld: saveHeld ?? ((origin) => calls.push(["saveHeld", origin])), forget: () => calls.push(["forget"]) },
    ask,
  });
  return { handlers, calls, mainFrame };
}

test("the bridge offers exactly three functions", () => {
  assert.deepEqual(Object.keys(bridgeWith().handlers).sort(), ["shell:ask", "shell:open-server", "shell:save-key"]);
});

test("the bridge opens a server, returns its key and saves or forgets one", async () => {
  const { handlers, calls, mainFrame } = bridgeWith();
  const event = { senderFrame: mainFrame };
  assert.equal(await handlers["shell:open-server"](event, "https://brain.example/x"), "key of https://brain.example");
  assert.equal(handlers["shell:save-key"](event, "https://brain.example/x", "k"), true);
  assert.equal(handlers["shell:save-key"](event, "", null), true);
  assert.deepEqual(calls, [["open", "https://brain.example"], ["saveHeld", "https://brain.example"], ["save", "https://brain.example", "k"], ["forget"]]);
});

test("the bridge keeps the door shut when the server is not allowed", async () => {
  const { handlers, calls, mainFrame } = bridgeWith({ admits: async (origin) => origin !== "https://brain.example" });
  await assert.rejects(handlers["shell:open-server"]({ senderFrame: mainFrame }, "https://brain.example/x"));
  assert.deepEqual(calls, []);
});

test("a key for a server that is not allowed yet is only held", () => {
  const { handlers, calls, mainFrame } = bridgeWith({ isOpenTo: () => false });
  assert.equal(handlers["shell:save-key"]({ senderFrame: mainFrame }, "https://brain.example/x", "k"), true);
  assert.deepEqual(calls, [["hold", "https://brain.example", "k"]]);
});

test("a server still opens when its held key cannot be written", async () => {
  const { handlers, mainFrame } = bridgeWith({ saveHeld: () => assert.fail("disk full") });
  assert.equal(await handlers["shell:open-server"]({ senderFrame: mainFrame }, "https://brain.example"), "key of https://brain.example");
});

test("a question from another frame is not asked", async () => {
  let asked = 0;
  const { handlers, mainFrame } = bridgeWith({ ask: async () => (asked += 1) });
  for (const senderFrame of [null, { url: "artybox://app/" }, { url: "artybox://app/", parent: mainFrame }]) {
    const event = { senderFrame };
    await assert.rejects(handlers["shell:ask"](event, "Address?", ""));
    assert.equal(event.returnValue, null);
  }
  assert.equal(asked, 0);
});

test("a question from the page cannot look like one the app asks", () => {
  assert.deepEqual(Object.keys(checkedQuestion("Allow?", "")), ["message", "initial"]);
});

test("bad arguments and other frames change nothing", async () => {
  const { handlers, calls, mainFrame } = bridgeWith();
  const event = { senderFrame: mainFrame };
  await assert.rejects(handlers["shell:open-server"](event, "file:///x"));
  assert.throws(() => handlers["shell:save-key"](event, "https://brain.example", { key: "k" }));
  assert.throws(() => handlers["shell:save-key"](event, "nowhere", "k"));
  for (const senderFrame of [null, { url: "artybox://app/" }]) await assert.rejects(handlers["shell:open-server"]({ senderFrame }, "https://brain.example"));
  mainFrame.url = "https://example.com/";
  assert.throws(() => handlers["shell:save-key"](event, "https://brain.example", "k"));
  assert.throws(() => handlers["shell:save-key"](event, "", null));
  assert.deepEqual(calls, []);
});

test("a question always gets a reply, so the page never hangs", async () => {
  const good = bridgeWith();
  const event = { senderFrame: good.mainFrame };
  await good.handlers["shell:ask"](event, "Address?", "");
  assert.equal(event.returnValue, "typed");
  const refused = { senderFrame: good.mainFrame };
  await assert.rejects(good.handlers["shell:ask"](refused, 7, ""));
  assert.equal(refused.returnValue, null);
  const broken = bridgeWith({ ask: async () => Promise.reject(new Error("no window")) });
  const failed = { senderFrame: broken.mainFrame };
  await assert.rejects(broken.handlers["shell:ask"](failed, "Address?", ""));
  assert.equal(failed.returnValue, null);
});

test("a moved chat keeps only what it needs and refuses anything odd", () => {
  const message = { role: "user", content: "hi" };
  const chat = { messages: [message, { role: "assistant", content: "yes", passedOn: true }], listens: true, isMuted: false, model: "arty", key: null, draft: "and then", isDraftCut: true };
  assert.deepEqual(checkedChat({ ...chat, messages: [{ ...message, extra: 1 }, chat.messages[1]], more: 1 }), chat);
  const odd = [null, {}, { messages: "x" }, { listens: 1 }, { isMuted: "no" }, { model: 5 }, { key: 7 }, { draft: undefined }, { draft: null }, { draft: 7 }, { isDraftCut: undefined }, { isDraftCut: "no" }, { messages: [{ role: "system", content: "x" }] }, { messages: [{ role: "user" }] }, { messages: Array(MAX_CHAT_MESSAGES + 1).fill(message) }];
  for (const change of odd) assert.throws(() => checkedChat(change && Object.keys(change).length > 0 ? { ...chat, ...change } : change));
});

test("a pet report holds three answers and a few boxes", () => {
  const box = { x: 1, y: 2, width: 3, height: 4 };
  const report = { isTalking: true, isMotionReduced: false, isDraftSent: false, solid: [box] };
  assert.deepEqual(checkedPetReport({ ...report, solid: [{ ...box, more: 1 }] }), report);
  for (const change of [{ isTalking: 1 }, { isMotionReduced: null }, { isDraftSent: undefined }, { solid: {} }, { solid: [null] }, { solid: [{ ...box, x: NaN }] }, { solid: Array(MAX_SOLID_BOXES + 1).fill(box) }]) assert.throws(() => checkedPetReport({ ...report, ...change }));
  assert.throws(() => checkedPetReport(null));
});

test("only known pet settings can be changed", () => {
  assert.deepEqual(checkedPetChange("walks", true), { walks: true });
  assert.deepEqual(checkedPetChange("size", "large"), { size: "large" });
  for (const [name, value] of [["walks", 1], ["bounds", true], ["size", "huge"], ["size", "toString"], ["size", true], ["__proto__", true]]) assert.throws(() => checkedPetChange(name, value));
});

test("what a page stored is a few short names with text", () => {
  assert.deepEqual(checkedStored({ "artybox.portrait": "1", "artybox.model": "" }), { "artybox.portrait": "1", "artybox.model": "" });
  const crowd = Object.fromEntries(Array.from({ length: MAX_STORED_ENTRIES + 1 }, (_none, index) => [`name ${index}`, ""]));
  for (const odd of [null, undefined, "x", ["x"], { a: 1 }, { a: "x".repeat(MAX_STORED_TEXT + 1) }, crowd]) assert.throws(() => checkedStored(odd));
});

test("the name of a stored setting has a limit", () => {
  const longest = { ["n".repeat(MAX_ADDRESS)]: "1" };
  assert.deepEqual(checkedStored(longest), longest);
  assert.throws(() => checkedStored({ ["n".repeat(MAX_ADDRESS + 1)]: "1" }), /name is longer than/);
});

test("a moved chat has a limit for each message, for the model's name and for the unsent text", () => {
  const chat = (content, model, draft = "") => ({ messages: [{ role: "user", content }], listens: false, isMuted: false, model, key: null, draft, isDraftCut: false });
  const longest = chat("x".repeat(MAX_CHAT_TEXT), "m".repeat(MAX_MODEL), "d".repeat(MAX_DRAFT));
  assert.deepEqual(checkedChat(longest), longest);
  assert.throws(() => checkedChat(chat("x".repeat(MAX_CHAT_TEXT + 1), "arty")), /longer than/);
  assert.throws(() => checkedChat(chat("hi", "m".repeat(MAX_MODEL + 1))), /longer than/);
  assert.throws(() => checkedChat(chat("hi", "arty", "d".repeat(MAX_DRAFT + 1))), /unsent text is longer than/);
});
