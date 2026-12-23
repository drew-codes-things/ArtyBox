export const SAMPLE_GRID = { columns: 192, rows: 144 } as const;
export const CHANNELS_PER_POINT = 4;
const POINTS = SAMPLE_GRID.columns * SAMPLE_GRID.rows;
const SUM_COLUMNS = SAMPLE_GRID.columns + 1;

const MOST_FLASHES = 3;
const MOST_CHANGES = 2 * MOST_FLASHES;
const KEPT_SWINGS = MOST_CHANGES + 1;
const BLOCK = { columns: 6, rows: 8 } as const;
const POINTS_PER_BLOCK = BLOCK.columns * BLOCK.rows;
const BLOCKS = POINTS / POINTS_PER_BLOCK;
const CLOCK_ROUNDING = 1e-6;
const WINDOW_SECONDS = 1 - CLOCK_ROUNDING;
const TOGETHER_SECONDS = 0.1 - CLOCK_ROUNDING;
const LIGHT_STEP = 0.1;
const DARK_SIDE_BELOW = 0.8;
const RED_STEP = 20 / 320;
const RED_SHARE = 0.8;
const HUE_STEP = 0.2;
const VIEW_FIELD = { width: 341, height: 256 };
const LARGEST_CHANGING_SHARE = 0.25;
const LARGEST_SAMPLING_ERROR = 0.02;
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

interface ChangedPoints {
  points: Uint32Array;
  count: number;
}

interface Follower {
  readonly turns: Int8Array;
  propose(colours: Colours, changed: ChangedPoints): boolean;
  accept(changed: ChangedPoints): void;
}

class Colours {
  readonly red = new Float32Array(POINTS);
  readonly green = new Float32Array(POINTS);
  readonly blue = new Float32Array(POINTS);

  averageOf(points: Colours): void {
    for (const channel of ["red", "green", "blue"] as const) {
      const [from, to] = [points[channel], this[channel]];
      to.fill(0, 0, BLOCKS);
      for (let point = 0; point < POINTS; point += 1) to[BLOCK_OF[point]!]! += from[point]! / POINTS_PER_BLOCK;
    }
  }
}

const BLOCK_OF = Uint16Array.from({ length: POINTS }, (_, point) => {
  const row = Math.floor(point / SAMPLE_GRID.columns / BLOCK.rows);
  return (row * SAMPLE_GRID.columns + (point % SAMPLE_GRID.columns)) / BLOCK.columns;
});
const ALL_BLOCKS: ChangedPoints = { points: Uint32Array.from({ length: BLOCKS }, (_, block) => block), count: BLOCKS };

class Kept {
  readonly next: Float32Array;
  readonly now: Float32Array;

  constructor(start: number) {
    this.next = new Float32Array(POINTS).fill(start);
    this.now = new Float32Array(POINTS).fill(start);
  }
}

const newLows = (): Kept => new Kept(Infinity);
const newHighs = (): Kept => new Kept(-Infinity);

function acceptAll(kept: readonly Kept[], { points, count }: ChangedPoints): void {
  for (const { next, now } of kept) {
    for (let index = 0; index < count; index += 1) now[points[index]!] = next[points[index]!]!;
  }
}

class LightFollower implements Follower {
  readonly turns = new Int8Array(POINTS);
  private readonly low = newLows();
  private readonly high = newHighs();
  private readonly direction = new Kept(0);

  propose({ red, green, blue }: Colours, { points, count }: ChangedPoints): boolean {
    const { low, high, direction, turns } = this;
    let hasTurned = false;
    turns.fill(0);
    for (let index = 0; index < count; index += 1) {
      const point = points[index]!;
      const light = 0.2126 * red[point]! + 0.7152 * green[point]! + 0.0722 * blue[point]!;
      const lowest = low.now[point]!;
      const highest = high.now[point]!;
      const heading = direction.now[point]!;
      const falls = heading !== DARKER && highest - light >= LIGHT_STEP;
      const rises = heading !== BRIGHTER && light - lowest >= LIGHT_STEP;
      const isDark = light < DARK_SIDE_BELOW;
      const fallsIntoTheDark = heading === DARKER && lowest >= DARK_SIDE_BELOW && isDark;
      low.next[point] = falls || light < lowest ? light : lowest;
      high.next[point] = rises || light > highest ? light : highest;
      direction.next[point] = falls ? DARKER : rises ? BRIGHTER : heading;
      turns[point] = fallsIntoTheDark || (falls && isDark) ? DARKER : rises && lowest < DARK_SIDE_BELOW ? BRIGHTER : 0;
      if (turns[point] !== 0) hasTurned = true;
    }
    return hasTurned;
  }

