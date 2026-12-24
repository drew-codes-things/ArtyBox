import { describe, expect, it } from "vitest";
import { giveRoomOnABusyMachine } from "./helpers/busy-machine";
import type { Colour } from "./helpers/fake-frame";
import { flashesTooMuch } from "./helpers/flash-judge";
import { BLACK, RATE, WHITE, blink, draw, grey, play, whole, type Picture } from "./helpers/flash-play";

giveRoomOnABusyMachine();

const FAST_RATE = 60;
const SECONDS = 2;

const inSteps = (greys: readonly number[], perSecond = 6): Picture => whole((frame) => grey(greys[Math.floor((frame * perSecond * greys.length) / FAST_RATE) % greys.length]!));
const cosine = (perSecond: number, rate: number, low = 0): Picture => whole((frame) => grey(Math.round(low + ((255 - low) * (1 + Math.cos((2 * Math.PI * perSecond * frame) / rate))) / 2)));

describe("changes that add up over several frames", () => {
  it.each([
    [[255, 240, 0]],
    [[255, 235, 0]],
    [[255, 240, 120, 0]],
    [[255, 240, 0, 240]],
    [[250, 235, 60]],
    [[255, 238, 225]],
    [[188, 197, 175]],
  ])("stops greys that fall in steps, %j", (greys) => {
    const wanted = draw(inSteps(greys), FAST_RATE * SECONDS);
    expect(flashesTooMuch(wanted, FAST_RATE)).toBe(true);
    expect(flashesTooMuch(play(wanted, undefined, FAST_RATE).screen, FAST_RATE)).toBe(false);
  });

  it.each([RATE, FAST_RATE].flatMap((rate) => [3.5, 4, 5, 6, 7.5, 10].flatMap((perSecond) => [0, 200].map((low) => [perSecond, rate, low] as const))))("stops a soft wave %f times a second at %i frames a second, down to grey %i", (perSecond, rate, low) => {
    const wanted = draw(cosine(perSecond, rate, low), rate * SECONDS);
    expect(flashesTooMuch(wanted, rate)).toBe(true);
    expect(flashesTooMuch(play(wanted, undefined, rate).screen, rate)).toBe(false);
  });

  it("stops a red that swells and fades around the first picture", () => {
    const reds = [124, 134, 112].map((level): Colour => [level, 0, 0]);
    const wanted = draw(whole((frame) => reds[Math.floor(frame / 2) % reds.length]!));
    expect(flashesTooMuch(wanted, RATE)).toBe(true);
    expect(flashesTooMuch(play(wanted).screen, RATE)).toBe(false);
  });

  it.each([
    ["a red just over the step", [71, 0, 0], BLACK, true],
    ["a red just under the step", [70, 0, 0], BLACK, false],
    ["greys between a half and three quarters of the light", grey(225), grey(188), true],
    ["a dim red and a purple that is not saturated", [70, 0, 0], [170, 0, 92], true],
    ["a red and a purple at even redness, less than a fifth of the hue apart", [170, 0, 80], [170, 0, 92], false],
    ["a very dim red and a grey, more than a fifth of the hue apart", [60, 0, 0], grey(40), true],
    ["white and a grey just under the bright limit", WHITE, grey(231), true],
    ["white and a grey just over the bright limit", WHITE, grey(232), false],
  ] as [string, Colour, Colour, boolean][])("judges %s by the limits of the guideline", (_name, lit, dark, isStopped) => {
    const wanted = draw(blink(5, lit, dark));
    expect(flashesTooMuch(wanted, RATE)).toBe(isStopped);
    expect(play(wanted).held.length > 0).toBe(isStopped);
  });
});
