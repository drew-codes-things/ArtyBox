import type { Vector3Tuple } from "../addons/manifest";
import { MAX_CAPTION_CHARS, type Pose, type StreamLights } from "./message";

const LUMINANCE_STEP = 0.1;
const RED_STEP = 20 / 320;
const LUMINANCE = [0.2126, 0.7152, 0.0722] as const;
const WHITE_SURFACE = 1 / Math.PI;
const SURFACE_DIRECTIONS: readonly Vector3Tuple[] = [-1, 0, 1].flatMap((x) =>
  [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((z): Vector3Tuple => [x, y, z])),
).filter((direction) => direction.some((part) => part !== 0)).map(unit);

const SHORTEST_STEP_SECONDS = 0.034;
const LONGEST_STEP_SECONDS = 0.1;
const HIPS_PER_SECOND = 0.5;
const TRUNK_TURN_PER_SECOND = 4.2;
const LIMB_TURN_PER_SECOND = 12;
const FACE_PER_SECOND = 9;
const MOUTH_AND_LIDS_PER_SECOND = 20;
const TRUNK = new Set(["hips", "spine", "chest", "upperChest", "neck", "head"]);
const MOUTH_AND_LIDS = new Set(["aa", "ih", "ou", "ee", "oh", "blink", "blinkLeft", "blinkRight"]);

const SPOKEN_CHARS_AT_ONCE = 20;

function unit(vector: Vector3Tuple): Vector3Tuple {
  const length = Math.hypot(...vector) || 1;
  return [vector[0] / length, vector[1] / length, vector[2] / length];
}

function facing(surface: Vector3Tuple, position: Vector3Tuple): number {
  const towards = unit(position);
  return Math.max(0, surface[0] * towards[0] + surface[1] * towards[1] + surface[2] * towards[2]);
}

function brightnessInSteps({ fill, key, rim }: StreamLights): number[] {
  return SURFACE_DIRECTIONS.flatMap((surface) => {
    const [r, g, b] = [0, 1, 2].map((channel) => {
      const lit = [key, rim].reduce((sum, light) => sum + (light ? light.color[channel]! * light.intensity * facing(surface, light.position) : 0), 0);
      return (lit + (fill ? fill.color[channel]! * fill.intensity : 0)) * WHITE_SURFACE;
    }) as Vector3Tuple;
    return [(LUMINANCE[0] * r + LUMINANCE[1] * g + LUMINANCE[2] * b) / LUMINANCE_STEP, r / RED_STEP];
  });
}

export class LightSwings {
  private extremes: number[] = [];
  private directions: number[] = [];

  turnsBack(lights: StreamLights): boolean {
    const values = brightnessInSteps(lights);
    const turned = values.some((value, index) => {
      const change = value - (this.extremes[index] ?? 0);
      return Math.abs(change) >= 1 && change * (this.directions[index] ?? 0) <= 0;
    });
    if (!turned) this.follow(values);
    return turned;
  }

  accept(lights: StreamLights): void {
    const values = brightnessInSteps(lights);
    this.directions = values.map((value, index) => Math.sign(value - (this.extremes[index] ?? 0)) || (this.directions[index] ?? 0));
    this.extremes = values;
  }

  private follow(values: readonly number[]): void {
    this.extremes = this.extremes.map((extreme, index) => ((values[index]! - extreme) * this.directions[index]! > 0 ? values[index]! : extreme));
  }
}

function turnBetween(from: readonly number[], to: readonly number[]): number {
  const apart = (sign: number): number => Math.hypot(...to.map((part, index) => part - sign * from[index]!));
  return 2 * Math.min(apart(1), apart(-1));
}

export function movesLikeABody(from: Pose, to: Pose, seconds: number): boolean {
  const time = Math.min(LONGEST_STEP_SECONDS, Math.max(SHORTEST_STEP_SECONDS, seconds));
  const hipsMoved = Math.hypot(...to.hips.map((part, index) => part - from.hips[index]!));
  if (hipsMoved > HIPS_PER_SECOND * time) return false;
  const bonesFollow = Object.entries(to.bones).every(([name, turn]) => {
    const before = from.bones[name];
    return before !== undefined && turnBetween(before, turn) <= (TRUNK.has(name) ? TRUNK_TURN_PER_SECOND : LIMB_TURN_PER_SECOND) * time;
  });
  return bonesFollow && Object.entries(to.expressions).every(([name, value]) =>
    Math.abs(value - (from.expressions[name] ?? 0)) <= (MOUTH_AND_LIDS.has(name) ? MOUTH_AND_LIDS_PER_SECOND : FACE_PER_SECOND) * time,
  );
}

export function isSpokenOn(from: string, to: string): boolean {
  if (from === "" || to === "") return from === to;
  if (to.startsWith(from)) return to.length - from.length <= SPOKEN_CHARS_AT_ONCE;
  const isTailOfLongReply = to.length >= MAX_CAPTION_CHARS - 1;
  return isTailOfLongReply && Array.from({ length: SPOKEN_CHARS_AT_ONCE }, (_, cut) => from.slice(cut + 1)).some((kept) => to.startsWith(kept));
}