  accept(changed: ChangedPoints): void {
    acceptAll([this.low, this.high, this.direction], changed);
  }
}

class RedAmountFollower implements Follower {
  readonly turns = new Int8Array(POINTS);
  private readonly low = newLows();
  private readonly high = newHighs();
  private readonly saturatedLow = newLows();
  private readonly saturatedHigh = newHighs();
  private readonly direction = new Kept(0);

  propose(colours: Colours, { points, count }: ChangedPoints): boolean {
    const { low, high, saturatedLow, saturatedHigh, direction, turns } = this;
    let hasTurned = false;
    turns.fill(0);
    for (let index = 0; index < count; index += 1) {
      const point = points[index]!;
      const red = colours.red[point]!;
      const others = colours.green[point]! + colours.blue[point]!;
      const amount = Math.max(0, red - others);
      const isSaturated = red > 0 && red >= RED_SHARE * (red + others);
      const heading = direction.now[point]!;
      const falls = heading !== DARKER && (isSaturated ? high : saturatedHigh).now[point]! - amount >= RED_STEP;
      const rises = heading !== BRIGHTER && amount - (isSaturated ? low : saturatedLow).now[point]! >= RED_STEP;
      low.next[point] = Math.min(amount, falls ? Infinity : low.now[point]!);
      high.next[point] = Math.max(amount, rises ? -Infinity : high.now[point]!);
      saturatedLow.next[point] = Math.min(isSaturated ? amount : Infinity, falls ? Infinity : saturatedLow.now[point]!);
      saturatedHigh.next[point] = Math.max(isSaturated ? amount : -Infinity, rises ? -Infinity : saturatedHigh.now[point]!);
      const turn = falls ? DARKER : rises ? BRIGHTER : 0;
      direction.next[point] = turn || heading;
      turns[point] = turn;
      if (turn !== 0) hasTurned = true;
    }
    return hasTurned;
  }

  accept(changed: ChangedPoints): void {
    acceptAll([this.low, this.high, this.saturatedLow, this.saturatedHigh, this.direction], changed);
  }
}

class HueRange {
  readonly kept = [newLows(), newHighs(), newLows(), newHighs()] as const;

  isFarFrom(point: number, u: number, v: number): boolean {
    const [lowU, highU, lowV, highV] = this.kept;
    if (lowU.now[point] === Infinity) return false;
    return Math.hypot(Math.max(u - lowU.now[point]!, highU.now[point]! - u), Math.max(v - lowV.now[point]!, highV.now[point]! - v)) > HUE_STEP;
  }

  keep(point: number): void {
    for (const { next, now } of this.kept) next[point] = now[point]!;
  }

  extend(point: number, u: number, v: number, startsAnew: boolean): void {
    const [lowU, highU, lowV, highV] = this.kept;
    lowU.next[point] = startsAnew ? u : Math.min(u, lowU.now[point]!);
    highU.next[point] = startsAnew ? u : Math.max(u, highU.now[point]!);
    lowV.next[point] = startsAnew ? v : Math.min(v, lowV.now[point]!);
    highV.next[point] = startsAnew ? v : Math.max(v, highV.now[point]!);
  }
}

class RedHueFollower implements Follower {
  readonly turns = new Int8Array(POINTS);
  private readonly saturated = new HueRange();
  private readonly others = new HueRange();
  private readonly direction = new Kept(0);

  propose(colours: Colours, { points, count }: ChangedPoints): boolean {
    const { saturated, others, direction, turns } = this;
    let hasTurned = false;
    turns.fill(0);
    for (let index = 0; index < count; index += 1) {
      const point = points[index]!;
      const red = colours.red[point]!;
      const green = colours.green[point]!;
      const blue = colours.blue[point]!;
      const total = red + green + blue;
      const heading = direction.now[point]!;
      direction.next[point] = heading;
      saturated.keep(point);
      others.keep(point);
      if (total === 0) continue;
      const x = 0.4124 * red + 0.3576 * green + 0.1805 * blue;
      const y = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      const z = 0.0193 * red + 0.1192 * green + 0.9505 * blue;
      const scale = x + 15 * y + 3 * z;
      const u = (4 * x) / scale;
      const v = (9 * y) / scale;
      const isSaturated = red >= RED_SHARE * total;
      const [own, opposite] = isSaturated ? [saturated, others] : [others, saturated];
      const turn = isSaturated ? BRIGHTER : DARKER;
      const turnsHere = heading !== turn && opposite.isFarFrom(point, u, v);
      own.extend(point, u, v, turnsHere);
      if (!turnsHere) continue;
      direction.next[point] = turn;
      turns[point] = turn;
      hasTurned = true;
    }
    return hasTurned;
  }

