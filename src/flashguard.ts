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
const TOGETHER_SECONDS = 0.1 + CLOCK_ROUNDING;
const AT_ONCE_SECONDS = 1 / 30 + CLOCK_ROUNDING;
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
const DARKER = 1;
const BRIGHTER = 2;
const EITHER_WAY = DARKER | BRIGHTER;
const OPAQUE = 255;
const SECOND_COUNT = 1 << 16;
const FIRST_COUNT_ONLY = SECOND_COUNT - 1;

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
    const { red, green, blue } = this;
    for (const channel of [red, green, blue]) channel.fill(0, 0, BLOCKS);
    for (let point = 0; point < POINTS; point += 1) {
      const block = BLOCK_OF[point]!;
      red[block]! += points.red[point]! / POINTS_PER_BLOCK;
      green[block]! += points.green[point]! / POINTS_PER_BLOCK;
      blue[block]! += points.blue[point]! / POINTS_PER_BLOCK;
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

class RedFollower implements Follower {
  readonly turns = new Int8Array(POINTS);
  private readonly amount = new RedAmountFollower();
  private readonly hue = new RedHueFollower();

  propose(colours: Colours, changed: ChangedPoints): boolean {
    const { amount, hue, turns } = this;
    const hasTurned = [amount, hue].map((follower) => follower.propose(colours, changed)).some(Boolean);
    if (!hasTurned) return false;
    for (let point = 0; point < POINTS; point += 1) turns[point] = amount.turns[point]! | hue.turns[point]!;
    return true;
  }

  accept(changed: ChangedPoints): void {
    this.amount.accept(changed);
    this.hue.accept(changed);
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
  private readonly sums = new Int32Array(SUM_COLUMNS * (SAMPLE_GRID.rows + 1));
  private readonly down: number;

  constructor(private readonly field: Field) {
    this.down = field.rows * SUM_COLUMNS;
  }

  addUp(marks: Int32Array): void {
    this.countFrom(marks, 1, 1, 0, SAMPLE_GRID.rows, true);
  }

  addUpFrom(turns: Int32Array, first: number, second: number, fromRow: number, toRow: number): void {
    this.countFrom(turns, first, second, fromRow, toRow, false);
  }

  within(corner: number): number {
    const { sums, down } = this;
    const right = this.field.columns;
    return sums[corner + down + right]! - sums[corner + right]! - sums[corner + down]! + sums[corner]!;
  }

  private countFrom(values: Int32Array, first: number, second: number, fromRow: number, toRow: number, areCounts: boolean): void {
    const { sums } = this;
    sums.fill(0, fromRow * SUM_COLUMNS, (fromRow + 1) * SUM_COLUMNS);
    for (let row = fromRow; row < toRow; row += 1) {
      const from = row * SAMPLE_GRID.columns;
      const above = row * SUM_COLUMNS + 1;
      let inRow = 0;
      for (let column = 0; column < SAMPLE_GRID.columns; column += 1) {
        const value = values[from + column]!;
        inRow += areCounts ? value : (value >= first ? 1 : 0) + (value >= second ? SECOND_COUNT : 0);
        sums[above + SUM_COLUMNS + column] = (sums[above + column]! + inRow) | 0;
      }
    }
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

interface Counted {
  way: number;
  what: "flashes" | "changes";
  togetherSeconds: number;
  mayTouch: boolean;
}

const FLASHES_EITHER_WAY: Counted = { way: EITHER_WAY, what: "flashes", togetherSeconds: TOGETHER_SECONDS, mayTouch: false };
const FLASHES_AND_CHANGES_ONE_WAY = [DARKER, BRIGHTER].flatMap((way): Counted[] => [
  { way, what: "flashes", togetherSeconds: TOGETHER_SECONDS, mayTouch: true },
  { way, what: "changes", togetherSeconds: AT_ONCE_SECONDS, mayTouch: false },
]);

class FlashesInARow {
  private readonly opened = new Int32Array(POINTS);
  private readonly closed = new Int32Array(POINTS);
  private readonly together = new Int32Array(POINTS);
  private readonly marks = new Int32Array(POINTS);
  private field!: Field;
  private area!: MarkedArea;
  private starts!: Int32Array;
  private remaining!: Int32Array;
  private latest: Int32Array = new Int32Array(0);
  private proposed = this.latest;
  private readonly turnsAt = new Map<number, Int32Array>();
  private noTurns = this.latest;

  constructor(
    private readonly kind: Counted,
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
    this.noTurns = new Int32Array(size);
    this.field = field;
    this.area = new MarkedArea(field);
    this.remaining = new Int32Array(field.corners.length);
    this.starts = new Int32Array(field.corners.length);
  }

  propose(turns: Int8Array, lastTurn: Int32Array, counted: Uint8Array, now: number): boolean {
    this.proposed = this.latest;
    const oldest = this.timeline.firstWithin(WINDOW_SECONDS, now);
    if (!this.gather(turns, lastTurn, counted, oldest, this.timeline.firstWithin(this.kind.togetherSeconds, now))) return true;
    if (!this.findStarts(oldest)) return true;
    this.proposed = this.latest.slice();
    return this.addFlashes(oldest);
  }

  accept({ points, count }: ChangedPoints, turns: Int8Array, lastTurn: Int32Array): void {
    const turn = this.timeline.next;
    for (let index = 0; index < count; index += 1) {
      const point = points[index]!;
      if ((turns[point]! & this.kind.way) === 0) continue;
      this.opened[point] = this.kind.what === "changes" ? turn : lastTurn[point]!;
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
    const { marks, opened, closed, together } = this;
    const { way, what } = this.kind;
    const turn = this.timeline.next;
    let total = 0;
    let closesNow = false;
    for (let point = 0; point < POINTS; point += 1) {
      const isClosing = (turns[point]! & way) !== 0;
      const start = counted[point] === 0 ? 0 : isClosing ? (what === "changes" ? turn : lastTurn[point]!) : closed[point]! >= oldestTogether ? opened[point]! : 0;
      together[point] = start >= oldest ? start : 0;
      marks[point] = start < oldest ? 0 : isClosing ? 1 + SECOND_COUNT : 1;
      if (start < oldest) continue;
      total += 1;
      if (isClosing) closesNow = true;
    }
    return closesNow && total > this.enough();
  }

  private findStarts(oldest: number): boolean {
    const { area, field, remaining, starts } = this;
    const enough = this.enough();
    starts.fill(0);
    area.addUp(this.marks);
    let count = 0;
    for (let position = 0; position < starts.length; position += 1) {
      const marks = area.within(field.corners[position]!);
      if (marks < SECOND_COUNT || (marks & FIRST_COUNT_ONLY) <= enough) continue;
      remaining[count] = position;
      count += 1;
    }
    this.narrow(0, count, oldest, this.timeline.next + 1);
    return count > 0;
  }

  private narrow(from: number, to: number, reached: number, missed: number): void {
    const { area, field, remaining, starts } = this;
    if (from === to) return;
    if (missed - reached === 1) {
      for (let index = from; index < to; index += 1) starts[remaining[index]!] = reached;
      return;
    }
    const third = Math.ceil((missed - reached) / 3);
    const first = reached + third;
    const second = Math.min(missed, first + third);
    this.addUpAround(from, to, first, second);
    const enough = this.enough();
    let endOfSecond = from;
    let endOfFirst = from;
    for (let index = from; index < to; index += 1) {
      const position = remaining[index]!;
      const counts = area.within(field.corners[position]!);
      if ((counts & FIRST_COUNT_ONLY) <= enough) continue;
      remaining[index] = remaining[endOfFirst]!;
      remaining[endOfFirst] = position;
      if (counts >>> 16 > enough) {
        remaining[endOfFirst] = remaining[endOfSecond]!;
        remaining[endOfSecond] = position;
        endOfSecond += 1;
      }
      endOfFirst += 1;
    }
    this.narrow(from, endOfSecond, second, missed);
    this.narrow(endOfSecond, endOfFirst, first, second);
    this.narrow(endOfFirst, to, reached, first);
  }

  private addUpAround(from: number, to: number, first: number, second: number): void {
    const { area, field, remaining } = this;
    let highest = Infinity;
    let lowest = 0;
    for (let index = from; index < to; index += 1) {
      const corner = field.corners[remaining[index]!]!;
      highest = Math.min(highest, corner);
      lowest = Math.max(lowest, corner);
    }
    area.addUpFrom(this.together, first, second, Math.floor(highest / SUM_COLUMNS), Math.floor(lowest / SUM_COLUMNS) + field.rows);
  }

  private addFlashes(oldest: number): boolean {
    const { latest, proposed, starts } = this;
    const turn = this.timeline.next;
    const gap = this.kind.mayTouch ? 0 : 1;
    let isSafe = true;
    for (let position = 0; position < starts.length; position += 1) {
      if (starts[position] === 0) continue;
      const at = position * MOST_FLASHES;
      const before = this.turnsAt.get(starts[position]! - gap) ?? this.noTurns;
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
  private readonly turned: ChangedPoints = { points: new Uint32Array(POINTS), count: 0 };
  private readonly swings = new Int32Array(POINTS * KEPT_SWINGS);
  private readonly fast = new Int32Array(POINTS);
  private readonly flashing = new Uint8Array(POINTS).fill(1);
  private readonly changing = new Uint8Array(POINTS).fill(1);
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
    const kinds = within ? FLASHES_AND_CHANGES_ONE_WAY : [FLASHES_EITHER_WAY, ...FLASHES_AND_CHANGES_ONE_WAY];
    this.flashes = kinds.map((kind) => new FlashesInARow(kind, this.timeline, share));
  }

  setField(field: Field): void {
    this.field = field;
    this.area = new MarkedArea(field);
    for (const flashes of this.flashes) flashes.setField(field);
  }

  propose(colours: Colours, changed: ChangedPoints, now: number): boolean {
    this.hasTurned = this.follower.propose(colours, changed);
    if (!this.hasTurned) return true;
    this.within?.markChanged(1, this.changing, now);
    this.within?.markChanged(2, this.flashing, now);
    return this.flashes.map((flashes) => flashes.propose(this.follower.turns, this.lastTurn, this.flashing, now)).every(Boolean) && this.pointsStaySafe(now);
  }

  accept(changed: ChangedPoints, now: number): void {
    this.follower.accept(changed);
    if (!this.hasTurned) return;
    const { turns } = this.follower;
    const turned = this.findTurned(turns);
    for (const flashes of this.flashes) flashes.accept(turned, turns, this.lastTurn);
    this.noteTurns(turned);
    this.timeline.add(now);
  }

  private markChanged(times: number, points: Uint8Array, now: number): void {
    const { swings, hasTurned } = this;
    const { turns } = this.follower;
    const oldest = this.timeline.firstWithin(WINDOW_SECONDS, now);
    for (let point = 0; point < POINTS; point += 1) {
      const earlier = hasTurned && turns[point] !== 0 ? times - 1 : times;
      points[point] = earlier === 0 || swings[point + (earlier - 1) * POINTS]! >= oldest ? 1 : 0;
    }
  }

  private findTurned(turns: Int8Array): ChangedPoints {
    const { turned } = this;
    turned.count = 0;
    for (let point = 0; point < POINTS; point += 1) {
      if (turns[point] === 0) continue;
      turned.points[turned.count] = point;
      turned.count += 1;
    }
    return turned;
  }

  private noteTurns({ points, count }: ChangedPoints): void {
    const { swings, lastTurn } = this;
    const turn = this.timeline.next;
    for (let index = 0; index < count; index += 1) {
      const point = points[index]!;
      lastTurn[point] = turn;
      for (let at = point + MOST_CHANGES * POINTS; at > point; at -= POINTS) swings[at] = swings[at - POINTS]!;
      swings[point] = turn;
    }
  }

  private pointsStaySafe(now: number): boolean {
    const { swings, fast, changing } = this;
    const { turns } = this.follower;
    const oldest = this.timeline.firstWithin(WINDOW_SECONDS, now);
    let total = 0;
    for (let point = 0; point < POINTS; point += 1) {
      const deciding = turns[point] === 0 ? MOST_CHANGES : MOST_CHANGES - 1;
      fast[point] = swings[point + deciding * POINTS]! >= oldest ? changing[point]! : 0;
      total += fast[point]!;
    }
    const enough = this.field.size * LARGEST_CHANGING_SHARE;
    if (total <= enough) return true;
    this.area.addUp(fast);
    return !this.field.corners.some((corner) => this.area.within(corner) > enough);
  }
}

const newFollowers = (): Follower[] => [new LightFollower(), new RedFollower()];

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

function takeOver<T extends object>(to: T, from: T): void {
  for (const key of Object.keys(from) as (keyof T)[]) {
    const [value, own] = [from[key], to[key]];
    if (value instanceof Map || ArrayBuffer.isView(value)) to[key] = structuredClone(value);
    else if (typeof value === "object" && value !== null && typeof own === "object" && own !== null) takeOver(own, value);
    else to[key] = value;
  }
}

export class FlashGuard {
  private readonly overBlack = new Look();
  private readonly overWhite = new Look();
  private isOpaque = true;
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
    if (this.isOpaque && isSeeThrough(frame)) this.startOverWhite();
    readColours(frame, this.overBlack.colours, 0);
    if (!this.isOpaque) readColours(frame, this.overWhite.colours, 1);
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

  private startOverWhite(): void {
    this.isOpaque = false;
    takeOver(this.overWhite, this.overBlack);
  }

  private looks(): Look[] {
    return this.isOpaque ? [this.overBlack] : [this.overBlack, this.overWhite];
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
