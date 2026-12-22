import { describe, expect, it } from "vitest";
import { waveArm } from "../src/wave";

const SAMPLES = 2000;
const MAX_TURNS_IN_A_WAVE = 4;

describe("a wave stays slow enough not to flash", () => {
  it("turns the forearm back no more than four times", () => {
    const angles = Array.from({ length: SAMPLES + 1 }, (_, sample) => waveArm(sample / SAMPLES).lower.z);
    const slopes = angles.slice(1).map((angle, index) => Math.sign(angle - angles[index]!)).filter((slope) => slope !== 0);
    const turns = slopes.filter((slope, index) => index > 0 && slope !== slopes[index - 1]).length;
    expect(turns).toBeLessThanOrEqual(MAX_TURNS_IN_A_WAVE);
  });
});