  accept(changed: ChangedPoints): void {
    acceptAll([...this.saturated.kept, ...this.others.kept, this.direction], changed);
  }
}

interface Field {
  columns: number;
  rows: number;
  size: number;
  corners: Int32Array;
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
    corners: Int32Array.from(positionsAlong(SAMPLE_GRID.rows, rows).flatMap((top) => positionsAlong(SAMPLE_GRID.columns, columns).map((left) => top * SUM_COLUMNS + left))),
  };
}

class BlockFollower implements Follower {
  readonly turns = new Int8Array(POINTS);

  constructor(private readonly blocks: Follower) {}

  propose(averages: Colours): boolean {
    if (!this.blocks.propose(averages, ALL_BLOCKS)) return false;
    for (let point = 0; point < POINTS; point += 1) this.turns[point] = this.blocks.turns[BLOCK_OF[point]!]!;
    return true;
  }

  accept(): void {
    this.blocks.accept(ALL_BLOCKS);
  }
}

class MarkedArea {
  private readonly sums = new Uint16Array(SUM_COLUMNS * (SAMPLE_GRID.rows + 1));
  private readonly down: number;

  constructor(private readonly field: Field) {
    this.down = field.rows * SUM_COLUMNS;
  }

  addUp(values: Int32Array, atLeast: number, fromRow = 0, toRow: number = SAMPLE_GRID.rows): number {
    const { sums } = this;
    sums.fill(0, fromRow * SUM_COLUMNS, (fromRow + 1) * SUM_COLUMNS);
    for (let row = fromRow; row < toRow; row += 1) {
      const from = row * SAMPLE_GRID.columns;
      const above = row * SUM_COLUMNS + 1;
      let inRow = 0;
      for (let column = 0; column < SAMPLE_GRID.columns; column += 1) {
        inRow += values[from + column]! >= atLeast ? 1 : 0;
        sums[above + SUM_COLUMNS + column] = sums[above + column]! + inRow;
      }
    }
    return sums[toRow * SUM_COLUMNS + SAMPLE_GRID.columns]!;
  }

  within(corner: number): number {
    const { sums, down } = this;
    const right = this.field.columns;
    return sums[corner + down + right]! - sums[corner + right]! - sums[corner + down]! + sums[corner]!;
  }
}

class Timeline {
  private times: number[] = [];
  private firstTurn = 1;

  get next(): number {
    return this.firstTurn + this.times.length;
  }

  get oldest(): number {
    return this.firstTurn;
  }

  firstWithin(seconds: number, now: number): number {
    let turn = this.next;
    while (turn > this.firstTurn && now - this.times[turn - 1 - this.firstTurn]! < seconds) turn -= 1;
    return turn;
  }

  add(now: number): void {
    const forgotten = this.firstWithin(WINDOW_SECONDS, now) - this.firstTurn;
    this.times.splice(0, forgotten);
    this.firstTurn += forgotten;
    this.times.push(now);
  }
}

class FlashesInARow {
  private readonly opened = new Int32Array(POINTS);
  private readonly closed = new Int32Array(POINTS);
  private readonly together = new Int32Array(POINTS);
  private readonly closing = new Int32Array(POINTS);
  private field!: Field;
  private area!: MarkedArea;
  private starts!: Int32Array;
  private remaining!: Int32Array;
  private latest: Int32Array = new Int32Array(0);
  private proposed = this.latest;
  private readonly turnsAt = new Map<number, Int32Array>();

  constructor(
    private readonly way: number,
    private readonly timeline: Timeline,
    private readonly share: number,
  ) {}

  setField(field: Field): void {
    const size = field.corners.length * MOST_FLASHES;
    const refitted = new Map<Int32Array, Int32Array>();
    const refit = (turns: Int32Array): Int32Array => {
      const known = refitted.get(turns) ?? fromBusiest(turns, size);
      refitted.set(turns, known);
      return known;
    };
    for (const [turn, turns] of this.turnsAt) this.turnsAt.set(turn, refit(turns));
    this.latest = refit(this.latest);
    this.field = field;
    this.area = new MarkedArea(field);
    this.remaining = new Int32Array(field.corners.length);
    this.starts = new Int32Array(field.corners.length);
  }

