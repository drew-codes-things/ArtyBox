import { describe, expect, it } from "vitest";
import { EMOTION_STRENGTH, NEUTRAL_FACE, easeFace, faceFor } from "../src/expression";

describe("face expressions", () => {
  it("maps each emotion to one gentle expression", () => {
    expect(faceFor("neutral")).toEqual(NEUTRAL_FACE);
    expect(faceFor("happy")).toEqual({ ...NEUTRAL_FACE, happy: EMOTION_STRENGTH.happy });
    expect(faceFor("sad").sad).toBeLessThan(1);
  });

  it("eases towards the new expression instead of jumping", () => {
    const halfway = easeFace(NEUTRAL_FACE, faceFor("happy"), 0.1);
    expect(halfway.happy).toBeGreaterThan(0);
    expect(halfway.happy).toBeLessThan(EMOTION_STRENGTH.happy);
    expect(easeFace(NEUTRAL_FACE, faceFor("happy"), 10).happy).toBe(EMOTION_STRENGTH.happy);
    expect(easeFace(faceFor("sad"), NEUTRAL_FACE, -1)).toEqual(faceFor("sad"));
  });
});
