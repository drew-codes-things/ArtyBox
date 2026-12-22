import type { Emotion, Feeling } from "./cues/protocol";

export type FaceWeights = Readonly<Record<string, number>>;

export interface FaceSource {
  readonly expressionMap: Readonly<Record<string, { readonly binds: readonly unknown[]; overrideMouth: string }>>;
}

export const NEUTRAL_FACE: FaceWeights = {};
export const FACE_BLEND_S = 0.3;
export const SPEAKING_FACE_SHARE = 0.5;
const BLEND_TAU_S = FACE_BLEND_S / 3;
const SETTLED = 0.002;
const OWN_FACE_WEIGHT = 0.8;

type FaceChoice = readonly [expression: string, weight: number];

const NEAREST_FACES: Record<Exclude<Emotion, "neutral">, readonly FaceChoice[]> = {
  happy: [["happy", 0.8], ["relaxed", 0.8]],
  laughing: [["happy", 1], ["relaxed", 1]],
  sad: [["sad", 0.8]],
  worried: [["sad", 0.5], ["surprised", 0.25]],
  surprised: [["surprised", 0.8], ["happy", 0.3]],
  curious: [["surprised", 0.35], ["happy", 0.25], ["relaxed", 0.25]],
  thinking: [["relaxed", 0.3], ["sad", 0.2]],
  proud: [["happy", 0.6], ["relaxed", 0.7]],
  shy: [["relaxed", 0.6], ["happy", 0.35]],
  annoyed: [["angry", 0.55], ["sad", 0.3]],
  calm: [["relaxed", 0.6], ["happy", 0.2]],
};

const FACE_NAMES: ReadonlySet<string> = new Set(Object.entries(NEAREST_FACES).flatMap(([emotion, choices]) => [emotion, ...choices.map(([name]) => name)]));

export class ModelFaces {
  private readonly names = new Map<string, string>();

  constructor(source: FaceSource | null | undefined) {
    for (const [name, expression] of Object.entries(source?.expressionMap ?? {})) {
      const plainName = name.toLowerCase();
      if (!FACE_NAMES.has(plainName) || expression.binds.length === 0) continue;
      expression.overrideMouth = "none";
      if (!this.names.has(plainName) || name === plainName) this.names.set(plainName, name);
    }
  }

  expressionNames(): string[] {
    return [...this.names.values()];
  }

  faceFor({ emotion, strength }: Feeling, isSpeaking: boolean): FaceWeights {
    if (emotion === "neutral") return NEUTRAL_FACE;
    const choices: readonly FaceChoice[] = [[emotion, OWN_FACE_WEIGHT], ...NEAREST_FACES[emotion]];
    for (const [wanted, weight] of choices) {
      const name = this.names.get(wanted);
      if (name !== undefined) return { [name]: weight * strength * (isSpeaking ? SPEAKING_FACE_SHARE : 1) };
    }
    return NEUTRAL_FACE;
  }
}

export function easeFace(current: FaceWeights, target: FaceWeights, deltaSeconds: number): FaceWeights {
  const blend = 1 - Math.exp(-Math.max(0, deltaSeconds) / BLEND_TAU_S);
  const next: Record<string, number> = {};
  for (const name of new Set([...Object.keys(current), ...Object.keys(target)])) {
    const from = current[name] ?? 0;
    const to = target[name] ?? 0;
    if (from === 0 && to === 0) continue;
    const eased = from + (to - from) * blend;
    next[name] = Math.abs(eased - to) < SETTLED ? to : eased;
  }
  return next;
}
