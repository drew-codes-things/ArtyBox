import type { Emotion } from "./speech";

export const FACE_EXPRESSIONS = ["happy", "sad", "surprised"] as const;
export type FaceExpression = (typeof FACE_EXPRESSIONS)[number];
export type FaceWeights = Record<FaceExpression, number>;

export const EMOTION_STRENGTH: Record<FaceExpression, number> = { happy: 0.35, sad: 0.4, surprised: 0.25 };
export const EMOTION_EASE_PER_SECOND = 4;
export const NEUTRAL_FACE: FaceWeights = { happy: 0, sad: 0, surprised: 0 };

export function faceFor(emotion: Emotion): FaceWeights {
  if (emotion === "neutral") return { ...NEUTRAL_FACE };
  return { ...NEUTRAL_FACE, [emotion]: EMOTION_STRENGTH[emotion] };
}

export function easeFace(current: FaceWeights, target: FaceWeights, deltaSeconds: number): FaceWeights {
  const blend = Math.min(1, Math.max(0, deltaSeconds) * EMOTION_EASE_PER_SECOND);
  const next = { ...current };
  for (const name of FACE_EXPRESSIONS) next[name] = current[name] + (target[name] - current[name]) * blend;
  return next;
}
