import { describe, expect, it } from "vitest";
import { CHANNELS_PER_POINT, FlashGuard, SAMPLE_GRID, type ViewSize } from "../src/flashguard";
import { seededRandom } from "../src/scenes/kit";
import { HOSTILE_PATTERNS, HOSTILE_RATE, HOSTILE_SCREEN, MIXED_PATTERNS, type Pattern } from "./flash/hostile";
import { FlashMeter, MAX_FLASHES_PER_SECOND } from "./flash/meter";
import { giveRoomOnABusyMachine } from "./helpers/busy-machine";

giveRoomOnABusyMachine();

const FRAMES = 1.5 * HOSTILE_RATE;
const LARGEST_SAFE_SHARE = 0.25;
const REVIEWED = "tiles in three groups taking turns, their quarters up to 2 frames late";

interface Place {
  x: number;
  y: number;
}

interface Screen {
  view: ViewSize;
  meter: ViewSize;
  checked: Place[];
  metered: Place[];
  squaresFitTiles: boolean;
}

function placesOn(view: ViewSize, { width, height }: ViewSize, within: () => number): Place[] {
  const patternHeight = (HOSTILE_SCREEN.width * view.height) / view.width;
  return Array.from({ length: width * height }, (_, at) => ({
    x: (((at % width) + within()) / width) * HOSTILE_SCREEN.width,
    y: ((Math.floor(at / width) + within()) / height) * patternHeight,
  }));
}

const screenOf = (view: ViewSize, meter: ViewSize, squaresFitTiles: boolean): Screen => ({
  squaresFitTiles,
  view,
  meter,
  checked: placesOn(view, { width: SAMPLE_GRID.columns, height: SAMPLE_GRID.rows }, seededRandom(23)),
  metered: placesOn(view, meter, () => 0.5),
});
const DESKTOP = screenOf(HOSTILE_SCREEN, { width: 192, height: 108 }, true);
const PHONE = screenOf({ width: 390, height: 844 }, { width: 90, height: 195 }, false);

function draw(pattern: Pattern, places: readonly Place[], frame: number): Uint8Array {
  const pixels = new Uint8Array(places.length * CHANNELS_PER_POINT).fill(255);
  places.forEach(({ x, y }, at) => pixels.set(pattern(x, y, frame), at * CHANNELS_PER_POINT));
  return pixels;
}

function flashesIn(pictures: readonly Uint8Array[], { meter: { width, height }, view, squaresFitTiles }: Screen = DESKTOP): number {
  const meter = new FlashMeter(width, height, width / (width > height ? 32 : 30), HOSTILE_RATE, view.width);
  for (const picture of pictures) meter.add(picture);
  const { area, share } = meter.report();
  return squaresFitTiles && share > LARGEST_SAFE_SHARE ? Math.max(area, MAX_FLASHES_PER_SECOND + 1) : area;
}

function play(pattern: Pattern, { view, checked, metered }: Screen = DESKTOP): { wanted: Uint8Array[]; shown: Uint8Array[] } {
  const guard = new FlashGuard();
  const wanted = Array.from({ length: FRAMES }, (_, frame) => draw(pattern, metered, frame));
  let onScreen = wanted[0]!;
  const shown = wanted.map((picture, frame) => {
    if (guard.admits(draw(pattern, checked, frame), view, frame / HOSTILE_RATE)) onScreen = picture;
    return onScreen;
  });
  return { wanted, shown };
}

describe("patterns made to slip past the last check", () => {
  it.each(Object.entries(HOSTILE_PATTERNS).filter(([name]) => !(name in MIXED_PATTERNS)))("stops %s", (_name, pattern) => {
    const { wanted, shown } = play(pattern);
    expect(flashesIn(wanted)).toBeGreaterThan(MAX_FLASHES_PER_SECOND);
    expect(flashesIn(shown)).toBeLessThanOrEqual(MAX_FLASHES_PER_SECOND);
  });

  it.each(Object.entries(MIXED_PATTERNS))("stops %s, on a desktop window and on a phone", (_name, pattern) => {
    for (const screen of [DESKTOP, PHONE]) {
      const { wanted, shown } = play(pattern, screen);
      expect(flashesIn(wanted, screen)).toBeGreaterThan(MAX_FLASHES_PER_SECOND);
      expect(flashesIn(shown, screen)).toBeLessThanOrEqual(MAX_FLASHES_PER_SECOND);
    }
  });

  it("reads at least ten flashes a second where three groups of tiles take turns", () => {
    expect(flashesIn(play(HOSTILE_PATTERNS[REVIEWED]!).wanted)).toBeGreaterThanOrEqual(10);
  });
});
