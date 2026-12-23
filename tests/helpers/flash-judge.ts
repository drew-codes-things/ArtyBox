import { CHANNELS_PER_POINT, SAMPLE_GRID } from "../../src/flashguard";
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

export function measure(pictures: readonly Uint8Array[], framesPerSecond: number): FlashReport[] {
  const meters = [0, 1].map(() => new FlashMeter(SAMPLE_GRID.columns, SAMPLE_GRID.rows, CELL, framesPerSecond, SCREEN_WIDTH));
  for (const picture of pictures) {
    meters[0]!.add(picture);
    meters[1]!.add(overWhite(picture));
  }
  return meters.map((meter) => meter.report());
}

export function flashesTooMuch(pictures: readonly Uint8Array[], framesPerSecond: number): boolean {
  return measure(pictures, framesPerSecond).some(({ area, share }) => area > MAX_FLASHES_PER_SECOND || share > LARGEST_SAFE_SHARE);
}
