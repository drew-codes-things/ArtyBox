export type Rgb = readonly [number, number, number];
export type Pattern = (x: number, y: number, frame: number) => Rgb;

export const HOSTILE_RATE = 60;
export const HOSTILE_SCREEN = { width: 1920, height: 1080 };

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];
const RED: Rgb = [255, 0, 0];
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
};
