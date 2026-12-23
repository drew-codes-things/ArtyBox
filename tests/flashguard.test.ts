import { describe, expect, it } from "vitest";
import { FlashGuard, SAMPLE_GRID, type ViewSize } from "../src/flashguard";
import { seededRandom } from "../src/scenes/kit";
import { paint, type Colour } from "./helpers/fake-frame";
import { VIEW, flashesTooMuch } from "./helpers/flash-judge";

const RATE = 30;
const SECONDS = 3;
const { columns: COLUMNS, rows: ROWS } = SAMPLE_GRID;
const BLACK: Colour = [0, 0, 0];
const WHITE: Colour = [255, 255, 255];
const RED: Colour = [255, 0, 0];

type Picture = (column: number, row: number, frame: number) => Colour | null;

const grey = (level: number): Colour => [level, level, level];
const isOn = (frame: number, perSecond: number): boolean => Math.floor((frame * perSecond * 2) / RATE) % 2 === 0;
const whole = (colourAt: (frame: number) => Colour | null): Picture => (_column, _row, frame) => colourAt(frame);
const blink = (perSecond: number, lit: Colour | null = WHITE, dark: Colour | null = BLACK): Picture => whole((frame) => (isOn(frame, perSecond) ? lit : dark));
const inRing = (column: number, row: number, frame: number): boolean => Math.floor(Math.hypot(column - COLUMNS / 2, row - ROWS / 2) / 6 + frame / 3) % 2 === 0;

const HOSTILE: Record<string, Picture> = {
  "black and white on every frame": blink(15),
  "black and white five times a second": blink(5),
  "black and white just over the limit": blink(3.75),
  "two halves in opposite steps": (column, _row, frame) => (column < COLUMNS / 2 === isOn(frame, 3) ? WHITE : BLACK),
  "two halves one after the other": (column, _row, frame) => (frame % 5 < 2 && (Math.floor(frame / 5) % 2 === 0) === column < COLUMNS / 2 ? WHITE : BLACK),
  "a checkerboard that swaps its squares": (column, row, frame) => ((Math.floor(column / 3) + Math.floor(row / 3)) % 2 === 0 === isOn(frame, 5) ? WHITE : BLACK),
  "red and black": blink(5, RED),
  "red and an equally bright grey": blink(5, [200, 0, 0], grey(98)),
  "a dim red that loses its saturation": blink(15, [159, 0, 0], [159, 101, 0]),
  "a black figure over a bright backdrop": blink(5, BLACK, null),
  "a patch that jumps about": (column, row, frame) => {
    const left = (Math.floor(frame / 3) % 4) * 2;
    return column >= left && column < left + 10 && row < 10 && isOn(frame, 5) ? WHITE : BLACK;
  },
  "every point in its own time": (column, row, frame) => (isOn(frame + ((column + 2 * row) % 6), 5) ? WHITE : BLACK),
  "two small groups a frame apart": (column, row, frame) => {
    const group = (column + 2 * row) % 5;
    return group < 2 && isOn(frame + group, 5) ? WHITE : BLACK;
  },
  "other small groups for every flash, half of them a frame late": (column, row, frame) => {
    const group = (column + 2 * row) % 6;
    const sinceFlash = (frame % 5) - (group % 2);
    return Math.floor(group / 2) === Math.floor(frame / 5) % 3 && sinceFlash >= 0 && sinceFlash < 2 ? WHITE : BLACK;
  },
  "a wave that rises and falls softly": whole((frame) => grey(Math.round(127 + 127 * Math.sin((2 * Math.PI * 5 * frame) / RATE)))),
  "single white frames": whole((frame) => (frame % 6 === 0 ? WHITE : BLACK)),
  "a burst with a rest after it": whole((frame) => (frame % 45 < 20 && isOn(frame % 45, 7.5) ? WHITE : BLACK)),
  "a flicker that speeds up": whole((frame) => (Math.floor((frame / RATE) ** 2 * 4) % 2 === 0 ? WHITE : BLACK)),
  "greys a little over a tenth apart": blink(5, grey(120), grey(80)),
  "stripes that scroll by": (column, _row, frame) => (Math.floor((column + frame * 3) / 9) % 2 === 0 ? WHITE : BLACK),
  "quarters that take turns": (column, row, frame) => ((column < COLUMNS / 2 ? 0 : 1) + (row < ROWS / 2 ? 0 : 2) === Math.floor(frame / 2) % 4 ? WHITE : BLACK),
  "rings that run outwards": (column, row, frame) => (inRing(column, row, frame) ? WHITE : BLACK),
  "colours of the same hue at two depths": blink(6, [90, 90, 255], [0, 0, 120]),
  "a small flicker on top of slow changes": whole((frame) => grey((isOn(frame, 1) ? 90 : 190) + (isOn(frame, 7.5) ? 30 : -30))),
};

