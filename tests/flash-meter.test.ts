import { describe, expect, it } from "vitest";
import { FlashMeter } from "./flash/meter";

const SIDE = 4;
const RATE = 30;

function solid(red: number, green: number, blue: number): number[] {
  return Array.from({ length: SIDE * SIDE }, () => [red, green, blue, 255]).flat();
}

function measure(framesPerColour: number, first: number[], second: number[]) {
  const meter = new FlashMeter(SIDE, SIDE, SIDE, RATE);
  for (let frame = 0; frame < RATE * 3; frame += 1) meter.add(Math.floor(frame / framesPerColour) % 2 === 0 ? first : second);
  return meter.report();
}

describe("FlashMeter", () => {
  it("counts a pair of opposing changes as one flash", () => {
    expect(measure(3, solid(0, 0, 0), solid(255, 255, 255))).toMatchObject({ luminance: 5, cellsOver: 1 });
    expect(measure(15, solid(0, 0, 0), solid(255, 255, 255))).toMatchObject({ luminance: 1, cellsOver: 0 });
  });

  it("ignores changes under a tenth of relative luminance", () => {
    expect(measure(3, solid(0, 0, 0), solid(80, 80, 80)).luminance).toBe(0);
  });

  it("ignores changes where even the darker side is nearly white", () => {
    expect(measure(3, solid(235, 235, 235), solid(255, 255, 255)).luminance).toBe(0);
  });

  it("counts saturated red on its own, even at an even brightness", () => {
    const report = measure(3, solid(200, 0, 0), solid(110, 110, 110));
    expect(report.red).toBeGreaterThan(3);
    expect(report.luminance).toBeLessThanOrEqual(3);
    expect(report.cellsOver).toBe(1);
  });
});
