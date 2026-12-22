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