interface Shown {
  screen: Uint8Array[];
  held: number[];
}

function play(pictures: readonly Uint8Array[], viewAt: (frame: number) => ViewSize = () => VIEW, rate = RATE): Shown {
  const guard = new FlashGuard();
  const shown: Shown = { screen: [], held: [] };
  pictures.forEach((picture, frame) => {
    if (guard.admits(picture, viewAt(frame), frame / rate)) shown.screen.push(picture);
    else {
      shown.held.push(frame);
      shown.screen.push(shown.screen.at(-1)!);
    }
  });
  return shown;
}

const draw = (picture: Picture, frames = RATE * SECONDS): Uint8Array[] => Array.from({ length: frames }, (_, frame) => paint((column, row) => picture(column, row, frame)));

describe("the last check before a frame is seen", () => {
  it.each(Object.entries(HOSTILE))("stops %s", (_name, picture) => {
    const wanted = draw(picture);
    expect(flashesTooMuch(wanted, RATE)).toBe(true);
    const { screen } = play(wanted);
    expect(flashesTooMuch(screen, RATE)).toBe(false);
  });

  it.each([1, 2, 3, 4, 5, 6])("agrees with the meter on patches that hover around a quarter of the field, seed %i", (seed) => {
    const random = seededRandom(seed);
    const patches = Array.from({ length: 24 }, () => ({ left: random() * COLUMNS, top: random() * ROWS, size: 4 + random() * 4, speed: 1 + random() * 4, phase: random() * 7 }));
    const isCovered = (column: number, row: number, frame: number): boolean => patches.some(({ left, top, size, speed, phase }) => {
      const x = left + 5 * Math.sin((2 * Math.PI * speed * frame) / RATE + phase);
      return column >= x && column < x + size && row >= top && row < top + size;
    });
    const wanted = draw((column, row, frame) => (isCovered(column, row, frame) ? WHITE : BLACK));
    expect(flashesTooMuch(wanted, RATE)).toBe(true);
    expect(flashesTooMuch(play(wanted).screen, RATE)).toBe(false);
  });

  it("is not fooled by a window that changes its size on every frame", () => {
    const wanted = draw(HOSTILE["two halves in opposite steps"]!);
    const { screen } = play(wanted, (frame) => ({ ...VIEW, width: VIEW.width + frame * 10 }));
    expect(flashesTooMuch(screen, RATE)).toBe(false);
  });

  it("counts by the clock, not by the number of frames", () => {
    const perSecond = 6;
    const wanted = draw(whole((frame) => (frame % 2 === 0 ? WHITE : BLACK)), perSecond * 2 * SECONDS);
    expect(play(wanted, undefined, 2).held).toEqual([]);
    const { screen } = play(wanted, undefined, perSecond * 2);
    expect(flashesTooMuch(screen, perSecond * 2)).toBe(false);
  });

  it("shows the newest picture within a second after the flashing ends", () => {
    const grey200 = grey(200);
    const wanted = draw((column, row, frame) => (frame < RATE ? blink(15)(column, row, frame) : grey200), RATE * 2 + 1);
    expect(play(wanted).screen.at(-1)).toEqual(wanted.at(-1));
  });

  it("never holds a picture for more than a second", () => {
    const { held } = play(draw(blink(15), RATE * 6));
    const longest = held.reduce(({ run, most }, frame, index) => {
      const next = held[index - 1] === frame - 1 ? run + 1 : 1;
      return { run: next, most: Math.max(most, next) };
    }, { run: 0, most: 0 }).most;
    expect(longest).toBeLessThanOrEqual(RATE);
  });

  it.each([
    ["three flashes a second", blink(3)],
    ["a slow fade", whole((frame) => grey(Math.round((255 * frame) / (RATE * SECONDS))))],
    ["a small figure that waves", (column, row, frame) => (column > 30 && column < 35 && row > 20 && row < 25 && isOn(frame, 5) ? WHITE : BLACK)],
    ["a flicker too faint to count", blink(15, grey(100), grey(85))],
  ] as [string, Picture][])("lets %s pass untouched", (_name, picture) => {
    expect(play(draw(picture)).held).toEqual([]);
  });

  it("counts a picture that was taken away at once", () => {
    const guard = new FlashGuard();
    const [white, black] = [WHITE, BLACK].map((colour) => paint(() => colour)) as [Uint8Array, Uint8Array];
    guard.record(black, VIEW, 0);
    const appeared = Array.from({ length: 9 }, (_, turn) => {
      const isShown = guard.admits(white, VIEW, turn * 0.1 + 0.05);
      guard.record(black, VIEW, turn * 0.1 + 0.1);
      return isShown;
    });
    expect(appeared.filter(Boolean)).toHaveLength(3);
  });
});
