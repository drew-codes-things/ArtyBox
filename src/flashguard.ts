export const SAMPLE_GRID = { columns: 192, rows: 144 } as const;
export const CHANNELS_PER_POINT = 4;
const POINTS = SAMPLE_GRID.columns * SAMPLE_GRID.rows;

const MOST_FLASHES = 3;
const KEPT_CHANGES = MOST_FLASHES + 1;
const MOST_CHANGES = 2 * MOST_FLASHES;
const KEPT_SWINGS = MOST_CHANGES + 1;
const CLOCK_ROUNDING = 1e-6;
const WINDOW_SECONDS = 1 - CLOCK_ROUNDING;
const SPANS_SECONDS = [0, 0.1 - CLOCK_ROUNDING] as const;
const LIGHT_STEP = 0.1;
const RED_STEP = 20 / 320;
const RED_SHARE = 0.8;
const DARK_SIDE_BELOW = 0.8;
const VIEW_FIELD = { width: 341, height: 256 };
const LARGEST_CHANGING_SHARE = 0.25;
const LARGEST_SAMPLING_ERROR = 0.02;
const JUDGED_SHARES = [LARGEST_CHANGING_SHARE, LARGEST_CHANGING_SHARE - LARGEST_SAMPLING_ERROR] as const;
const LANDSCAPE_SCREEN_WIDTH = 1920;
const PORTRAIT_SCREEN_WIDTH = 390;
const POSITIONS_PER_FIELD = 16;
const NEVER = -Infinity;
const DARKER = -1;
const BRIGHTER = 1;
const OPAQUE = 255;

export interface ViewSize {
  width: number;
  height: number;
}

const LINEAR = Float32Array.from({ length: OPAQUE + 1 }, (_, value) => {
  const unit = value / OPAQUE;
  return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
});

type Reading = (r: number, g: number, b: number, opacity: number) => number;

interface Marks {
  points: Uint8Array;
  total: number;
}

const newMarks = (): Marks => ({ points: new Uint8Array(POINTS), total: 0 });

function lightOnBlack(r: number, g: number, b: number): number {
  return 0.2126 * LINEAR[r]! + 0.7152 * LINEAR[g]! + 0.0722 * LINEAR[b]!;
}

function lightOnWhite(r: number, g: number, b: number, opacity: number): number {
  const through = OPAQUE - opacity;
  return lightOnBlack(Math.min(OPAQUE, r + through), Math.min(OPAQUE, g + through), Math.min(OPAQUE, b + through));
}

function saturatedRed(r: number, g: number, b: number): number {
  const red = LINEAR[r]!;
  const green = LINEAR[g]!;
  const blue = LINEAR[b]!;
  const total = red + green + blue;
  return total > 0 && red / total >= RED_SHARE ? Math.max(0, red - green - blue) : 0;
}

interface Field {
  columns: number;
  rows: number;
  size: number;
  lefts: number[];
  tops: number[];
}

function positionsAlong(length: number, field: number): number[] {
  const last = Math.max(0, length - field);
  const stride = Math.max(1, Math.floor(field / POSITIONS_PER_FIELD));
  return [...Array.from({ length: Math.ceil(last / stride) }, (_, index) => index * stride), last];
}

function fieldFor({ width, height }: ViewSize): Field {
  const screenWidth = Math.max(width, width > height ? LANDSCAPE_SCREEN_WIDTH : PORTRAIT_SCREEN_WIDTH);
  const across = (VIEW_FIELD.width / screenWidth) * SAMPLE_GRID.columns;
  const down = ((VIEW_FIELD.height / screenWidth) * width * SAMPLE_GRID.rows) / height;
  const columns = Math.min(SAMPLE_GRID.columns, Math.max(1, Math.round(across)));
  const rows = Math.min(SAMPLE_GRID.rows, Math.max(1, Math.round(down)));
  return {
    columns,
    rows,
    size: across * down,
    lefts: positionsAlong(SAMPLE_GRID.columns, columns),
    tops: positionsAlong(SAMPLE_GRID.rows, rows),
  };
}

class MarkedArea {
  private readonly sums = new Uint16Array((SAMPLE_GRID.columns + 1) * (SAMPLE_GRID.rows + 1));

  constructor(private readonly field: Field) {}

  find({ points, total }: Marks, share: number, over: Uint8Array): boolean {
    over.fill(0);
    const { lefts, tops, size } = this.field;
    const enough = size * share;
    if (total <= enough) return false;
    this.addUp(points);
    let at = 0;
    for (const top of tops) {
      for (const left of lefts) {
        over[at] = this.within(left, top) > enough ? 1 : 0;
        at += 1;
      }
    }
    return over.includes(1);
  }

  private addUp(points: Uint8Array): void {
    const width = SAMPLE_GRID.columns + 1;
    for (let row = 0; row < SAMPLE_GRID.rows; row += 1) {
      let inRow = 0;
      for (let column = 0; column < SAMPLE_GRID.columns; column += 1) {
        inRow += points[row * SAMPLE_GRID.columns + column]!;
        this.sums[(row + 1) * width + column + 1] = this.sums[row * width + column + 1]! + inRow;
      }
    }
  }

