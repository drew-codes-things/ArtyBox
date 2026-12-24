import { CHANNELS_PER_POINT, SAMPLE_GRID } from "../../src/flashguard";

export const PICTURE = { columns: 64, rows: 48 } as const;
export const POINTS_PER_SQUARE = SAMPLE_GRID.columns / PICTURE.columns;
const POINT_COUNT = SAMPLE_GRID.columns * SAMPLE_GRID.rows;
const ALPHA = 3;

export const canvas: { pixels: Uint8Array } = {
  pixels: new Uint8Array(POINT_COUNT * CHANNELS_PER_POINT),
};

export type Colour = readonly [number, number, number];

export function paint(colourAt: (column: number, row: number) => Colour | null, onto: Uint8Array = new Uint8Array(POINT_COUNT * CHANNELS_PER_POINT)): Uint8Array {
  const squares = Array.from({ length: PICTURE.columns * PICTURE.rows }, (_, square) => colourAt(square % PICTURE.columns, Math.floor(square / PICTURE.columns)));
  for (let point = 0; point < POINT_COUNT; point += 1) {
    const column = Math.floor((point % SAMPLE_GRID.columns) / POINTS_PER_SQUARE);
    const row = Math.floor(point / SAMPLE_GRID.columns / POINTS_PER_SQUARE);
    const colour = squares[row * PICTURE.columns + column];
    if (!colour) continue;
    const at = point * CHANNELS_PER_POINT;
    [onto[at], onto[at + 1], onto[at + 2]] = colour;
    onto[at + ALPHA] = 255;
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

  mixIn(newerShare: number): void {
    const { kept, latest } = this;
    canvas.pixels = kept.map((value, at) => Math.round(value + (latest[at]! - value) * newerShare));
  }

  dispose(): void {}
}
