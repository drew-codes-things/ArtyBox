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
const FLASHING_FIELD_SHARE = 0.25;
const TOGETHER_SECONDS = 0.1;
const POINTS_ACROSS = 320;
const FIELD_POSITIONS = 16;
const NEVER = -Infinity;
const DARKER = -1;
const BRIGHTER = 1;

export interface FlashReport {
  luminance: number;
  red: number;
  area: number;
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
  low: number;
  high: number;
  direction: number;
  swings: number[];
}

function follow(track: Track, value: number, frame: number, step: number, darkSideBelow: number): boolean {
  const { low, high, direction } = track;
  const falls = direction !== DARKER && high - value >= step;
  const rises = direction !== BRIGHTER && value - low >= step;
  const fallsIntoTheDark = direction === DARKER && low >= darkSideBelow && value < darkSideBelow;
  if (falls) Object.assign(track, { direction: DARKER, low: value });
  if (rises) Object.assign(track, { direction: BRIGHTER, high: value });
  track.low = Math.min(track.low, value);
  track.high = Math.max(track.high, value);
  const counted = fallsIntoTheDark || (falls && value < darkSideBelow) || (rises && low < darkSideBelow);
  if (counted) track.swings.push(frame);
  return counted;
}

function followLight(track: Track, luminance: number, frame: number): boolean {
  return follow(track, luminance, frame, LUMINANCE_STEP, DARK_SIDE_BELOW);
}

function followRed(track: Track, redness: number, frame: number): boolean {
  return follow(track, redness, frame, RED_STEP, Infinity);
}

