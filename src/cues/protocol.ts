import { ID_PATTERN } from "../addons/format";
import { parseMove, type Move } from "../moves/format";

export const CUE_PROTOCOL_VERSION = 1;

export const EMOTIONS = [
  "neutral", "happy", "laughing", "sad", "worried", "surprised", "curious", "thinking", "proud", "shy", "annoyed", "calm",
] as const;
export type Emotion = (typeof EMOTIONS)[number];

export const CUE_GESTURES = ["wave", "nod", "shake", "tilt", "bounce"] as const;
export type CueGesture = (typeof CUE_GESTURES)[number];

export const CUE_TYPES = ["emotion", "gesture", "outfit"] as const;
export type CueType = (typeof CUE_TYPES)[number];

export const CUE_LIMITS = {
  defaultStrength: 0.6,
  defaultSeconds: 5,
  minSeconds: 0.5,
  maxSeconds: 15,
  maxTagCharacters: 120,
  maxCuesPerEvent: 8,
  maxCuesPerReply: 40,
  maxOutfitsPerReply: 1,
  maxOutfitIdsSent: 32,
} as const;

export interface EmotionCue {
  type: "emotion";
  name: Emotion;
  strength: number;
  seconds: number;
}

export interface GestureCue {
  type: "gesture";
  name: CueGesture;
}

export interface OutfitCue {
  type: "outfit";
  id: string;
}

export interface MoveCue {
  type: "move";
  move: Move;
}

export type Cue = EmotionCue | GestureCue | OutfitCue | MoveCue;

export interface Feeling {
  emotion: Emotion;
  strength: number;
}

export const NO_FEELING: Feeling = { emotion: "neutral", strength: 0 };

function isOneOf<Name extends string>(names: readonly Name[], value: unknown): value is Name {
  return (names as readonly unknown[]).includes(value);
}

function numberWithin(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || Number.isNaN(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function makeCue(type: unknown, value: unknown, strength?: unknown, seconds?: unknown): Cue | null {
  if (type === "emotion" && isOneOf(EMOTIONS, value)) {
    return {
      type,
      name: value,
      strength: numberWithin(strength, CUE_LIMITS.defaultStrength, 0, 1),
      seconds: numberWithin(seconds, CUE_LIMITS.defaultSeconds, CUE_LIMITS.minSeconds, CUE_LIMITS.maxSeconds),
    };
  }
  if (type === "gesture" && isOneOf(CUE_GESTURES, value)) return { type, name: value };
  if (type === "outfit" && typeof value === "string" && ID_PATTERN.test(value)) return { type, id: value };
  return null;
}

function moveCue(raw: unknown): MoveCue | null {
  const move = parseMove(raw);
  return move ? { type: "move", move } : null;
}

function cueFromEntry(entry: unknown): Cue | null {
  if (entry === null || typeof entry !== "object") return null;
  const { type, ...rest } = entry as Record<string, unknown>;
  if (type === "move") return moveCue(rest);
  const { name, id, strength, seconds } = rest;
  return makeCue(type, type === "outfit" ? id : name, strength, seconds);
}

export function cuesFromEvent(raw: unknown): Cue[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, CUE_LIMITS.maxCuesPerEvent)
    .map(cueFromEntry)
    .filter((cue) => cue !== null);
}
