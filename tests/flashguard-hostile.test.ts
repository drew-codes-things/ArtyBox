import { describe, expect, it } from "vitest";
import { CHANNELS_PER_POINT, FlashGuard, SAMPLE_GRID } from "../src/flashguard";
import { seededRandom } from "../src/scenes/kit";
import { HOSTILE_PATTERNS, HOSTILE_RATE, HOSTILE_SCREEN, type Pattern } from "./flash/hostile";
import { FlashMeter, MAX_FLASHES_PER_SECOND } from "./flash/meter";

const FRAMES = 1.5 * HOSTILE_RATE;
const LARGEST_SAFE_SHARE = 0.25;
const METER = { width: 192, height: 108 };
const REVIEWED = "tiles in three groups taking turns, their quarters up to 2 frames late";

interface Place {
  x: number;
  y: number;
}

function placesOn({ width, height }: { width: number; height: number }, within: () => number): Place[] {
  return Array.from({ length: width * height }, (_, at) => ({
    x: (((at % width) + within()) / width) * HOSTILE_SCREEN.width,
    y: ((Math.floor(at / width) + within()) / height) * HOSTILE_SCREEN.height,
  }));
}

const CHECKED = placesOn({ width: SAMPLE_GRID.columns, height: SAMPLE_GRID.rows }, seededRandom(23));
const METERED = placesOn(METER, () => 0.5);

function draw(pattern: Pattern, places: readonly Place[], frame: number): Uint8Array {
  const pixels = new Uint8Array(places.length * CHANNELS_PER_POINT).fill(255);
  places.forEach(({ x, y }, at) => pixels.set(pattern(x, y, frame), at * CHANNELS_PER_POINT));
  return pixels;
}

function flashesIn(pictures: readonly Uint8Array[]): number {
  const meter = new FlashMeter(METER.width, METER.height, METER.width / 32, HOSTILE_RATE, HOSTILE_SCREEN.width);
  for (const picture of pictures) meter.add(picture);
  const { area, share } = meter.report();
  return share > LARGEST_SAFE_SHARE ? Math.max(area, MAX_FLASHES_PER_SECOND + 1) : area;
}

function play(pattern: Pattern): { wanted: Uint8Array[]; shown: Uint8Array[] } {
  const guard = new FlashGuard();
  const wanted = Array.from({ length: FRAMES }, (_, frame) => draw(pattern, METERED, frame));
  let onScreen = wanted[0]!;
  const shown = wanted.map((picture, frame) => {
    if (guard.admits(draw(pattern, CHECKED, frame), HOSTILE_SCREEN, frame / HOSTILE_RATE)) onScreen = picture;
    return onScreen;
  });
  return { wanted, shown };
}

describe("patterns made to slip past the last check", () => {
  it.each(Object.entries(HOSTILE_PATTERNS))("stops %s", (_name, pattern) => {
    const { wanted, shown } = play(pattern);
    expect(flashesIn(wanted)).toBeGreaterThan(MAX_FLASHES_PER_SECOND);
    expect(flashesIn(shown)).toBeLessThanOrEqual(MAX_FLASHES_PER_SECOND);
  });

  it("reads at least ten flashes a second where three groups of tiles take turns", () => {
    expect(flashesIn(play(HOSTILE_PATTERNS[REVIEWED]!).wanted)).toBeGreaterThanOrEqual(10);
  });
});
