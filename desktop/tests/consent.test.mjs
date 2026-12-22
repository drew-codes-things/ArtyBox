import assert from "node:assert/strict";
import { test } from "node:test";
import { ClickPass, isClick, isPress, QuestionDesk } from "../src/consent.mjs";

const CLICK = { type: "mouseUp", button: "left" };

test("a click lets one link through, and only soon after it", () => {
  let now = 10000;
  const pass = new ClickPass(() => now);
  assert.equal(pass.take(), false);
  pass.hear(CLICK);
  assert.deepEqual([pass.take(), pass.take()], [true, false]);
  pass.hear(CLICK);
  now += 2001;
  assert.equal(pass.take(), false);
});

test("a click is a finished left click, a tap or Enter", () => {
  for (const input of [CLICK, { type: "gestureTap" }, { type: "rawKeyDown", key: "Enter" }]) assert.equal(isClick(input), true);
  for (const input of [{ type: "mouseDown", button: "left" }, { type: "mouseUp", button: "right" }, { type: "mouseMove" }, { type: "rawKeyDown", key: " " }, { type: "keyUp", key: "Enter" }]) assert.equal(isClick(input), false);
  assert.equal(isPress({ type: "rawKeyDown", key: " " }), true);
  assert.equal(isPress({ type: "rawKeyDown", key: "a" }), false);
});

function deskWithDialogs() {
  const dialogs = [];
  const desk = new QuestionDesk((question, signal) => new Promise((resolve, reject) => {
    dialogs.push({ question, signal, resolve, reject });
    signal.addEventListener("abort", () => resolve(null));
  }));
  return { desk, dialogs };
}

const ORIGIN = "https://brain.example";
const PAGE_QUESTION = { message: "Address?", initial: "" };

test("while one question is open a second is refused, and a broken one does not block the next", async () => {
  const { desk, dialogs } = deskWithDialogs();
  const first = desk.confirmServer("First?", ORIGIN);
  assert.equal(await desk.confirmServer("Second?", ORIGIN), false);
  dialogs[0].resolve("");
  assert.equal(await first, true);
  const broken = desk.confirmLink("Third?", ORIGIN);
  assert.equal(await desk.askForPage(PAGE_QUESTION), null);
  dialogs[1].reject(new Error("no window"));
  await assert.rejects(broken);
  const last = desk.confirmServer("Fourth?", ORIGIN);
  dialogs[2].resolve(null);
  assert.equal(await last, false);
  assert.deepEqual(dialogs.map(({ question }) => question.message), ["First?", "Third?", "Fourth?"]);
});

test("the server question takes the place of any other, and none takes its place", async () => {
  const { desk, dialogs } = deskWithDialogs();
  for (const [open, refused] of [[() => desk.askForPage(PAGE_QUESTION), null], [() => desk.confirmLink("Open?", ORIGIN), false]]) {
    dialogs.length = 0;
    const covered = open();
    const server = desk.confirmServer("Allow?", ORIGIN);
    assert.equal(await covered, refused);
    assert.deepEqual(dialogs.map(({ signal }) => signal.aborted), [true, false]);
    assert.equal(await open(), refused);
    assert.equal(dialogs.length, 2);
    dialogs[1].resolve("");
    assert.equal(await server, true);
  }
});

test("a question of a page that is gone closes without an answer, and the next page can ask", async () => {
  const { desk, dialogs } = deskWithDialogs();
  let isSettled = false;
  void desk.confirmServer("Allow?", ORIGIN).finally(() => (isSettled = true));
  desk.abandon();
  await new Promise(setImmediate);
  assert.deepEqual([dialogs[0].signal.aborted, isSettled], [true, false]);
  const next = desk.confirmServer("Allow?", ORIGIN);
  dialogs[1].resolve("");
  assert.equal(await next, true);
});
