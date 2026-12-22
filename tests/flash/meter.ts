export const MAX_FLASHES_PER_SECOND = 3;
export const LUMINANCE_STEP = 0.1;
export const DARK_SIDE_BELOW = 0.8;
export const RED_SHARE = 0.8;
export const RED_STEP = 20;
const RED_SCALE = 320;
const LISTED_CELLS = 4;
const VIEW_FIELD = { width: 341, height: 256 };
const DESKTOP_WINDOW_WIDTH = 1920;
const PHONE_WINDOW_WIDTH = 390;

export interface FlashReport {
  luminance: number;
  red: number;
  cellsOver: number;
  cells: number;
  where: string[];
  share: number;
}

function linear(value: number): number {
  const unit = value / 255;
  return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
}

const LINEAR = Float32Array.from({ length: 256 }, (_, value) => linear(value));

interface Track {
  extreme: number;
  direction: number;
  swings: number[];
}

function follow(track: Track, value: number, frame: number, step: number, counts: (other: number) => boolean): void {
  if (Number.isNaN(track.extreme)) {
    track.extreme = value;
    return;
  }
  const change = value - track.extreme;
  if (track.direction !== 0 && change * track.direction > 0) {
    track.extreme = value;
    return;
  }
  if (Math.abs(change) < step) return;
  if (counts(value)) track.swings.push(frame);
  track.direction = Math.sign(change);
  track.extreme = value;
}

export function worstInWindow(swings: readonly number[], windowFrames: number): number {
  let worst = 0;
  let first = 0;
  for (let last = 0; last < swings.length; last += 1) {
    while (swings[last]! - swings[first]! >= windowFrames) first += 1;
    worst = Math.max(worst, Math.ceil((last - first + 1) / 2));
  }
  return worst;
}

function flashesTooFastAt(swings: readonly number[], frame: number, windowFrames: number): boolean {
  const recent = swings.filter((swing) => swing <= frame && frame - swing < windowFrames).length;
  return Math.ceil(recent / 2) > MAX_FLASHES_PER_SECOND;
}

export class FlashMeter {
  private readonly light: Track[];
  private readonly red: Track[];
  private readonly columns: number;
  private readonly rows: number;
  private frames = 0;

  constructor(
    private readonly width: number,
    private readonly height: number,
    private readonly cellSize: number,
    private readonly framesPerSecond: number,
  ) {
    this.columns = Math.floor(width / cellSize);
    this.rows = Math.floor(height / cellSize);
    const track = (): Track => ({ extreme: NaN, direction: 0, swings: [] });
    this.light = Array.from({ length: this.columns * this.rows }, track);
    this.red = Array.from({ length: this.columns * this.rows }, track);
  }

  add(pixels: ArrayLike<number>): void {
    const area = this.cellSize * this.cellSize;
    for (let row = 0; row < this.rows; row += 1) {
      for (let column = 0; column < this.columns; column += 1) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let y = row * this.cellSize; y < (row + 1) * this.cellSize; y += 1) {
          for (let x = column * this.cellSize; x < (column + 1) * this.cellSize; x += 1) {
            const at = (y * this.width + x) * 4;
            r += LINEAR[pixels[at]!]!;
            g += LINEAR[pixels[at + 1]!]!;
            b += LINEAR[pixels[at + 2]!]!;
          }
        }
        this.addCell(row * this.columns + column, r / area, g / area, b / area);
      }
    }
    this.frames += 1;
  }

  private addCell(cell: number, r: number, g: number, b: number): void {
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const light = this.light[cell]!;
    follow(light, luminance, this.frames, LUMINANCE_STEP, (value) => Math.min(value, light.extreme) < DARK_SIDE_BELOW);
    const total = r + g + b;
    const redness = total > 0 && r / total >= RED_SHARE ? Math.max(0, r - g - b) * RED_SCALE : 0;
    follow(this.red[cell]!, redness, this.frames, RED_STEP, () => true);
  }

  private largestShare(over: readonly number[]): number {
    const windowWidth = this.width > this.height ? DESKTOP_WINDOW_WIDTH : PHONE_WINDOW_WIDTH;
    const scale = this.width / windowWidth / this.cellSize;
    const field = { columns: VIEW_FIELD.width * scale, rows: VIEW_FIELD.height * scale };
    let most = 0;
    for (let frame = 0; frame < this.frames; frame += 1) {
      const fast = over.filter((cell) => [this.light, this.red].some((tracks) => flashesTooFastAt(tracks[cell]!.swings, frame, this.framesPerSecond)));
      for (const corner of fast) most = Math.max(most, this.countInField(fast, corner % this.columns, field));
    }
    return Math.min(1, most / (field.columns * field.rows));
  }

  private countInField(cells: readonly number[], left: number, field: { columns: number; rows: number }): number {
    const beside = cells.filter((cell) => cell % this.columns >= left && cell % this.columns < left + field.columns);
    const rowOf = (cell: number): number => Math.floor(cell / this.columns);
    return Math.max(...beside.map((top) => beside.filter((cell) => rowOf(cell) >= rowOf(top) && rowOf(cell) < rowOf(top) + field.rows).length));
  }

  report(): FlashReport {
    const windowFrames = this.framesPerSecond;
    const light = this.light.map((track) => worstInWindow(track.swings, windowFrames));
    const red = this.red.map((track) => worstInWindow(track.swings, windowFrames));
    const over = light.flatMap((count, cell) => (count > MAX_FLASHES_PER_SECOND || red[cell]! > MAX_FLASHES_PER_SECOND ? [cell] : []));
    return {
      luminance: Math.max(0, ...light),
      red: Math.max(0, ...red),
      cellsOver: over.length,
      cells: light.length,
      share: this.largestShare(over),
      where: over.slice(0, LISTED_CELLS).map((cell) => `${cell % this.columns},${Math.floor(cell / this.columns)}`),
    };
  }
}