  private within(left: number, top: number): number {
    const width = SAMPLE_GRID.columns + 1;
    const right = left + this.field.columns;
    const bottom = (top + this.field.rows) * width;
    return this.sums[bottom + right]! - this.sums[top * width + right]! - this.sums[bottom + left]! + this.sums[top * width + left]!;
  }
}

class ChangesOneWay {
  readonly changing: Uint8Array;
  private readonly times: Float64Array;
  private readonly goingOn: Uint8Array;

  constructor(private readonly fields: number, before?: ChangesOneWay) {
    this.times = new Float64Array(fields * KEPT_CHANGES).fill(NEVER);
    this.goingOn = new Uint8Array(fields);
    this.changing = new Uint8Array(fields);
    if (before) this.startFromBusiest(before.times);
  }

  startsIn(field: number): boolean {
    return this.changing[field]! > this.goingOn[field]!;
  }

  isOverLimitIn(field: number, now: number): boolean {
    const deciding = this.startsIn(field) ? MOST_FLASHES - 1 : MOST_FLASHES;
    return now - this.times[field * KEPT_CHANGES + deciding]! < WINDOW_SECONDS;
  }

  accept(now: number): void {
    for (let field = 0; field < this.fields; field += 1) {
      if (!this.startsIn(field)) continue;
      const first = field * KEPT_CHANGES;
      this.times.copyWithin(first + 1, first, first + MOST_FLASHES);
      this.times[first] = now;
    }
    this.goingOn.set(this.changing);
  }

  private startFromBusiest(times: Float64Array): void {
    const latest = new Float64Array(KEPT_CHANGES).fill(NEVER);
    times.forEach((time, at) => {
      latest[at % KEPT_CHANGES] = Math.max(latest[at % KEPT_CHANGES]!, time);
    });
    for (let field = 0; field < this.fields; field += 1) this.times.set(latest, field * KEPT_CHANGES);
  }
}

class AreaChanges {
  private readonly darker: ChangesOneWay;
  private readonly brighter: ChangesOneWay;

  constructor(private readonly fields: number, private readonly share: number, before?: AreaChanges) {
    this.darker = new ChangesOneWay(fields, before?.darker);
    this.brighter = new ChangesOneWay(fields, before?.brighter);
  }

  propose(area: MarkedArea, darkerPoints: Marks, brighterPoints: Marks, now: number): boolean {
    const { darker, brighter } = this;
    const isDarkening = area.find(darkerPoints, this.share, darker.changing);
    const isBrightening = area.find(brighterPoints, this.share, brighter.changing);
    if (!isDarkening && !isBrightening) return true;
    for (let field = 0; field < this.fields; field += 1) {
      const isChange = darker.startsIn(field) || brighter.startsIn(field);
      if (isChange && darker.isOverLimitIn(field, now) && brighter.isOverLimitIn(field, now)) return false;
    }
    return true;
  }

  accept(now: number): void {
    this.darker.accept(now);
    this.brighter.accept(now);
  }
}

class Meter {
  private readonly lows = new Float32Array(POINTS).fill(NaN);
  private readonly highs = new Float32Array(POINTS).fill(NaN);
  private readonly directions = new Int8Array(POINTS);
  private readonly nextLows = new Float32Array(POINTS);
  private readonly nextHighs = new Float32Array(POINTS);
  private readonly nextDirections = new Int8Array(POINTS);
  private readonly turning = new Uint8Array(POINTS);
  private readonly turnedAt = [new Float64Array(POINTS).fill(NEVER), new Float64Array(POINTS).fill(NEVER)];
  private readonly swings = new Float64Array(POINTS * KEPT_SWINGS).fill(NEVER);
  private readonly marks = [newMarks(), newMarks()];
  private area!: MarkedArea;
  private fast!: Uint8Array;
  private changes: AreaChanges[][] = [];
  private lastTurn = NEVER;
  private isTurning = false;

  constructor(
    private readonly reading: Reading,
    private readonly step: number,
    private readonly darkSideBelow: number,
  ) {}

  setField(field: Field): void {
    const fields = field.lefts.length * field.tops.length;
    this.area = new MarkedArea(field);
    this.fast = new Uint8Array(fields);
    this.changes = SPANS_SECONDS.map((_, span) => JUDGED_SHARES.map((share, index) => new AreaChanges(fields, share, this.changes[span]?.[index])));
  }

  propose(frame: Uint8Array, now: number): boolean {
    this.follow(frame);
    return this.areasStaySafe(now) && this.pointsStaySafe(now);
  }

  stayStill(now: number): void {
    this.nextLows.set(this.lows);
    this.nextHighs.set(this.highs);
    this.nextDirections.set(this.directions);
    this.turning.fill(0);
    this.isTurning = false;
    this.areasStaySafe(now);
  }

