import { CHANNELS_PER_POINT, SAMPLE_GRID } from "../../src/flashguard";

export const POINT_COUNT = SAMPLE_GRID.columns * SAMPLE_GRID.rows;
const ALPHA = 3;

export const canvas: { pixels: Uint8Array } = {
  pixels: new Uint8Array(POINT_COUNT * CHANNELS_PER_POINT),
};

export type Colour = readonly [number, number, number];

export function paint(colourAt: (column: number, row: number) => Colour | null, onto: Uint8Array = new Uint8Array(POINT_COUNT * CHANNELS_PER_POINT)): Uint8Array {
  for (let point = 0; point < POINT_COUNT; point += 1) {
    const colour = colourAt(point % SAMPLE_GRID.columns, Math.floor(point / SAMPLE_GRID.columns));
    if (!colour) continue;
    onto.set(colour, point * CHANNELS_PER_POINT);
    onto[point * CHANNELS_PER_POINT + ALPHA] = 255;
  }
  return onto;
}

export class RenderedFrame {
  private kept = canvas.pixels;
  private latest = canvas.pixels;

  read(): Uint8Array {
    this.latest = canvas.pixels;
    return canvas.pixels.slice();
  }

  keep(): void {
    this.kept = this.latest;
  }

  restore(): void {
    canvas.pixels = this.kept;
  }

  dispose(): void {}
}
