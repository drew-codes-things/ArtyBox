import { CLOSED_MOUTH, SHAPE_STRENGTH, type MouthWeights } from "./visemes";

export const VOLUME_GAIN = 6;
export const NOISE_FLOOR = 0.02;
export const ATTACK = 0.6;
export const RELEASE = 0.25;

export function rootMeanSquare(samples: ArrayLike<number>): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let index = 0; index < samples.length; index += 1) sum += samples[index] * samples[index];
  return Math.sqrt(sum / samples.length);
}

export function volumeToOpenness(rms: number): number {
  const lifted = Math.max(0, rms - NOISE_FLOOR) * VOLUME_GAIN;
  return Math.min(1, lifted);
}

export function smoothOpenness(previous: number, target: number): number {
  const rate = target > previous ? ATTACK : RELEASE;
  return previous + (target - previous) * rate;
}

export function opennessToMouth(openness: number): MouthWeights {
  return { ...CLOSED_MOUTH, aa: openness * SHAPE_STRENGTH.aa };
}