  accept(now: number): void {
    this.lows.set(this.nextLows);
    this.highs.set(this.nextHighs);
    this.directions.set(this.nextDirections);
    if (this.isTurning) this.noteTurns(now);
    for (const changes of this.changes.flat()) changes.accept(now);
  }

  private noteTurns(now: number): void {
    const { turning, directions, swings } = this;
    const [darker, brighter] = this.turnedAt as [Float64Array, Float64Array];
    this.lastTurn = now;
    for (let point = 0; point < POINTS; point += 1) {
      if (turning[point] === 0) continue;
      (directions[point]! > 0 ? brighter : darker)[point] = now;
      const first = point * KEPT_SWINGS;
      for (let at = first + MOST_CHANGES; at > first; at -= 1) swings[at] = swings[at - 1]!;
      swings[first] = now;
    }
  }

  private follow(frame: Uint8Array): void {
    const { reading, step, darkSideBelow, lows, highs, directions, nextLows, nextHighs, nextDirections, turning } = this;
    let isTurning = false;
    for (let point = 0; point < POINTS; point += 1) {
      const at = point * CHANNELS_PER_POINT;
      const value = reading(frame[at]!, frame[at + 1]!, frame[at + 2]!, frame[at + 3]!);
      const low = lows[point]!;
      const high = highs[point]!;
      const direction = directions[point]!;
      const isFirst = low !== low;
      const falls = direction !== DARKER && high - value >= step;
      const rises = direction !== BRIGHTER && value - low >= step;
      const fallsIntoTheDark = direction === DARKER && low >= darkSideBelow && value < darkSideBelow;
      const counts = fallsIntoTheDark || (falls && value < darkSideBelow) || (rises && low < darkSideBelow);
      nextLows[point] = isFirst || falls || value < low ? value : low;
      nextHighs[point] = isFirst || rises || value > high ? value : high;
      nextDirections[point] = falls ? DARKER : rises ? BRIGHTER : direction;
      turning[point] = counts ? 1 : 0;
      if (counts) isTurning = true;
    }
    this.isTurning = isTurning;
  }

  private areasStaySafe(now: number): boolean {
    return SPANS_SECONDS.flatMap((span, index) => {
      this.marks.forEach((marks, way) => this.markTurned(marks, way, now, span));
      return this.changes[index]!.map((changes) => changes.propose(this.area, this.marks[0]!, this.marks[1]!, now));
    }).every(Boolean);
  }

  private markTurned(marks: Marks, way: number, now: number, span: number): void {
    marks.total = 0;
    if (!this.isTurning && now - this.lastTurn >= span) return;
    const { points } = marks;
    const { turning, nextDirections } = this;
    const turnedAt = this.turnedAt[way]!;
    const direction = way === 0 ? DARKER : BRIGHTER;
    let total = 0;
    for (let point = 0; point < POINTS; point += 1) {
      const isMarked = (turning[point] === 1 && nextDirections[point] === direction) || now - turnedAt[point]! < span ? 1 : 0;
      points[point] = isMarked;
      total += isMarked;
    }
    marks.total = total;
  }

  private pointsStaySafe(now: number): boolean {
    if (!this.isTurning) return true;
    const marks = this.marks[0]!;
    const { swings, turning } = this;
    marks.total = 0;
    for (let point = 0; point < POINTS; point += 1) {
      const isFast = now - swings[(point + 1) * KEPT_SWINGS - 1 - turning[point]!]! < WINDOW_SECONDS ? 1 : 0;
      marks.points[point] = isFast;
      marks.total += isFast;
    }
    return !this.area.find(marks, LARGEST_CHANGING_SHARE, this.fast);
  }
}

export class FlashGuard {
  private readonly meters = [
    new Meter(lightOnBlack, LIGHT_STEP, DARK_SIDE_BELOW),
    new Meter(lightOnWhite, LIGHT_STEP, DARK_SIDE_BELOW),
    new Meter(saturatedRed, RED_STEP, Infinity),
  ];
  private fieldKey = "";
  private clock = NEVER;

  admits(frame: Uint8Array, view: ViewSize, seconds: number): boolean {
    this.prepare(view, seconds);
    const isSafe = this.meters.map((meter) => meter.propose(frame, this.clock)).every(Boolean);
    if (!isSafe) for (const meter of this.meters) meter.stayStill(this.clock);
    for (const meter of this.meters) meter.accept(this.clock);
    return isSafe;
  }

  record(frame: Uint8Array, view: ViewSize, seconds: number): void {
    this.prepare(view, seconds);
    for (const meter of this.meters) {
      meter.propose(frame, this.clock);
      meter.accept(this.clock);
    }
  }

  private prepare(view: ViewSize, seconds: number): void {
    this.clock = Math.max(this.clock, seconds);
    const field = fieldFor(view);
    const key = [field.columns, field.rows, field.size].join();
    if (key === this.fieldKey) return;
    this.fieldKey = key;
    for (const meter of this.meters) meter.setField(field);
  }
}
