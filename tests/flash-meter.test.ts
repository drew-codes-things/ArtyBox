import { describe, expect, it } from "vitest";
import { FlashMeter } from "./flash/meter";

const SIDE = 4;
const RATE = 30;
const LARGEST_SAFE_SHARE = 0.25;
const WINDOW = { width: 1024, height: 768 };
const PICTURE = { width: 256, height: 192 };
const CSS_PIXELS = WINDOW.width / PICTURE.width;

function measureScreen(isLit: (x: number, y: number, frame: number) => boolean, light: readonly number[] = [255, 255, 255], dark: readonly number[] = [0, 0, 0], cellSize = 16) {
  const { width, height } = PICTURE;
  const meter = new FlashMeter(width, height, cellSize, RATE, WINDOW.width);
  const pixels = new Uint8Array(width * height * 4);
  for (let frame = 0; frame < RATE * 2; frame += 1) {
    for (let at = 0; at < width * height; at += 1) pixels.set(isLit((at % width) * CSS_PIXELS, Math.floor(at / width) * CSS_PIXELS, frame) ? light : dark, at * 4);
    meter.add(pixels);
  }
  return meter.report();
}

const isOnAt = (perSecond: number) => (frame: number): boolean => Math.floor((frame * perSecond * 2) / RATE) % 2 === 0;
const isOnFiveTimes = isOnAt(5);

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

  it("counts changes just over a tenth of relative luminance", () => {
    expect(measure(3, solid(0, 0, 0), solid(97, 97, 97)).luminance).toBe(5);
  });

  it.each([
    [[255, 240, 0]],
    [[255, 238, 225]],
    [[188, 197, 175]],
  ])("counts greys that fall in steps, %j", (greys) => {
    const meter = new FlashMeter(SIDE, SIDE, SIDE, RATE);
    for (let frame = 0; frame < RATE * 3; frame += 1) meter.add(solid(...(Array(3).fill(greys[Math.floor(frame / 2) % greys.length]!) as [number, number, number])));
    expect(meter.report()).toMatchObject({ luminance: 5, cellsOver: 1 });
  });

  it.each([30, 60])("counts a soft wave from white to black at %i frames a second", (rate) => {
    const meter = new FlashMeter(SIDE, SIDE, SIDE, rate);
    for (let frame = 0; frame < rate * 3; frame += 1) {
      const level = Math.round(127.5 + 127.5 * Math.cos((2 * Math.PI * 5 * frame) / rate));
      meter.add(solid(level, level, level));
    }
    expect(meter.report()).toMatchObject({ luminance: 5, cellsOver: 1 });
  });

  it("does not count falls and rises that both stay bright", () => {
    const meter = new FlashMeter(SIDE, SIDE, SIDE, RATE);
    const greys = [255, 240, 232, 245];
    for (let frame = 0; frame < RATE * 3; frame += 1) meter.add(solid(...(Array(3).fill(greys[frame % greys.length]!) as [number, number, number])));
    expect(meter.report().luminance).toBe(0);
  });

  it("counts a fine checkerboard that keeps the average brightness of every square", () => {
    const isWhiteSquare = (x: number, y: number): boolean => (Math.floor(x / 32) + Math.floor(y / 32)) % 2 === 0;
    const report = measureScreen((x, y, frame) => isWhiteSquare(x, y) === isOnFiveTimes(frame));
    expect(report).toMatchObject({ cellsOver: 0, share: 0 });
    expect(report.area).toBeGreaterThan(3);
    expect(report.luminance).toBe(report.area);
  });

  it.each([
    ["in opposite steps", (left: boolean, frame: number) => left === isOnAt(3)(frame)],
    ["one after the other with dark gaps", (left: boolean, frame: number) => frame % 5 < 2 && (Math.floor(frame / 5) % 2 === 0) === left],
  ])("adds up two halves of the screen that flash three times a second each, %s", (_name, isLit) => {
    const report = measureScreen((x, _y, frame) => isLit(x < WINDOW.width / 2, frame));
    expect(report).toMatchObject({ luminance: 6, area: 6, cellsOver: 0 });
  });

  it("counts saturated red by area as well", () => {
    const report = measureScreen((x, _y, frame) => x < WINDOW.width / 2 === isOnAt(3)(frame), [255, 0, 0]);
    expect(report).toMatchObject({ red: 6, area: 6 });
  });

  it("takes an area as flashing only above a quarter of 341 by 256 pixels, wherever it is", () => {
    const squareOf = (side: number, left: number, top: number) => measureScreen((x, y, frame) => isOnFiveTimes(frame) && x >= left && x < left + side && y >= top && y < top + side).area;
    expect(squareOf(144, 0, 0)).toBe(0);
    expect(squareOf(152, 0, 0)).toBe(5);
    expect(squareOf(152, WINDOW.width - 152, WINDOW.height - 152)).toBe(5);
    expect(squareOf(152, 436, 300)).toBe(5);
  });

  it.each([
    [1, 5],
    [2, 5],
    [3, 5],
  ])("adds up two small parts that change %i frames apart", (apart, flashes) => {
    const isInPart = (x: number, y: number, part: number): boolean => x >= part * 120 && x < (part + 1) * 120 && y < 120;
    const report = measureScreen((x, y, frame) => [0, 1].some((part) => isInPart(x, y, part) && (frame + part * apart) % 6 < 3 && frame + part * apart >= 6));
    expect(report.area).toBe(flashes);
  });

  it("adds up a small part that lights up and one that goes dark at the same time", () => {
    const report = measureScreen((x, y, frame) => y < 120 && x < 240 && x < 120 === isOnFiveTimes(frame));
    expect(report.area).toBe(5);
  });

  it("adds up a red that changes in depth and one that changes in hue", () => {
    const { width, height } = PICTURE;
    const meter = new FlashMeter(width, height, 16, RATE, WINDOW.width);
    const colourAt = (x: number, y: number, isOn: boolean): number[] => {
      if (y >= 120 || x >= 240) return [0, 0, 0, 255];
      if (x < 120) return [isOn ? 255 : 200, 0, 0, 255];
      return isOn ? [60, 0, 0, 255] : [40, 40, 40, 255];
    };
    for (let frame = 0; frame < RATE * 2; frame += 1) {
      meter.add(Array.from({ length: width * height }, (_, at) => colourAt((at % width) * CSS_PIXELS, Math.floor(at / width) * CSS_PIXELS, isOnFiveTimes(frame))).flat());
    }
    expect(meter.report()).toMatchObject({ area: 5, luminance: 0 });
  });

  it("does not take one slow change that crosses the screen for a flash", () => {
    expect(measureScreen((x, _y, frame) => x < frame * 20).luminance).toBeLessThanOrEqual(1);
  });

  it("counts a flicker faster than ten a second", () => {
    expect(measureScreen((_x, _y, frame) => frame % 2 === 0).area).toBe(15);
  });

  it("takes a bright bar that sweeps by for one flash a time, not one for every step", () => {
    expect(measureScreen((x, _y, frame) => Math.abs(x - ((frame % 15) / 15) * WINDOW.width) < 150).area).toBeLessThanOrEqual(3);
  });

  it("gives its reading within seconds when the whole picture flashes", () => {
    const started = performance.now();
    expect(measureScreen((_x, _y, frame) => isOnFiveTimes(frame), undefined, undefined, 4)).toMatchObject({ luminance: 5, share: 1 });
    expect(performance.now() - started).toBeLessThan(10_000);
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

  it.each([
    [[70, 0, 0], [170, 0, 92], 5],
    [[170, 0, 80], [170, 0, 92], 0],
    [[60, 0, 0], [40, 40, 40], 5],
    [[70, 0, 0], [0, 0, 0], 0],
  ] as [number[], number[], number][])("counts red as the guideline does, %j and %j", (first, second, flashes) => {
    expect(measure(3, solid(first[0]!, first[1]!, first[2]!), solid(second[0]!, second[1]!, second[2]!)).red).toBe(flashes);
  });

  it("tells how much of a 10 degree view flashes too fast in the same second", () => {
    const width = 192;
    const height = 108;
    const shareOf = (flashes: (x: number, y: number, frame: number) => boolean): number => {
      const meter = new FlashMeter(width, height, 6, RATE);
      for (let frame = 0; frame < RATE * 2; frame += 1) {
        meter.add(Array.from({ length: width * height }, (_, at) => {
          const lit = flashes(at % width, Math.floor(at / width), frame) && Math.floor(frame / 3) % 2 === 0;
          return lit ? [255, 255, 255, 255] : [0, 0, 0, 255];
        }).flat());
      }
      return meter.report().share;
    };
    expect(shareOf(() => false)).toBe(0);
    expect(shareOf(() => true)).toBe(1);
    const small = shareOf((x, y) => x < 6 && y < 6);
    expect(small).toBeGreaterThan(0.03);
    expect(small).toBeLessThan(LARGEST_SAFE_SHARE);
    expect(shareOf((x, y) => y < 6 && (x < 6 || x >= width - 6))).toBe(small);
    expect(shareOf((x, y) => x < 18 && y < 18)).toBeGreaterThan(LARGEST_SAFE_SHARE);
  });
});
