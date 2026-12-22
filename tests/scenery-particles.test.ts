import { describe, expect, it } from "vitest";
import {
  FIELD,
  MIN_QUALITY,
  PARTICLE_LIMITS,
  QUALITY_WINDOW_FRAMES,
  QualityGovernor,
  createField,
  particleCount,
  stepField,
  type ParticleField,
} from "../src/scenery/particles";

const KINDS = ["petals", "rain", "snow", "fireflies"] as const;
const STEP = 1 / 30;

function inside(field: ParticleField): boolean {
  for (let index = 0; index < field.count; index += 1) {
    const [x, y, z] = field.positions.subarray(index * 3, index * 3 + 3);
    if (x! < -FIELD.halfWidth - 1e-6 || x! > FIELD.halfWidth + 1e-6) return false;
    if (y! < -1e-6 || y! > FIELD.height + 1e-6) return false;
    if (z! < FIELD.back - 1e-6 || z! > FIELD.front + 1e-6) return false;
  }
  return true;
}

function meanRise(field: ParticleField): number {
  const before = Float32Array.from(field.positions);
  stepField(field, STEP, STEP);
  let total = 0;
  let counted = 0;
  for (let index = 0; index < field.count; index += 1) {
    const change = field.positions[index * 3 + 1]! - before[index * 3 + 1]!;
    if (Math.abs(change) > FIELD.height / 2) continue;
    total += change;
    counted += 1;
  }
  return total / counted / STEP;
}

describe("particle movement", () => {
  it.each(KINDS)("%s stays behind the character inside its box over a long run", (kind) => {
    const field = createField(kind, PARTICLE_LIMITS[kind]);
    expect(FIELD.front).toBeLessThan(0);
    expect(inside(field)).toBe(true);
    for (let frame = 1; frame <= 1800; frame += 1) {
      stepField(field, STEP, frame * STEP);
      if (frame % 30 === 0) expect(inside(field)).toBe(true);
    }
  });

  it("rain falls fastest, then snow and petals, and fireflies hover", () => {
    const rain = meanRise(createField("rain", 100));
    const snow = meanRise(createField("snow", 100));
    const petals = meanRise(createField("petals", 100));
    const fireflies = meanRise(createField("fireflies", 50));
    expect(rain).toBeLessThan(snow * 3);
    expect(snow).toBeLessThan(-0.1);
    expect(petals).toBeLessThan(-0.1);
    expect(Math.abs(fireflies)).toBeLessThan(0.1);
  });

  it("fireflies pulse slowly, well under three flashes a second", () => {
    const field = createField("fireflies", PARTICLE_LIMITS.fireflies);
    const turns = new Array<number>(field.count).fill(0);
    let previous = Float32Array.from(field.glow);
    const rising = new Array<boolean | null>(field.count).fill(null);
    const seconds = 20;
    for (let frame = 1; frame <= seconds * 60; frame += 1) {
      stepField(field, 1 / 60, frame / 60);
      for (let index = 0; index < field.count; index += 1) {
        const up = field.glow[index]! > previous[index]!;
        if (rising[index] !== null && rising[index] !== up) turns[index]! += 1;
        rising[index] = up;
      }
      previous = Float32Array.from(field.glow);
    }
    expect(Math.max(...turns) / 2 / seconds).toBeLessThan(1);
    expect(Math.min(...turns)).toBeGreaterThan(0);
  });

  it.each(["petals", "rain", "snow"] as const)("%s never changes brightness", (kind) => {
    const field = createField(kind, 20);
    const before = Array.from(field.glow);
    stepField(field, STEP, 3.3);
    expect(Array.from(field.glow)).toEqual(before);
  });
});

describe("particle limit", () => {
  it("has a hard ceiling per kind", () => {
    for (const kind of KINDS) {
      expect(PARTICLE_LIMITS[kind]).toBeLessThanOrEqual(400);
      expect(particleCount(kind, 5)).toBe(PARTICLE_LIMITS[kind]);
      expect(createField(kind, 100000).count).toBe(PARTICLE_LIMITS[kind]);
    }
  });

  it("drops on a slow device and stops at the floor", () => {
    const governor = new QualityGovernor();
    for (let frame = 0; frame < QUALITY_WINDOW_FRAMES; frame += 1) governor.sample(1 / 20);
    expect(governor.scale).toBe(0.5);
    for (let frame = 0; frame < QUALITY_WINDOW_FRAMES * 10; frame += 1) governor.sample(1 / 20);
    expect(governor.scale).toBe(MIN_QUALITY);
    expect(particleCount("rain", governor.scale)).toBe(Math.floor(PARTICLE_LIMITS.rain * MIN_QUALITY));
  });

  it("keeps full quality at sixty frames a second, one stall included", () => {
    const governor = new QualityGovernor();
    for (let frame = 0; frame < QUALITY_WINDOW_FRAMES * 4; frame += 1) governor.sample(frame === 10 ? 0.1 : 1 / 60);
    expect(governor.scale).toBe(1);
  });
});
