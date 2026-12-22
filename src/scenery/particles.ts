import { seededRandom } from "../scenes/kit";
import type { Weather } from "./mood";

export const FIELD = { halfWidth: 2.2, height: 3, back: -2.8, front: -0.45 } as const;
export const PARTICLE_LIMITS: Record<Weather, number> = { petals: 120, rain: 400, snow: 300, fireflies: 50 };
export const MIN_QUALITY = 0.25;
export const QUALITY_WINDOW_FRAMES = 90;
const SLOW_FRAME_SECONDS = 1 / 40;
const FIELD_SEED = 31;
const TURN = Math.PI * 2;

interface Motion {
  fall: number;
  sway: number;
  swayRate: number;
}

const MOTION: Record<Weather, Motion> = {
  petals: { fall: 0.32, sway: 0.28, swayRate: 1.1 },
  rain: { fall: 4.5, sway: 0, swayRate: 0 },
  snow: { fall: 0.4, sway: 0.14, swayRate: 0.8 },
  fireflies: { fall: 0, sway: 0.2, swayRate: 0.4 },
};

const BOB = 0.12;
const BOB_RATE = 0.6;
const PULSE_MIN_HZ = 0.15;
const PULSE_SPREAD_HZ = 0.3;
const GLOW_MIDDLE = 0.55;
const GLOW_SWING = 0.45;

export interface ParticleField {
  readonly kind: Weather;
  readonly count: number;
  readonly positions: Float32Array;
  readonly glow: Float32Array;
  readonly homes: Float32Array;
  readonly phases: Float32Array;
  readonly paces: Float32Array;
}

export function particleCount(kind: Weather, quality: number): number {
  return Math.floor(PARTICLE_LIMITS[kind] * Math.min(1, Math.max(MIN_QUALITY, quality)));
}

function within(random: () => number, low: number, high: number): number {
  return low + random() * (high - low);
}

export function createField(kind: Weather, requested: number): ParticleField {
  const count = Math.min(requested, PARTICLE_LIMITS[kind]);
  const { sway } = MOTION[kind];
  const lift = kind === "fireflies" ? BOB : 0;
  const random = seededRandom(FIELD_SEED);
  const field: ParticleField = {
    kind,
    count,
    positions: new Float32Array(count * 3),
    glow: new Float32Array(count).fill(1),
    homes: new Float32Array(count * 3),
    phases: new Float32Array(count),
    paces: new Float32Array(count),
  };
  for (let index = 0; index < count; index += 1) {
    field.homes[index * 3] = within(random, -FIELD.halfWidth + sway, FIELD.halfWidth - sway);
    field.homes[index * 3 + 1] = within(random, lift, FIELD.height - lift);
    field.homes[index * 3 + 2] = within(random, FIELD.back + sway, FIELD.front - sway);
    field.phases[index] = random() * TURN;
    field.paces[index] = random();
  }
  field.positions.set(field.homes);
  stepField(field, 0, 0);
  return field;
}

export function stepField(field: ParticleField, deltaSeconds: number, clock: number): void {
  const { fall, sway, swayRate } = MOTION[field.kind];
  const hovering = field.kind === "fireflies";
  const { positions, homes, phases, paces, glow } = field;
  for (let index = 0; index < field.count; index += 1) {
    const x = index * 3;
    const phase = phases[index]!;
    const pace = paces[index]!;
    const angle = clock * swayRate * (0.7 + pace * 0.6) + phase;
    positions[x] = homes[x]! + Math.sin(angle) * sway;
    if (hovering) {
      positions[x + 1] = homes[x + 1]! + Math.sin(clock * BOB_RATE + phase * 1.3) * BOB;
      positions[x + 2] = homes[x + 2]! + Math.cos(angle) * sway;
      glow[index] = GLOW_MIDDLE + GLOW_SWING * Math.sin(clock * TURN * (PULSE_MIN_HZ + pace * PULSE_SPREAD_HZ) + phase);
    } else {
      const next = positions[x + 1]! - fall * (0.8 + pace * 0.4) * deltaSeconds;
      positions[x + 1] = next < 0 ? FIELD.height + (next % FIELD.height) : next;
    }
  }
}

export class QualityGovernor {
  scale = 1;
  private total = 0;
  private frames = 0;

  sample(deltaSeconds: number): void {
    this.total += deltaSeconds;
    this.frames += 1;
    if (this.frames < QUALITY_WINDOW_FRAMES) return;
    if (this.total / this.frames > SLOW_FRAME_SECONDS) this.scale = Math.max(MIN_QUALITY, this.scale / 2);
    this.total = 0;
    this.frames = 0;
  }
}
