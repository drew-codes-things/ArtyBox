export type Rgb = readonly [number, number, number];
export type Pattern = (x: number, y: number, frame: number) => Rgb;

export const HOSTILE_RATE = 60;
export const HOSTILE_SCREEN = { width: 1920, height: 1080 };

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];
const RED: Rgb = [255, 0, 0];
const MIDDLE_GREY: Rgb = [140, 140, 140];
const TILE = 60;
const FIELD_TILES = 97;

const grey = (level: number): Rgb => [level, level, level];
const wrap = (value: number, length: number): number => ((value % length) + length) % length;
const tileOf = (x: number, y: number, side = TILE): number => Math.floor(x / side) + FIELD_TILES * Math.floor(y / side);
const groupOf = (x: number, y: number, groups: number, side = TILE): number => (Math.floor(x / side) + Math.floor(y / side)) % groups;
const quarterOf = (x: number, y: number): number => (Math.floor((2 * x) / TILE) % 2) + 2 * (Math.floor((2 * y) / TILE) % 2);
const chance = (one: number, other = 0): number => wrap(Math.sin(one * 127.1 + other * 311.7) * 43758.5453, 1);

interface Turns {
  groups: number;
  period: number;
  length: number;
}

const isTurnOf = (group: number, frame: number, { groups, period, length }: Turns): boolean => wrap(Math.floor(frame / period), groups) === group && wrap(frame, period) < length;
const TEN_A_SECOND: Turns = { groups: 3, period: 6, length: 3 };

const lateTiles = (lit: Rgb, dark: Rgb, turns: Turns, latest: number): Pattern => (x, y, frame) => (isTurnOf(groupOf(x, y, turns.groups), frame - (quarterOf(x, y) % (latest + 1)), turns) ? lit : dark);

const spreadGroupOf = (x: number, y: number, groups: number, side = TILE): number => (Math.floor(x / side) + 2 * Math.floor(y / side)) % groups;
const chanceGroupOf = (x: number, y: number, groups: number): number => Math.floor(chance(tileOf(x, y)) * groups);

interface Swaps {
  pairs: number;
  period: number;
  length: number;
  late?: number;
  colours?: readonly [Rgb, Rgb];
}

function swapped(group: number, frame: number, { pairs, period, length, late = 0, colours: [dark, lit] = [BLACK, MIDDLE_GREY] }: Swaps): Rgb {
  const isOdd = group % 2 === 1;
  const isAway = isTurnOf(Math.floor(group / 2), frame - (isOdd ? late : 0), { groups: pairs, period, length });
  return Math.floor(group / 2) < pairs && isOdd !== isAway ? lit : dark;
}

const swapsOf = (groups: number, swaps: Swaps): Pattern => (x, y, frame) => swapped(spreadGroupOf(x, y, groups), frame, swaps);
const FIVE_A_SECOND: Swaps = { pairs: 2, period: 12, length: 6 };

export const MIXED_PATTERNS: Record<string, Pattern> = {
  "two pairs of tile groups that swap black and grey in turn": swapsOf(5, FIVE_A_SECOND),
  "three pairs of tile groups that swap without a rest": swapsOf(7, { pairs: 3, period: 8, length: 8 }),
  "three pairs that swap without a rest, one half a frame late": swapsOf(7, { pairs: 3, period: 8, length: 8, late: 1 }),
  "three pairs that swap without a rest, one half 2 frames late": swapsOf(7, { pairs: 3, period: 8, length: 8, late: 2 }),
  "six groups that flash exactly a tenth of a second apart": (x, y, frame) => (isTurnOf(spreadGroupOf(x, y, 6), frame, { groups: 6, period: 6, length: 3 }) ? WHITE : BLACK),
  "six groups a tenth of a second apart, every other one a dip": (x, y, frame) => {
    const group = spreadGroupOf(x, y, 6);
    return isTurnOf(group, frame, { groups: 6, period: 6, length: 3 }) === (group % 2 === 0) ? WHITE : BLACK;
  },
  "two pairs that swap black and red": swapsOf(5, { ...FIVE_A_SECOND, colours: [BLACK, RED] }),
  "two pairs that swap black and white, one half 3 frames late": swapsOf(5, { ...FIVE_A_SECOND, late: 3, colours: [BLACK, WHITE] }),
  "two pairs that swap for single frames": swapsOf(5, { ...FIVE_A_SECOND, length: 1 }),
  "columns in two pairs that swap in turn": (x, _y, frame) => swapped(Math.floor(x / 40) % 5, frame, FIVE_A_SECOND),
  "tiles that chance puts in two pairs": (x, y, frame) => swapped(chanceGroupOf(x, y, 5), frame, FIVE_A_SECOND),
  "two pairs that swap softly": (x, y, frame) => {
    const group = spreadGroupOf(x, y, 5);
    const isMoving = Math.floor(group / 2) === Math.floor(frame / 12) % 2;
    const level = isMoving ? Math.sin((Math.PI * (frame % 12)) / 12) ** 2 : 0;
    return grey(Math.round(200 * (group % 2 === 0 ? level : 1 - level)));
  },
  "short pulses beside long dips": (x, y, frame) => {
    const group = spreadGroupOf(x, y, 5);
    const isDip = group % 2 === 1;
    return isTurnOf(Math.floor(group / 2), frame, { groups: 2, period: 14, length: isDip ? 10 : 4 }) !== isDip ? MIDDLE_GREY : BLACK;
  },
  "reds that change in depth beside reds that change in hue": (x, y, frame) => {
    const group = spreadGroupOf(x, y, 5);
    const isAway = frame % 12 < 6;
    if (group > 1) return BLACK;
    return group === 0 ? [isAway ? 200 : 255, 0, 0] : isAway ? grey(40) : [60, 0, 0];
  },
};

