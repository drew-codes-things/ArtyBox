import { describe, expect, it } from "vitest";
import { MAX_HEADING, STEP_LENGTH, WALK_AREA, WALK_SPEED, Walker, parseMoveCommand } from "../src/walk";

const FRAME = 1 / 30;

function walk(walker: Walker, seconds: number, visit: () => void = () => {}): void {
  for (let elapsed = 0; elapsed < seconds; elapsed += FRAME) {
    walker.tick(FRAME);
    visit();
  }
}

function expectInside(walker: Walker): void {
  expect(walker.position.x).toBeGreaterThanOrEqual(WALK_AREA.minX);
  expect(walker.position.x).toBeLessThanOrEqual(WALK_AREA.maxX);
  expect(walker.position.z).toBeGreaterThanOrEqual(WALK_AREA.minZ);
  expect(walker.position.z).toBeLessThanOrEqual(WALK_AREA.maxZ);
}

describe("movement commands", () => {
  it.each([
    ["step closer", "closer"],
    ["Step closer.", "closer"],
    ["  STEP   BACK! ", "back"],
    ["please walk around", "wander"],
    ["Come back, please.", "return"],
  ])("reads %j", (text, command) => {
    expect(parseMoveCommand(text)).toBe(command);
  });

  it.each(["", "can you step closer", "step back from the plan", "walk around the block with me", "come back tomorrow", "step closer?", "constructor", "toString"])(
    "leaves %j to the chat",
    (text) => {
      expect(parseMoveCommand(text)).toBeNull();
    },
  );
});

describe("walker", () => {
  it("steps towards the viewer at walking pace and stops", () => {
    const walker = new Walker();
    walker.command("closer", 0);
    walk(walker, STEP_LENGTH / WALK_SPEED / 2);
    expect(walker.position.z).toBeGreaterThan(0);
    expect(walker.position.z).toBeLessThan(STEP_LENGTH);
    walk(walker, 2);
    expect(walker.position.z).toBeCloseTo(STEP_LENGTH, 6);
    expect(walker.busy).toBe(false);
  });

  it("steps towards a viewer who has turned the camera", () => {
    const walker = new Walker();
    walker.command("closer", Math.PI / 2);
    walk(walker, 2);
    expect(walker.position.x).toBeCloseTo(STEP_LENGTH, 6);
  });

  it.each([-1, -0.001, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])("ignores a frame lasting %s seconds", (bad) => {
    const walker = new Walker();
    walker.command("closer", 0);
    walk(walker, 0.4);
    const before = { ...walker.position };
    walker.tick(bad);
    expect(walker.position).toEqual(before);
    walk(walker, 2);
    expect(walker.position.z).toBeCloseTo(STEP_LENGTH, 6);
    expect(walker.heading).toBe(0);
  });

  it.each(["closer", "back"] as const)("never leaves the area however often it is told to step %s", (command) => {
    const walker = new Walker();
    for (let count = 0; count < 20; count += 1) {
      walker.command(command, count);
      walk(walker, 2, () => expectInside(walker));
    }
  });

  it("wanders inside the area without turning its back, then comes home facing front", () => {
    let seed = 0;
    const walker = new Walker(() => [0, 1, 1, 0, 0.5, 1, 0, 0][seed++ % 8]);
    walker.command("wander", 0);
    walk(walker, 30, () => {
      expectInside(walker);
      expect(Math.abs(walker.heading)).toBeLessThanOrEqual(MAX_HEADING);
    });
    expect(walker.walking).toBe(false);
    walker.command("return", 2);
    walk(walker, 30);
    expect(walker.position).toEqual({ x: 0, z: 0 });
    expect(walker.heading).toBe(0);
    expect(walker.busy).toBe(false);
  });
});
