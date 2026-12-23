export const MAX_FLASHES_PER_SECOND = 3;
export const LUMINANCE_STEP = 0.1;
export const DARK_SIDE_BELOW = 0.8;
export const RED_SHARE = 0.8;
export const RED_STEP = 20;
export const HUE_STEP = 0.2;
const RED_SCALE = 320;
const LISTED_CELLS = 4;
const VIEW_FIELD = { width: 341, height: 256 };
const DESKTOP_WINDOW_WIDTH = 1920;
const PHONE_WINDOW_WIDTH = 390;
const FLASHING_FIELD_SHARE = 0.25;
const CONCURRENT_SECONDS = 0.1;
const POINTS_ACROSS = 320;
const FIELD_POSITIONS = 16;
const CHANNELS = 3;
const NOT_FLASHING = -1;

export interface FlashReport {
  luminance: number;
  red: number;
  area: number;
  cellsOver: number;
  cells: number;
  where: string[];
  share: number;
}

const LINEAR = Float64Array.from({ length: 256 }, (_, value) => {
  const unit = value / 255;
  return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
});

interface State {
  frame: number;
  luminance: number;
  redness: number;
  isSaturatedRed: boolean;
  hue: { u: number; v: number } | null;
}

function stateOf(frame: number, r: number, g: number, b: number): State {
  const total = r + g + b;
  const x = 0.4124 * r + 0.3576 * g + 0.1805 * b;
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const z = 0.0193 * r + 0.1192 * g + 0.9505 * b;
  const scale = x + 15 * y + 3 * z;
  return {
    frame,
    luminance: y,
    redness: Math.max(0, r - g - b) * RED_SCALE,
    isSaturatedRed: total > 0 && r / total >= RED_SHARE,
    hue: total > 0 ? { u: (4 * x) / scale, v: (9 * y) / scale } : null,
  };
}

type Rule = (from: State, to: State) => number;

const byLuminance: Rule = (from, to) => {
  const change = to.luminance - from.luminance;
  return Math.abs(change) >= LUMINANCE_STEP && Math.min(from.luminance, to.luminance) < DARK_SIDE_BELOW ? Math.sign(change) : 0;
};

const byRedness: Rule = (from, to) => {
  const change = to.redness - from.redness;
  return (from.isSaturatedRed || to.isSaturatedRed) && Math.abs(change) > RED_STEP ? Math.sign(change) : 0;
};

const byHue: Rule = (from, to) => {
  if (!from.hue || !to.hue || from.isSaturatedRed === to.isSaturatedRed) return 0;
  const distance = Math.hypot(from.hue.u - to.hue.u, from.hue.v - to.hue.v);
  return distance > HUE_STEP ? (to.isSaturatedRed ? 1 : -1) : 0;
};

interface Transition {
  frame: number;
  direction: number;
}