  propose(turns: Int8Array, lastTurn: Int32Array, counted: Uint8Array, now: number): boolean {
    this.proposed = this.latest;
    const oldest = this.timeline.firstWithin(WINDOW_SECONDS, now);
    if (!this.gather(turns, lastTurn, counted, oldest, this.timeline.firstWithin(TOGETHER_SECONDS, now))) return true;
    this.proposed = this.latest.slice();
    this.findStarts(oldest);
    return this.addFlashes(oldest);
  }

  accept(turns: Int8Array, lastTurn: Int32Array): void {
    const turn = this.timeline.next;
    for (let point = 0; point < POINTS; point += 1) {
      if (turns[point] !== this.way) continue;
      this.opened[point] = lastTurn[point]!;
      this.closed[point] = turn;
    }
    this.latest = this.proposed;
    this.turnsAt.set(turn, this.latest);
    for (const old of this.turnsAt.keys()) {
      if (old >= this.timeline.oldest) break;
      this.turnsAt.delete(old);
    }
  }

  private gather(turns: Int8Array, lastTurn: Int32Array, counted: Uint8Array, oldest: number, oldestTogether: number): boolean {
    const { way, closing, opened, closed, together } = this;
    let total = 0;
    let closesNow = false;
    for (let point = 0; point < POINTS; point += 1) {
      const isClosing = turns[point] === way;
      const start = counted[point] === 0 ? 0 : isClosing ? lastTurn[point]! : closed[point]! >= oldestTogether ? opened[point]! : 0;
      together[point] = start >= oldest ? start : 0;
      closing[point] = isClosing && start >= oldest ? 1 : 0;
      if (start < oldest) continue;
      total += 1;
      if (isClosing) closesNow = true;
    }
    return closesNow && total > this.enough();
  }

  private findStarts(oldest: number): void {
    const { area, remaining, starts } = this;
    for (let position = 0; position < remaining.length; position += 1) remaining[position] = position;
    starts.fill(0);
    area.addUp(this.closing, 1);
    const closing = this.putFirst(0, remaining.length, 0);
    this.addUpAround(0, closing, oldest);
    this.narrow(0, this.putFirst(0, closing, this.enough()), oldest, this.timeline.next);
  }

  private narrow(from: number, to: number, reached: number, missed: number): void {
    const { remaining, starts } = this;
    if (from === to) return;
    if (missed - reached === 1) {
      for (let index = from; index < to; index += 1) starts[remaining[index]!] = reached;
      return;
    }
    const middle = (reached + missed) >> 1;
    this.addUpAround(from, to, middle);
    const split = this.putFirst(from, to, this.enough());
    this.narrow(from, split, middle, missed);
    this.narrow(split, to, reached, middle);
  }

  private addUpAround(from: number, to: number, start: number): void {
    const { area, field, remaining } = this;
    let first = Infinity;
    let last = 0;
    for (let index = from; index < to; index += 1) {
      const corner = field.corners[remaining[index]!]!;
      first = Math.min(first, corner);
      last = Math.max(last, corner);
    }
    if (from < to) area.addUp(this.together, start, Math.floor(first / SUM_COLUMNS), Math.floor(last / SUM_COLUMNS) + field.rows);
  }

  private putFirst(from: number, to: number, enough: number): number {
    const { area, field, remaining } = this;
    let split = from;
    for (let index = from; index < to; index += 1) {
      const position = remaining[index]!;
      if (area.within(field.corners[position]!) <= enough) continue;
      remaining[index] = remaining[split]!;
      remaining[split] = position;
      split += 1;
    }
    return split;
  }

  private addFlashes(oldest: number): boolean {
    const { latest, proposed, starts } = this;
    const turn = this.timeline.next;
    let isSafe = true;
    for (let position = 0; position < starts.length; position += 1) {
      if (starts[position] === 0) continue;
      const at = position * MOST_FLASHES;
      const before = this.turnsAt.get(starts[position]!)!;
      if (before[at + MOST_FLASHES - 1]! >= oldest) isSafe = false;
      proposed[at] = turn;
      for (let flash = 1; flash < MOST_FLASHES; flash += 1) proposed[at + flash] = Math.max(latest[at + flash]!, before[at + flash - 1]!);
    }
    return isSafe;
  }

