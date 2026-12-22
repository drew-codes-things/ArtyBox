import assert from "node:assert/strict";
import { test } from "node:test";
import { ClickPass, confirmOneAtATime, isClick, isPress } from "../src/consent.mjs";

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

test("while one question is open a second is refused, and a broken one does not block the next", async () => {
  const asked = [];
  const answers = [];
  const confirm = confirmOneAtATime((question) => {
    asked.push(question);
    return new Promise((resolve, reject) => answers.push({ resolve, reject }));
  });
  const first = confirm("First?", "Yes");
  assert.equal(await confirm("Second?", "Yes"), false);
  answers[0].resolve("");
  assert.equal(await first, true);
  const broken = confirm("Third?", "Yes");
  answers[1].reject(new Error("no window"));
  await assert.rejects(broken);
  const last = confirm("Fourth?", "Yes");
  answers[2].resolve(null);
  assert.equal(await last, false);
  assert.deepEqual(asked.map(({ message }) => message), ["First?", "Third?", "Fourth?"]);
});
