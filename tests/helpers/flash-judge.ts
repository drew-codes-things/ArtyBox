import { CHANNELS_PER_POINT, SAMPLE_GRID } from "../../src/flashguard";
import { POINTS_PER_SQUARE } from "./fake-frame";
import { FlashMeter, MAX_FLASHES_PER_SECOND, type FlashReport } from "../flash/meter";

const CELL = 1;
const SCREEN_WIDTH = 1920;
const LARGEST_SAFE_SHARE = 0.25;
const ALPHA = 3;
const OPAQUE = 255;

export const VIEW = { width: SCREEN_WIDTH, height: (SCREEN_WIDTH * SAMPLE_GRID.rows) / SAMPLE_GRID.columns };

function overWhite(pixels: Uint8Array): Uint8Array {
  return pixels.map((value, at) => Math.min(OPAQUE, value + OPAQUE - pixels[at - (at % CHANNELS_PER_POINT) + ALPHA]!));
}

function thinOut(pixels: Uint8Array, pointsApart: number): Uint8Array {
  if (pointsApart === 1) return pixels;
  const [columns, rows] = [SAMPLE_GRID.columns / pointsApart, SAMPLE_GRID.rows / pointsApart];
  const thin = new Uint8Array(columns * rows * CHANNELS_PER_POINT);
  for (let point = 0; point < columns * rows; point += 1) {
    const from = (Math.floor(point / columns) * SAMPLE_GRID.columns + (point % columns)) * pointsApart * CHANNELS_PER_POINT;
    thin.set(pixels.subarray(from, from + CHANNELS_PER_POINT), point * CHANNELS_PER_POINT);
  }
  return thin;
}

export function measure(pictures: readonly Uint8Array[], framesPerSecond: number, pointsApart: number = POINTS_PER_SQUARE): FlashReport[] {
  const isSeeThrough = pictures.some((pixels) => pixels.some((value, at) => at % CHANNELS_PER_POINT === ALPHA && value < OPAQUE));
  const meters = (isSeeThrough ? [0, 1] : [0]).map(() => new FlashMeter(SAMPLE_GRID.columns / pointsApart, SAMPLE_GRID.rows / pointsApart, CELL, framesPerSecond, SCREEN_WIDTH));
  for (const picture of pictures.map((pixels) => thinOut(pixels, pointsApart))) {
    meters[0]!.add(picture);
    meters[1]?.add(overWhite(picture));
  }
  return meters.map((meter) => meter.report());
}

export function flashesTooMuch(pictures: readonly Uint8Array[], framesPerSecond: number, pointsApart: number = POINTS_PER_SQUARE): boolean {
  return measure(pictures, framesPerSecond, pointsApart).some(({ area, share }) => area > MAX_FLASHES_PER_SECOND || share > LARGEST_SAFE_SHARE);
}