  private enough(): number {
    return this.field.size * this.share;
  }
}

function fromBusiest(turns: Int32Array, size: number): Int32Array {
  const latest = new Int32Array(MOST_FLASHES);
  turns.forEach((turn, at) => {
    latest[at % MOST_FLASHES] = Math.max(latest[at % MOST_FLASHES]!, turn);
  });
  return Int32Array.from({ length: size }, (_, at) => latest[at % MOST_FLASHES]!);
}

class Meter {
  private readonly lastTurn = new Int32Array(POINTS);
  private readonly swings = new Float64Array(POINTS * KEPT_SWINGS).fill(NEVER);
  private readonly fast = new Int32Array(POINTS);
  private readonly counted = new Uint8Array(POINTS).fill(1);
  private readonly timeline = new Timeline();
  private readonly flashes: FlashesInARow[];
  private field!: Field;
  private area!: MarkedArea;
  private hasTurned = false;

  constructor(
    private readonly follower: Follower,
    share: number,
    private readonly within: Meter | null = null,
  ) {
    this.flashes = [DARKER, BRIGHTER].map((way) => new FlashesInARow(way, this.timeline, share));
  }

  setField(field: Field): void {
    this.field = field;
    this.area = new MarkedArea(field);
    for (const flashes of this.flashes) flashes.setField(field);
  }

  propose(colours: Colours, changed: ChangedPoints, now: number): boolean {
    this.hasTurned = this.follower.propose(colours, changed);
    if (!this.hasTurned) return true;
    this.within?.markFlashing(this.counted, now);
    return this.flashes.map((flashes) => flashes.propose(this.follower.turns, this.lastTurn, this.counted, now)).every(Boolean) && this.pointsStaySafe(now);
  }

  accept(changed: ChangedPoints, now: number): void {
    this.follower.accept(changed);
    if (!this.hasTurned) return;
    const { turns } = this.follower;
    for (const flashes of this.flashes) flashes.accept(turns, this.lastTurn);
    this.noteTurns(turns, now);
    this.timeline.add(now);
  }

  private markFlashing(points: Uint8Array, now: number): void {
    const { swings, hasTurned } = this;
    const { turns } = this.follower;
    for (let point = 0; point < POINTS; point += 1) {
      const turnBefore = hasTurned && turns[point] !== 0 ? point : point + POINTS;
      points[point] = now - swings[turnBefore]! < WINDOW_SECONDS ? 1 : 0;
    }
  }

  private noteTurns(turns: Int8Array, now: number): void {
    const { swings, lastTurn } = this;
    const turn = this.timeline.next;
    for (let point = 0; point < POINTS; point += 1) {
      if (turns[point] === 0) continue;
      lastTurn[point] = turn;
      for (let at = point + MOST_CHANGES * POINTS; at > point; at -= POINTS) swings[at] = swings[at - POINTS]!;
      swings[point] = now;
    }
  }

  private pointsStaySafe(now: number): boolean {
    const { swings, fast, counted } = this;
    const { turns } = this.follower;
    for (let point = 0; point < POINTS; point += 1) {
      const deciding = turns[point] === 0 ? MOST_CHANGES : MOST_CHANGES - 1;
      fast[point] = now - swings[point + deciding * POINTS]! < WINDOW_SECONDS ? counted[point]! : 0;
    }
    const enough = this.field.size * LARGEST_CHANGING_SHARE;
    if (this.area.addUp(fast, 1) <= enough) return true;
    return !this.field.corners.some((corner) => this.area.within(corner) > enough);
  }
}

const newFollowers = (): Follower[] => [new LightFollower(), new RedAmountFollower(), new RedHueFollower()];

class Look {
  readonly colours = new Colours();
  private readonly averages = new Colours();
  private readonly points = newFollowers().map((follower) => new Meter(follower, LARGEST_CHANGING_SHARE - LARGEST_SAMPLING_ERROR));
  private readonly blocks = newFollowers().map((follower, rule) => new Meter(new BlockFollower(follower), LARGEST_CHANGING_SHARE, this.points[rule]));

  setField(field: Field): void {
    for (const meter of [...this.points, ...this.blocks]) meter.setField(field);
  }

