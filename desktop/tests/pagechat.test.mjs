import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { MAX_PROBLEM } from "../src/checks.mjs";
import { Microphone } from "../src/microphone.mjs";
import { PageChat } from "../src/pagechat.mjs";
import { madeUpChat } from "./helpers/petpage.mjs";

function rig({ isMicrophoneOn = false } = {}) {
  const contents = Object.assign(new EventEmitter(), { sent: [], crashes: 0, isDestroyed: () => false, reload: () => undefined });
  contents.send = (_channel, command) => contents.sent.push(command);
  contents.forcefullyCrashRenderer = () => (contents.crashes += 1);
  const microphone = new Microphone({ isShown: () => true, onChange: () => undefined, onPageEnded: () => undefined });
  microphone.watch(contents);
  if (isMicrophoneOn) microphone.started();
  const page = new PageChat({ contents, microphone });
  return { contents, microphone, page };
}

const outcome = (work) => work.then((value) => ({ value }), (error) => ({ problem: error.message }));

test("a chat is taken only from a page that is ready", async () => {
  const { contents, page } = rig();
  const taking = page.handOver();
  await settle();
  assert.deepEqual(contents.sent, []);
  page.pageIsReady();
  await settle();
  assert.deepEqual(contents.sent, [{ id: 1, kind: "take" }]);
  page.answer(1, { chat: madeUpChat() });
  assert.deepEqual(await taking, madeUpChat());
  assert.equal(contents.crashes, 0);
});

test("a page that had the microphone is ended before its chat goes anywhere", async () => {
  const { contents, page } = rig({ isMicrophoneOn: true });
  page.pageIsReady();
  let isDone = false;
  const taking = page.handOver().then(() => (isDone = true));
  await settle();
  page.answer(1, { chat: madeUpChat() });
  await settle();
  assert.deepEqual([contents.crashes, isDone], [1, false]);
  contents.emit("render-process-gone");
  await taking;
});

test("a page that refuses or answers nonsense counts as failed", async () => {
  const { page } = rig();
  page.pageIsReady();
  const refused = outcome(page.receive(madeUpChat(), true));
  await settle();
  page.answer(1, { problem: "no microphone" });
  assert.deepEqual(await refused, { problem: "no microphone" });
  const odd = outcome(page.take());
  await settle();
  page.answer(2, { chat: { messages: "x" } });
  assert.match((await odd).problem, /must be a list/);
});

test("a late or foreign answer is not taken for the present one", async () => {
  const { page } = rig();
  page.pageIsReady();
  const first = outcome(page.take());
  await settle();
  const second = outcome(page.receive(madeUpChat(), true));
  await settle();
  assert.match((await first).problem, /something else/);
  page.answer(1, { problem: "late" });
  page.answer(99, { problem: "foreign" });
  page.answer(2, {});
  assert.deepEqual(await second, { value: undefined });
});

test("a chat given up while its page was loading never starts there", async () => {
  const { contents, page } = rig();
  const giving = outcome(page.receive(madeUpChat(), true));
  void page.discard();
  page.pageIsReady();
  assert.match((await giving).problem, /something else/);
  assert.deepEqual(contents.sent, []);
});

test("a page whose chat was asked for in vain is told to carry on, once", async () => {
  const { contents, page } = rig();
  page.carryOn();
  assert.deepEqual(contents.sent, []);
  page.pageIsReady();
  void outcome(page.take());
  await settle();
  page.carryOn();
  page.carryOn();
  assert.deepEqual(contents.sent.map(({ kind }) => kind), ["take", "carry-on"]);
});

test("a page that loads again fails what it was asked and must be ready anew", async () => {
  const { contents, page } = rig();
  page.pageIsReady();
  const taking = outcome(page.take());
  await settle();
  contents.emit("did-navigate");
  assert.match((await taking).problem, /loaded again/);
  void outcome(page.take());
  await settle();
  assert.equal(contents.sent.length, 1);
});

test("a page that answers after it was told to carry on keeps its chat and its life", async () => {
  const { contents, microphone, page } = rig({ isMicrophoneOn: true });
  page.pageIsReady();
  const taking = outcome(page.handOver());
  await settle();
  page.carryOn();
  page.answer(1, { chat: madeUpChat() });
  assert.match((await taking).problem, /something else/);
  assert.deepEqual([contents.crashes, microphone.isOn(), page.given()], [0, true, null]);
  assert.deepEqual(contents.sent.map(({ kind }) => kind), ["take", "carry-on"]);
});

test("a chat already given is given again without asking the page that is ending", async () => {
  const { contents, page } = rig({ isMicrophoneOn: true });
  page.pageIsReady();
  void outcome(page.handOver());
  await settle();
  page.answer(1, { chat: madeUpChat() });
  await settle();
  assert.deepEqual(page.given(), madeUpChat());
  const again = page.handOver();
  contents.emit("render-process-gone");
  assert.deepEqual(await again, madeUpChat());
  assert.deepEqual([contents.sent.length, contents.crashes], [1, 1]);
});

test("a chat given earlier is forgotten once the page holds a chat again", async () => {
  const { page } = rig();
  page.pageIsReady();
  const taking = page.handOver();
  await settle();
  page.answer(1, { chat: madeUpChat() });
  await taking;
  const giving = page.receive(madeUpChat(), true);
  await settle();
  page.answer(2, {});
  await giving;
  assert.equal(page.given(), null);
  const next = page.handOver();
  await settle();
  page.answer(3, { chat: madeUpChat({ model: "newer" }) });
  assert.equal((await next).model, "newer");
});

test("a page cannot fill the settings with an endless reason", async () => {
  const { page } = rig();
  page.pageIsReady();
  const reasonAfter = async (id, problem) => {
    const asked = outcome(page.receive(madeUpChat(), true));
    await settle();
    page.answer(id, { problem });
    return (await asked).problem;
  };
  assert.equal(await reasonAfter(1, "x".repeat(MAX_PROBLEM)), "x".repeat(MAX_PROBLEM));
  assert.match(await reasonAfter(2, "x".repeat(MAX_PROBLEM + 1)), /longer than/);
});

test("a window that is already gone needs no ending", async () => {
  const { contents, microphone } = rig({ isMicrophoneOn: true });
  contents.isDestroyed = () => true;
  await microphone.endPage();
  assert.equal(contents.crashes, 0);
});