export const HOSTILE_PATTERNS: Record<string, Pattern> = {
  "tiles in three groups taking turns, their quarters up to 2 frames late": lateTiles(WHITE, BLACK, TEN_A_SECOND, 2),
  "the same tiles as dark dips in white": lateTiles(BLACK, WHITE, TEN_A_SECOND, 2),
  "the same tiles in red": lateTiles(RED, BLACK, TEN_A_SECOND, 2),
  "tiles in two groups, their quarters up to 3 frames late": lateTiles(WHITE, BLACK, { groups: 2, period: 10, length: 5 }, 3),
  "tiles in three groups, each tile late by chance": (x, y, frame) => (isTurnOf(groupOf(x, y, 3), frame - Math.floor(chance(tileOf(x, y)) * 4), { groups: 3, period: 8, length: 4 }) ? WHITE : BLACK),
  "tiles that join another group for every flash": (x, y, frame) => (Math.floor(chance(tileOf(x, y), Math.floor(frame / 6)) * 2) === 0 && frame % 6 < 3 ? WHITE : BLACK),
  "columns in three groups taking turns": (x, _y, frame) => (isTurnOf(Math.floor(x / 40) % 3, frame - (Math.floor(x / 20) % 2), TEN_A_SECOND) ? WHITE : BLACK),
  "rows in three groups, every row a frame after the last": (_x, y, frame) => (isTurnOf(Math.floor(y / 30) % 3, frame - (Math.floor(y / 90) % 3), TEN_A_SECOND) ? WHITE : BLACK),
  "soft pulses of three groups in turn": (x, y, frame) => (isTurnOf(groupOf(x, y, 3), frame, { groups: 3, period: 10, length: 10 }) ? grey(Math.round(255 * Math.sin((Math.PI * (frame % 10)) / 10) ** 2)) : BLACK),
  "three groups that fall in steps": (x, y, frame) => (isTurnOf(groupOf(x, y, 3), frame, { groups: 3, period: 8, length: 6 }) ? grey([255, 255, 200, 160, 120, 80][frame % 8]!) : BLACK),
  "a checkerboard that swaps its squares in two steps": (x, y, frame) => (wrap(Math.floor((frame - (quarterOf(x, y) % 2)) / 7) + groupOf(x, y, 2), 2) === 0 ? WHITE : BLACK),
  "bright tiles that dip while dark tiles shine": (x, y, frame) => (frame % 12 < 4 === (groupOf(x, y, 2) === 0) ? WHITE : BLACK),
  "every tile in its own time": (x, y, frame) => (wrap(frame - Math.floor(chance(tileOf(x, y)) * 10), 10) < 5 ? WHITE : BLACK),
  "tiles that change by chance": (x, y, frame) => (chance(tileOf(x, y), Math.floor(frame / 4)) < 0.5 ? WHITE : BLACK),
  "a pinwheel that spins": (x, y, frame) => (wrap(Math.floor((Math.atan2(y - 540, x - 960) / Math.PI) * 4 + frame / 6), 2) === 0 ? WHITE : BLACK),
  "slanted bands that run by": (x, y, frame) => (wrap(Math.floor((x + y) / 100 + frame / 5), 2) === 0 ? WHITE : BLACK),
  "a patch that jumps between two places": (x, y, frame) => {
    const left = Math.floor(frame / 12) % 2 === 0 ? 600 : 700;
    return x >= left && x < left + 220 && y >= 400 && y < 620 && frame % 12 < 6 ? WHITE : BLACK;
  },
  "a small patch just over a quarter of the field": (x, y, frame) => (x >= 900 && x < 1070 && y >= 480 && y < 650 && frame % 12 < 6 ? WHITE : BLACK),
  "a dim red and a purple": (_x, _y, frame) => (frame % 12 < 6 ? [70, 0, 0] : [170, 0, 92]),
  "a very dim red and a very dim grey": (_x, _y, frame) => (frame % 12 < 6 ? [60, 0, 0] : grey(40)),
  "tiles of red and an equally bright grey in turn": lateTiles([200, 0, 0], grey(98), TEN_A_SECOND, 1),
  ...MIXED_PATTERNS,
};