  propose(changed: ChangedPoints, now: number): boolean {
    this.averages.averageOf(this.colours);
    const pointsAreSafe = this.points.map((meter) => meter.propose(this.colours, changed, now));
    const blocksAreSafe = this.blocks.map((meter) => meter.propose(this.averages, changed, now));
    return [...pointsAreSafe, ...blocksAreSafe].every(Boolean);
  }

  accept(changed: ChangedPoints, now: number): void {
    for (const meter of [...this.points, ...this.blocks]) meter.accept(changed, now);
  }
}

function isSeeThrough(frame: Uint8Array): boolean {
  for (let at = CHANNELS_PER_POINT - 1; at < frame.length; at += CHANNELS_PER_POINT) if (frame[at] !== OPAQUE) return true;
  return false;
}

function readColours(frame: Uint8Array, { red, green, blue }: Colours, backdrop: 0 | 1): void {
  for (let point = 0; point < POINTS; point += 1) {
    const at = point * CHANNELS_PER_POINT;
    const through = backdrop * (OPAQUE - frame[at + CHANNELS_PER_POINT - 1]!);
    red[point] = LINEAR[Math.min(OPAQUE, frame[at]! + through)]!;
    green[point] = LINEAR[Math.min(OPAQUE, frame[at + 1]! + through)]!;
    blue[point] = LINEAR[Math.min(OPAQUE, frame[at + 2]! + through)]!;
  }
}

function copyOf<T>(original: T, copies = new Map<unknown, unknown>()): T {
  if (typeof original !== "object" || original === null) return original;
  const known = copies.get(original);
  if (known) return known as T;
  const keep = <Copy>(copy: Copy): Copy => {
    copies.set(original, copy);
    return copy;
  };
  if (ArrayBuffer.isView(original)) return keep(structuredClone(original));
  if (original instanceof Map) {
    const copy = keep(new Map<unknown, unknown>());
    for (const [key, value] of original) copy.set(key, copyOf(value, copies));
    return copy as T;
  }
  const copy = keep(Array.isArray(original) ? [] : Object.create(Object.getPrototypeOf(original))) as Record<string, unknown>;
  for (const [key, value] of Object.entries(original)) copy[key] = copyOf(value, copies);
  return copy as T;
}

export class FlashGuard {
  private readonly overBlack = new Look();
  private overWhite: Look | null = null;
  private readonly shown = new Uint32Array(POINTS);
  private readonly changed: ChangedPoints = { points: new Uint32Array(POINTS), count: 0 };
  private hasShown = false;
  private viewKey = "";
  private clock = NEVER;

  admits(frame: Uint8Array, view: ViewSize, seconds: number): boolean {
    const isSafe = this.propose(frame, view, seconds);
    if (isSafe) this.accept(frame);
    return isSafe;
  }

  record(frame: Uint8Array, view: ViewSize, seconds: number): void {
    this.propose(frame, view, seconds);
    this.accept(frame);
  }

  private propose(frame: Uint8Array, view: ViewSize, seconds: number): boolean {
    this.prepare(view, seconds);
    this.findChanged(frame);
    if (this.changed.count === 0) return true;
    if (!this.overWhite && isSeeThrough(frame)) this.overWhite = copyOf(this.overBlack);
    readColours(frame, this.overBlack.colours, 0);
    if (this.overWhite) readColours(frame, this.overWhite.colours, 1);
    return this.looks().map((look) => look.propose(this.changed, this.clock)).every(Boolean);
  }

  private accept(frame: Uint8Array): void {
    if (this.changed.count === 0) return;
    for (const look of this.looks()) look.accept(this.changed, this.clock);
    this.shown.set(new Uint32Array(frame.buffer, frame.byteOffset, POINTS));
    this.hasShown = true;
  }

  private findChanged(frame: Uint8Array): void {
    const { shown, changed, hasShown } = this;
    const pixels = new Uint32Array(frame.buffer, frame.byteOffset, POINTS);
    changed.count = 0;
    for (let point = 0; point < POINTS; point += 1) {
      if (hasShown && pixels[point] === shown[point]) continue;
      changed.points[changed.count] = point;
      changed.count += 1;
    }
  }

  private looks(): Look[] {
    return this.overWhite ? [this.overBlack, this.overWhite] : [this.overBlack];
  }

  private prepare(view: ViewSize, seconds: number): void {
    this.clock = Math.max(this.clock, seconds);
    const key = `${view.width} ${view.height}`;
    if (key === this.viewKey) return;
    this.viewKey = key;
    const field = fieldFor(view);
    for (const look of this.looks()) look.setField(field);
  }
}
