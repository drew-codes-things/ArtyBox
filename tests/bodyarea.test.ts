import { describe, expect, it } from "vitest";
import { areaAt, type BodyShape } from "../src/bodyarea";

const SHAPES: BodyShape[] = [
  { area: "head", side: null, from: { x: 100, y: 50 }, to: { x: 100, y: 50 }, radius: 30 },
  { area: "arm", side: "right", from: { x: 65, y: 100 }, to: { x: 55, y: 200 }, radius: 14 },
  { area: "arm", side: "left", from: { x: 135, y: 100 }, to: { x: 145, y: 200 }, radius: 14 },
  { area: "body", side: null, from: { x: 100, y: 95 }, to: { x: 100, y: 200 }, radius: 40 },
];

describe("which part was tapped", () => {
  it("finds the head, each arm and the body", () => {
    expect(areaAt({ x: 110, y: 40 }, SHAPES)).toEqual({ area: "head", side: null });
    expect(areaAt({ x: 57, y: 180 }, SHAPES)).toEqual({ area: "arm", side: "right" });
    expect(areaAt({ x: 143, y: 180 }, SHAPES)).toEqual({ area: "arm", side: "left" });
    expect(areaAt({ x: 100, y: 150 }, SHAPES)).toEqual({ area: "body", side: null });
  });

  it("prefers an arm where it overlaps the body", () => {
    expect(areaAt({ x: 68, y: 120 }, SHAPES)).toEqual({ area: "arm", side: "right" });
  });

  it("finds nothing on the background or with no character", () => {
    expect(areaAt({ x: 300, y: 300 }, SHAPES)).toBeNull();
    expect(areaAt({ x: 100, y: 50 }, [])).toBeNull();
  });
});

describe("the ends and overlaps of a limb", () => {
  const limb = (side: "left" | "right", y: number, radius = 3): BodyShape => ({ area: "arm", side, from: { x: 0, y }, to: { x: 10, y }, radius });

  it("does not stretch a limb past either end", () => {
    expect(areaAt({ x: 20, y: 0 }, [limb("left", 0)])).toBeNull();
    expect(areaAt({ x: -10, y: 0 }, [limb("left", 0)])).toBeNull();
    expect(areaAt({ x: 12, y: 0 }, [limb("left", 0)])).not.toBeNull();
  });

  it("never hits a shape without a positive size", () => {
    expect(areaAt({ x: 5, y: 1 }, [limb("left", 0, -3)])).toBeNull();
    expect(areaAt({ x: 5, y: 0 }, [limb("left", 0, 0)])).toBeNull();
  });

  it("picks the limb whose middle is closer, whichever is listed first", () => {
    const near = limb("right", 1);
    const far = limb("left", -2);
    expect(areaAt({ x: 5, y: 0 }, [near, far])?.side).toBe("right");
    expect(areaAt({ x: 5, y: 0 }, [far, near])?.side).toBe("right");
  });
});
