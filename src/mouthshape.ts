import type { Feeling } from "./cues/protocol";
import { VOWEL_STRENGTH_FLOOR } from "./mouthtrack";
import { CLOSED_MOUTH, SHAPE_STRENGTH, type MouthWeights, type TimedViseme } from "./visemes";
import { opennessToMouth } from "./volume";
import type { Heard, VowelShape } from "./vowels";

export const OPEN_MS = 90;
export const CLOSE_MS = 75;
export const SMILE_DAMPING = 0.4;
export const LIPS_SHUT_SHARE = 0.1;
const TEXT_SHARE = 0.25;
const HISS_STRENGTH = 0.2;
const MAX_TOTAL_WEIGHT = 1;
const SETTLED = 0.001;

const SHAPES = Object.keys(CLOSED_MOUTH) as VowelShape[];

const NEAREST_SHAPES: Record<VowelShape, readonly VowelShape[]> = {
  aa: ["oh", "ee", "ih", "ou"],
  ih: ["ee", "aa", "ou", "oh"],
  ou: ["oh", "aa", "ih", "ee"],
  ee: ["ih", "aa", "oh", "ou"],
  oh: ["ou", "aa", "ee", "ih"],
};

const SMILES: ReadonlySet<string> = new Set(["happy", "laughing", "proud"]);

export function smileOpening({ emotion, strength }: Feeling): number {
  return SMILES.has(emotion) ? 1 - SMILE_DAMPING * Math.min(1, Math.max(0, strength)) : 1;
}

export function fitMouth(weights: MouthWeights, scale = 1): MouthWeights {
  const fitted = { ...CLOSED_MOUTH };
  let total = 0;
  for (const shape of SHAPES) {
    const weight = weights[shape] * scale;
    fitted[shape] = weight > 0 ? Math.min(1, weight) : 0;
    total += fitted[shape];
  }
  if (total > MAX_TOTAL_WEIGHT) for (const shape of SHAPES) fitted[shape] *= MAX_TOTAL_WEIGHT / total;
  return fitted;
}

export function limitMouth(previous: MouthWeights, target: MouthWeights, deltaMs: number): MouthWeights {
  const elapsed = Math.max(0, deltaMs);
  const next = { ...CLOSED_MOUTH };
  for (const shape of SHAPES) {
    const change = target[shape] - previous[shape];
    const step = Math.max(-elapsed / CLOSE_MS, Math.min(elapsed / OPEN_MS, change));
    const moved = previous[shape] + step;
    next[shape] = Math.abs(moved - target[shape]) < SETTLED ? target[shape] : moved;
  }
  return fitMouth(next);
}

function only(shape: VowelShape, weight: number): MouthWeights {
  return { ...CLOSED_MOUTH, [shape]: weight };
}

export function soundedMouth(heard: Heard, text: TimedViseme | null): MouthWeights {
  if (heard.kind === "silent") return { ...CLOSED_MOUTH };
  if (heard.kind === "noise") return only("ih", HISS_STRENGTH);
  const written = text && text.shape !== "closed" ? text : null;
  const isWrittenVowel = written !== null && (written.strength ?? SHAPE_STRENGTH[written.shape as VowelShape]) >= VOWEL_STRENGTH_FLOOR;
  let mouth: MouthWeights;
  if (heard.kind === "unsure") {
    mouth = isWrittenVowel ? only(written.shape as VowelShape, written.strength ?? SHAPE_STRENGTH[written.shape as VowelShape]) : opennessToMouth(1);
  } else {
    mouth = only(heard.shape, SHAPE_STRENGTH[heard.shape]);
    if (isWrittenVowel && written.shape !== heard.shape) {
      const shape = written.shape as VowelShape;
      mouth = only(heard.shape, SHAPE_STRENGTH[heard.shape] * (1 - TEXT_SHARE));
      mouth[shape] = SHAPE_STRENGTH[shape] * TEXT_SHARE;
    }
  }
  return text?.lipsShut ? fitMouth(mouth, LIPS_SHUT_SHARE) : mouth;
}

export type ShapeSet = Readonly<Record<string, { readonly binds: readonly unknown[] } | undefined>>;

export function nearestShapes(weights: MouthWeights, expressions: ShapeSet | undefined): MouthWeights {
  const has = (shape: VowelShape): boolean => (expressions?.[shape]?.binds.length ?? 0) > 0;
  if (SHAPES.every(has) || !SHAPES.some(has)) return weights;
  const moved = { ...CLOSED_MOUTH };
  for (const shape of SHAPES) {
    const target = has(shape) ? shape : NEAREST_SHAPES[shape].find(has)!;
    moved[target] += weights[shape];
  }
  return fitMouth(moved);
}
