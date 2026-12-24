import assert from "node:assert/strict";
import { test } from "node:test";
import { LONGEST_STEP_MS, PET_WALK_PIXELS_PER_SECOND, startWalk, walkingBounds, walkOn, wasMoved } from "../src/petwalk.mjs";

const AREA = { x: 100, y: 0, width: 1000, height: 1040 };
const BOUNDS = { x: 300, y: 200, width: 280, height: 420 };
const RIGHT_END = 820;
const FRAME_MS = 10;

test("the pet's feet stand on the taskbar edge", () => {
  assert.deepEqual(walkingBounds(startWalk(BOUNDS), BOUNDS, AREA), { x: 300, y: 620, width: 280, height: 420 });
});

test("short frames add up to the full walking pace in whole pixels", () => {
  let walk = startWalk(BOUNDS);
  for (let frame = 0; frame < 100; frame += 1) {
    walk = walkOn(walk, BOUNDS, AREA, FRAME_MS);
    assert.ok(Number.isInteger(walkingBounds(walk, BOUNDS, AREA).x));
  }
  assert.equal(walkingBounds(walk, BOUNDS, AREA).x, 300 + PET_WALK_PIXELS_PER_SECOND);
});

test("the pet turns round at both ends of the screen", () => {
  assert.deepEqual(walkOn({ x: RIGHT_END - 1, direction: 1 }, BOUNDS, AREA, LONGEST_STEP_MS), { x: RIGHT_END, direction: -1 });
  assert.deepEqual(walkOn({ x: 101, direction: -1 }, BOUNDS, AREA, LONGEST_STEP_MS), { x: 100, direction: 1 });
});

test("a long pause or a clock set back does not make the pet jump", () => {
  const longest = walkOn(startWalk(BOUNDS), BOUNDS, AREA, LONGEST_STEP_MS);
  assert.equal(longest.x, 310);
  assert.deepEqual(walkOn(startWalk(BOUNDS), BOUNDS, AREA, 3_600_000), longest);
  assert.equal(walkOn(startWalk(BOUNDS), BOUNDS, AREA, -5000).x, 300);
});

test("a pet wider than the screen stays at its left edge", () => {
  const narrow = { ...AREA, width: 200 };
  assert.equal(walkOn(startWalk(BOUNDS), BOUNDS, narrow, FRAME_MS).x, narrow.x);
});

test("a pixel of rounding is not a move by hand", () => {
  assert.equal(wasMoved({ x: 10, y: 10 }, { x: 11, y: 9 }), false);
  assert.equal(wasMoved({ x: 10, y: 10 }, { x: 13, y: 10 }), true);
  assert.equal(wasMoved({ x: 10, y: 10 }, { x: 10, y: 4 }), true);
});