function luminanceOf(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function rednessOf(r: number, g: number, b: number): number {
  const total = r + g + b;
  return total > 0 && r / total >= RED_SHARE ? Math.max(0, r - g - b) * RED_SCALE : 0;
}

function newTrack(): Track {
  return { low: Infinity, high: -Infinity, direction: 0, swings: [] };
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

function mostPairsInWindow(darker: readonly number[], brighter: readonly number[], windowFrames: number): number {
  const countFrom = (frames: readonly number[], start: number): number => frames.filter((frame) => frame >= start && frame - start < windowFrames).length;
  return [...darker, ...brighter].reduce((most, start) => Math.max(most, Math.min(countFrom(darker, start), countFrom(brighter, start))), 0);
}

interface Size {
  columns: number;
  rows: number;
}

class AreaCount {
  private readonly sums: Int32Array;

  constructor(private readonly size: Size) {
    this.sums = new Int32Array((size.columns + 1) * (size.rows + 1));
  }

  fill(isMarked: (at: number) => boolean): number {
    const { columns, rows } = this.size;
    const width = columns + 1;
    for (let row = 0; row < rows; row += 1) {
      let inRow = 0;
      for (let column = 0; column < columns; column += 1) {
        if (isMarked(row * columns + column)) inRow += 1;
        this.sums[(row + 1) * width + column + 1] = this.sums[row * width + column + 1]! + inRow;
      }
    }
    return this.sums.at(-1)!;
  }

  within(left: number, top: number, field: Size): number {
    const width = this.size.columns + 1;
    const right = Math.min(this.size.columns, left + field.columns);
    const bottom = Math.min(this.size.rows, top + field.rows);
    return this.sums[bottom * width + right]! - this.sums[top * width + right]! - this.sums[bottom * width + left]! + this.sums[top * width + left]!;
  }
}

function positionsAlong(length: number, field: number): number[] {
  const last = Math.max(0, length - field);
  const stride = Math.max(1, Math.floor(field / FIELD_POSITIONS));
  return [...Array.from({ length: Math.ceil(last / stride) }, (_, index) => index * stride), last];
}

interface Change {
  frames: number[];
  isGoingOn: boolean;
}

interface Changes {
  darker: Change;
  brighter: Change;
}

const newChange = (): Change => ({ frames: [], isGoingOn: false });

interface Field {
  left: number;
  top: number;
  bySpan: Changes[];
}

class FieldFlashes {
  private readonly tracks: Track[];
  private readonly turnedAt: Record<keyof Changes, Float64Array>;
  private readonly counted: AreaCount;
  private readonly fields: Field[];
  private readonly spans: number[];
  private hasTurned = false;

  constructor(
    size: Size,
    private readonly field: Size,
    private readonly enough: number,
    private readonly framesPerSecond: number,
    private readonly followValue: (track: Track, value: number, frame: number) => boolean,
  ) {
    const points = size.columns * size.rows;
    this.tracks = Array.from({ length: points }, newTrack);
    this.turnedAt = { darker: new Float64Array(points).fill(NEVER), brighter: new Float64Array(points).fill(NEVER) };
    this.counted = new AreaCount(size);
    this.spans = [...new Set([1, Math.max(1, Math.round(framesPerSecond * TOGETHER_SECONDS))])];
    const noChanges = (): Changes[] => this.spans.map(() => ({ darker: newChange(), brighter: newChange() }));
    this.fields = positionsAlong(size.rows, field.rows).flatMap((top) => positionsAlong(size.columns, field.columns).map((left) => ({ left, top, bySpan: noChanges() })));
  }

  add(point: number, value: number, frame: number): void {
    const track = this.tracks[point]!;
    if (!this.followValue(track, value, frame)) return;
    this.turnedAt[track.direction > 0 ? "brighter" : "darker"][point] = frame;
    this.hasTurned = true;
  }

  endFrame(frame: number): void {
    if (!this.hasTurned) return;
    this.spans.forEach((span, spanIndex) => {
      for (const way of ["darker", "brighter"] as const) {
        const turnedAt = this.turnedAt[way];
        const isAnywhere = this.counted.fill((at) => frame - turnedAt[at]! < span) > this.enough;
        for (const { left, top, bySpan } of this.fields) {
          const change = bySpan[spanIndex]![way];
          const isChanging = isAnywhere && this.counted.within(left, top, this.field) > this.enough;
          if (isChanging && !change.isGoingOn) change.frames.push(frame);
          change.isGoingOn = isChanging;
        }
      }
    });
  }

  worst(): number {
    return this.fields.reduce((worst, { bySpan }) => Math.max(worst, ...bySpan.map(({ darker, brighter }) => mostPairsInWindow(darker.frames, brighter.frames, this.framesPerSecond))), 0);
  }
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
  private readonly points: Size;
  private readonly pointStep: number;
  private readonly areaLight: FieldFlashes;
  private readonly areaRed: FieldFlashes;
  private frames = 0;

  constructor(
    private readonly width: number,
    height: number,
    private readonly cellSize: number,
    private readonly framesPerSecond: number,
    private readonly windowWidth = width > height ? DESKTOP_WINDOW_WIDTH : PHONE_WINDOW_WIDTH,
  ) {
    this.columns = Math.floor(width / cellSize);
    this.rows = Math.floor(height / cellSize);
    this.light = Array.from({ length: this.columns * this.rows }, newTrack);
    this.red = Array.from({ length: this.columns * this.rows }, newTrack);
    this.pointStep = Math.max(1, Math.floor(width / POINTS_ACROSS));
    this.points = { columns: Math.ceil(width / this.pointStep), rows: Math.ceil(height / this.pointStep) };
    const scale = width / this.windowWidth / this.pointStep;
    const field = { columns: Math.max(1, Math.round(VIEW_FIELD.width * scale)), rows: Math.max(1, Math.round(VIEW_FIELD.height * scale)) };
    const enough = VIEW_FIELD.width * VIEW_FIELD.height * scale * scale * FLASHING_FIELD_SHARE;
    this.areaLight = new FieldFlashes(this.points, field, enough, framesPerSecond, followLight);
    this.areaRed = new FieldFlashes(this.points, field, enough, framesPerSecond, followRed);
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
    this.addPoints(pixels);
    this.frames += 1;
  }

  private addPoints(pixels: ArrayLike<number>): void {
    for (let row = 0; row < this.points.rows; row += 1) {
      for (let column = 0; column < this.points.columns; column += 1) {
        const at = (row * this.width + column) * this.pointStep * 4;
        const r = LINEAR[pixels[at]!]!;
        const g = LINEAR[pixels[at + 1]!]!;
        const b = LINEAR[pixels[at + 2]!]!;
        const point = row * this.points.columns + column;
        this.areaLight.add(point, luminanceOf(r, g, b), this.frames);
        this.areaRed.add(point, rednessOf(r, g, b), this.frames);
      }
    }
    this.areaLight.endFrame(this.frames);
    this.areaRed.endFrame(this.frames);
  }

  private addCell(cell: number, r: number, g: number, b: number): void {
    followLight(this.light[cell]!, luminanceOf(r, g, b), this.frames);
    followRed(this.red[cell]!, rednessOf(r, g, b), this.frames);
  }

  private largestShare(over: readonly number[]): number {
    const scale = this.width / this.windowWidth / this.cellSize;
    const field = { columns: Math.ceil(VIEW_FIELD.width * scale), rows: Math.ceil(VIEW_FIELD.height * scale) };
    const counted = new AreaCount({ columns: this.columns, rows: this.rows });
    let most = 0;
    for (let frame = 0; frame < this.frames; frame += 1) {
      const fast = new Set(over.filter((cell) => [this.light, this.red].some((tracks) => flashesTooFastAt(tracks[cell]!.swings, frame, this.framesPerSecond))));
      if (counted.fill((cell) => fast.has(cell)) <= most) continue;
      for (let top = 0; top < this.rows; top += 1) for (let left = 0; left < this.columns; left += 1) most = Math.max(most, counted.within(left, top, field));
    }
    return Math.min(1, most / (VIEW_FIELD.width * VIEW_FIELD.height * scale * scale));
  }

  report(): FlashReport {
    const windowFrames = this.framesPerSecond;
    const light = this.light.map((track) => worstInWindow(track.swings, windowFrames));
    const red = this.red.map((track) => worstInWindow(track.swings, windowFrames));
    const over = light.flatMap((count, cell) => (count > MAX_FLASHES_PER_SECOND || red[cell]! > MAX_FLASHES_PER_SECOND ? [cell] : []));
    const areaLight = this.areaLight.worst();
    const areaRed = this.areaRed.worst();
    return {
      luminance: Math.max(areaLight, ...light),
      red: Math.max(areaRed, ...red),
      area: Math.max(areaLight, areaRed),
      cellsOver: over.length,
      cells: light.length,
      share: this.largestShare(over),
      where: over.slice(0, LISTED_CELLS).map((cell) => `${cell % this.columns},${Math.floor(cell / this.columns)}`),
    };
  }
}