function transitionsOf(states: readonly State[], rule: Rule): Transition[] {
  const transitions: Transition[] = [];
  let sinceLast = 0;
  let direction = 0;
  states.forEach((state, now) => {
    for (let before = sinceLast; before < now; before += 1) {
      const change = rule(states[before]!, state);
      if (change === 0 || change === direction) continue;
      transitions.push({ frame: state.frame, direction: change });
      direction = change;
      sinceLast = now;
      return;
    }
  });
  return transitions;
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

interface Colour {
  frame: number;
  rgb: readonly [number, number, number];
}

class Recording {
  private readonly pictures: ArrayLike<number>[] = [];
  private readonly judged = new Map<string, readonly Transition[][]>();

  constructor(private readonly toLinear: (value: number) => number) {}

  get length(): number {
    return this.pictures.length;
  }

  add(picture: ArrayLike<number>): void {
    this.pictures.push(picture);
  }

  transitionsAt(point: number): readonly Transition[][] {
    const colours = this.coloursAt(point);
    const history = colours.map(({ frame, rgb }) => `${frame}:${rgb.join()}`).join(" ");
    const known = this.judged.get(history);
    if (known) return known;
    const states = colours.map(({ frame, rgb: [r, g, b] }) => stateOf(frame, this.toLinear(r), this.toLinear(g), this.toLinear(b)));
    const transitions = [byLuminance, byRedness, byHue].map((rule) => transitionsOf(states, rule));
    this.judged.set(history, transitions);
    return transitions;
  }

  private coloursAt(point: number): Colour[] {
    const at = point * CHANNELS;
    const colours: Colour[] = [];
    this.pictures.forEach((picture, frame) => {
      const rgb = [picture[at]!, picture[at + 1]!, picture[at + 2]!] as const;
      const before = colours.at(-1)?.rgb;
      if (!before || rgb.some((value, channel) => value !== before[channel])) colours.push({ frame, rgb });
    });
    return colours;
  }
}

interface PixelFlash {
  point: number;
  start: number;
}

class FieldFlashes {
  private readonly flashes: Record<string, Map<number, PixelFlash[]>> = { [-1]: new Map(), [1]: new Map() };
  private readonly counted: AreaCount;
  private readonly fields: { left: number; top: number }[];
  private startingAt = new Int32Array(0);

  constructor(
    private readonly size: Size,
    private readonly field: Size,
    private readonly enough: number,
    private readonly framesPerSecond: number,
  ) {
    this.counted = new AreaCount(size);
    this.fields = positionsAlong(size.rows, field.rows).flatMap((top) => positionsAlong(size.columns, field.columns).map((left) => ({ left, top })));
  }

  add(point: number, transitions: readonly Transition[]): void {
    transitions.slice(1).forEach(({ frame, direction }, index) => {
      const start = transitions[index]!.frame;
      if (frame - start >= this.framesPerSecond) return;
      const ending = this.flashes[direction]!;
      if (!ending.has(frame)) ending.set(frame, []);
      ending.get(frame)!.push({ point, start });
    });
  }

  worst(): number {
    return Math.max(...Object.values(this.flashes).map((ending) => this.worstOf(ending)));
  }

  private worstOf(ending: ReadonlyMap<number, PixelFlash[]>): number {
    this.startingAt = new Int32Array(Math.max(0, ...ending.keys()) + 1);
    const together = Math.max(1, Math.round(this.framesPerSecond * CONCURRENT_SECONDS));
    const starts = new Int32Array(this.size.columns * this.size.rows);
    const seen = this.fields.map((): { start: number; end: number }[] => []);
    for (const frame of [...ending.keys()].sort((one, other) => one - other)) {
      starts.fill(NOT_FLASHING);
      for (let end = frame - together + 1; end <= frame; end += 1) for (const { point, start } of ending.get(end) ?? []) starts[point] = start;
      if (this.counted.fill((point) => starts[point] !== NOT_FLASHING) <= this.enough) continue;
      this.fields.forEach((place, index) => {
        if (this.counted.within(place.left, place.top, this.field) <= this.enough) return;
        const start = this.latestStart(place, starts);
        if (start >= (seen[index]!.at(-1)?.end ?? 0)) seen[index]!.push({ start, end: frame });
      });
    }
    return seen.reduce((worst, flashes) => Math.max(worst, this.mostInOneSecond(flashes)), 0);
  }

  private latestStart({ left, top }: { left: number; top: number }, starts: Int32Array): number {
    const startingAt = this.startingAt.fill(0);
    let latest = 0;
    for (let row = top; row < Math.min(this.size.rows, top + this.field.rows); row += 1) {
      for (let column = left; column < Math.min(this.size.columns, left + this.field.columns); column += 1) {
        const start = starts[row * this.size.columns + column]!;
        if (start === NOT_FLASHING) continue;
        startingAt[start]! += 1;
        latest = Math.max(latest, start);
      }
    }
    let found = startingAt[latest]!;
    while (found <= this.enough) found += startingAt[(latest -= 1)]!;
    return latest;
  }

  private mostInOneSecond(flashes: readonly { start: number; end: number }[]): number {
    return flashes.reduce((most, first, index) => Math.max(most, flashes.slice(index).filter(({ end }) => end - first.end < this.framesPerSecond).length), 0);
  }
}

interface Swings {
  light: number[];
  red: number[][];
}

function flashesTooFastAt(swings: readonly number[], frame: number, windowFrames: number): boolean {
  const recent = swings.filter((swing) => swing <= frame && frame - swing < windowFrames).length;
  return Math.ceil(recent / 2) > MAX_FLASHES_PER_SECOND;
}

export class FlashMeter {
  private readonly columns: number;
  private readonly rows: number;
  private readonly points: Size;
  private readonly pointStep: number;
  private readonly field: Size;
  private readonly enough: number;
  private readonly cellRecording = new Recording((value) => value);
  private readonly pointRecording = new Recording((value) => LINEAR[value]!);

  constructor(
    private readonly width: number,
    height: number,
    private readonly cellSize: number,
    private readonly framesPerSecond: number,
    private readonly windowWidth = width > height ? DESKTOP_WINDOW_WIDTH : PHONE_WINDOW_WIDTH,
  ) {
    this.columns = Math.floor(width / cellSize);
    this.rows = Math.floor(height / cellSize);
    this.pointStep = Math.max(1, Math.floor(width / POINTS_ACROSS));
    this.points = { columns: Math.ceil(width / this.pointStep), rows: Math.ceil(height / this.pointStep) };
    const scale = width / this.windowWidth / this.pointStep;
    this.field = { columns: Math.max(1, Math.round(VIEW_FIELD.width * scale)), rows: Math.max(1, Math.round(VIEW_FIELD.height * scale)) };
    this.enough = VIEW_FIELD.width * VIEW_FIELD.height * scale * scale * FLASHING_FIELD_SHARE;
  }

  add(pixels: ArrayLike<number>): void {
    this.cellRecording.add(this.averageCells(pixels));
    this.pointRecording.add(this.pickPoints(pixels));
  }

  private averageCells(pixels: ArrayLike<number>): Float32Array {
    const area = this.cellSize * this.cellSize;
    const cells = new Float32Array(this.columns * this.rows * CHANNELS);
    for (let y = 0; y < this.rows * this.cellSize; y += 1) {
      for (let x = 0; x < this.columns * this.cellSize; x += 1) {
        const from = (y * this.width + x) * 4;
        const to = (Math.floor(y / this.cellSize) * this.columns + Math.floor(x / this.cellSize)) * CHANNELS;
        for (let channel = 0; channel < CHANNELS; channel += 1) cells[to + channel]! += LINEAR[pixels[from + channel]!]! / area;
      }
    }
    return cells;
  }

  private pickPoints(pixels: ArrayLike<number>): Uint8Array {
    const { columns, rows } = this.points;
    const picked = new Uint8Array(columns * rows * CHANNELS);
    for (let point = 0; point < columns * rows; point += 1) {
      const from = (Math.floor(point / columns) * this.width + (point % columns)) * this.pointStep * 4;
      for (let channel = 0; channel < CHANNELS; channel += 1) picked[point * CHANNELS + channel] = pixels[from + channel]!;
    }
    return picked;
  }

  private worstByArea(): { light: number; red: number } {
    const fields = [byLuminance, byRedness, byHue].map(() => new FieldFlashes(this.points, this.field, this.enough, this.framesPerSecond));
    for (let point = 0; point < this.points.columns * this.points.rows; point += 1) {
      this.pointRecording.transitionsAt(point).forEach((transitions, rule) => fields[rule]!.add(point, transitions));
    }
    const [light, ...red] = fields.map((flashes) => flashes.worst());
    return { light: light!, red: Math.max(...red) };
  }

  private largestShare(cells: readonly Swings[], over: readonly number[]): number {
    const scale = this.width / this.windowWidth / this.cellSize;
    const field = { columns: Math.ceil(VIEW_FIELD.width * scale), rows: Math.ceil(VIEW_FIELD.height * scale) };
    const counted = new AreaCount({ columns: this.columns, rows: this.rows });
    let most = 0;
    for (let frame = 0; frame < this.cellRecording.length; frame += 1) {
      const fast = new Set(over.filter((cell) => [cells[cell]!.light, ...cells[cell]!.red].some((swings) => flashesTooFastAt(swings, frame, this.framesPerSecond))));
      if (counted.fill((cell) => fast.has(cell)) <= most) continue;
      for (let top = 0; top < this.rows; top += 1) for (let left = 0; left < this.columns; left += 1) most = Math.max(most, counted.within(left, top, field));
    }
    return Math.min(1, most / (VIEW_FIELD.width * VIEW_FIELD.height * scale * scale));
  }

  report(): FlashReport {
    const cells = Array.from({ length: this.columns * this.rows }, (_, cell): Swings => {
      const [light, ...red] = this.cellRecording.transitionsAt(cell).map((transitions) => transitions.map(({ frame }) => frame));
      return { light: light!, red };
    });
    const light = cells.map((swings) => worstInWindow(swings.light, this.framesPerSecond));
    const red = cells.map((swings) => Math.max(...swings.red.map((frames) => worstInWindow(frames, this.framesPerSecond))));
    const over = light.flatMap((count, cell) => (count > MAX_FLASHES_PER_SECOND || red[cell]! > MAX_FLASHES_PER_SECOND ? [cell] : []));
    const area = this.worstByArea();
    return {
      luminance: Math.max(area.light, ...light),
      red: Math.max(area.red, ...red),
      area: Math.max(area.light, area.red),
      cellsOver: over.length,
      cells: cells.length,
      share: this.largestShare(cells, over),
      where: over.slice(0, LISTED_CELLS).map((cell) => `${cell % this.columns},${Math.floor(cell / this.columns)}`),
    };
  }
}
