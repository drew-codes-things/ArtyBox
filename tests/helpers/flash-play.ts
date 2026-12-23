import { FlashGuard, type ViewSize } from "../../src/flashguard";
import { paint, type Colour } from "./fake-frame";
import { VIEW } from "./flash-judge";

export const RATE = 30;
export const SECONDS = 3;
export const BLACK: Colour = [0, 0, 0];
export const WHITE: Colour = [255, 255, 255];
export const RED: Colour = [255, 0, 0];

export type Picture = (column: number, row: number, frame: number) => Colour | null;

export const grey = (level: number): Colour => [level, level, level];
export const isOn = (frame: number, perSecond: number): boolean => Math.floor((frame * perSecond * 2) / RATE) % 2 === 0;
export const whole = (colourAt: (frame: number) => Colour | null): Picture => (_column, _row, frame) => colourAt(frame);
export const blink = (perSecond: number, lit: Colour | null = WHITE, dark: Colour | null = BLACK): Picture => whole((frame) => (isOn(frame, perSecond) ? lit : dark));

export interface Shown {
  screen: Uint8Array[];
  held: number[];
}

export function play(pictures: readonly Uint8Array[], viewAt: (frame: number) => ViewSize = () => VIEW, rate = RATE): Shown {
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

export const draw = (picture: Picture, frames = RATE * SECONDS): Uint8Array[] => Array.from({ length: frames }, (_, frame) => paint((column, row) => picture(column, row, frame)));
