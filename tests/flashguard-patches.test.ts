import { describe, expect, it } from "vitest";
import { CHANNELS_PER_POINT, FlashGuard, SAMPLE_GRID, type ViewSize } from "../src/flashguard";
import { seededRandom } from "../src/scenes/kit";
import { giveRoomOnABusyMachine } from "./helpers/busy-machine";

giveRoomOnABusyMachine();

interface Patch {
  left: number;
  top: number;
  width: number;
  height: number;
}

const DESKTOP = { width: 1920, height: 1080 };
const HALF_PHONE = { width: 195, height: 422 };
const DESKTOP_FIELD = { width: 341, height: 256 };
const HALF_PHONE_FIELD = { width: 170.5, height: 128 };

function patchSampler(view: ViewSize): (patch: Patch) => Uint8Array {
  const random = seededRandom(9);
  const points = Array.from({ length: SAMPLE_GRID.columns * SAMPLE_GRID.rows }, (_, point) => ({
    x: (((point % SAMPLE_GRID.columns) + random()) / SAMPLE_GRID.columns) * view.width,
    y: ((Math.floor(point / SAMPLE_GRID.columns) + random()) / SAMPLE_GRID.rows) * view.height,
  }));
  return ({ left, top, width, height }) => {
    const pixels = new Uint8Array(points.length * CHANNELS_PER_POINT).fill(255);
    points.forEach(({ x, y }, point) => {
      const isInside = x >= left && x < left + width && y >= top && y < top + height;
      if (!isInside) pixels.fill(0, point * CHANNELS_PER_POINT, point * CHANNELS_PER_POINT + 3);
    });
    return pixels;
  };
}

function placements(count: number, share: number, view: ViewSize, field: ViewSize): Patch[] {
  const random = seededRandom(17);
  return Array.from({ length: count }, () => {
    const area = share * field.width * field.height;
    const width = Math.min(field.width, Math.sqrt(area) * (0.6 + random()));
    const height = area / width;
    return { width, height, left: random() * (view.width - width), top: random() * (view.height - height) };
  });
}

function countStopped(patches: readonly Patch[], view: ViewSize): number {
  const sample = patchSampler(view);
  const dark = sample({ left: 0, top: 0, width: 0, height: 0 });
  return patches.filter((patch) => {
    const lit = sample(patch);
    const guard = new FlashGuard();
    return Array.from({ length: 10 }, (_, turn) => guard.admits(turn % 2 === 0 ? dark : lit, view, turn / 10)).includes(false);
  }).length;
}

describe("a single patch that flashes five times a second", () => {
  const COUNT = 100;

  it.each([
    ["a desktop window", DESKTOP, DESKTOP_FIELD],
    ["a small upright window", HALF_PHONE, HALF_PHONE_FIELD],
  ])("is stopped above a quarter of the field wherever it is on %s", (_name, view, field) => {
    expect(countStopped(placements(COUNT, 0.255, view, field), view)).toBe(COUNT);
  });

  it.each([
    ["a desktop window", DESKTOP, DESKTOP_FIELD],
    ["a small upright window", HALF_PHONE, HALF_PHONE_FIELD],
  ])("passes at a fifth of the field on %s", (_name, view, field) => {
    expect(countStopped(placements(COUNT, 0.2, view, field), view)).toBe(0);
  });
});
