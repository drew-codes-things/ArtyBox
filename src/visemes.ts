import type { Emotion } from "./cues/protocol";
import { GrowingMouthTrack, blendedWeightsAt } from "./mouthtrack";
import { emotionOf, sentenceAt, type Speech } from "./speech";

export interface MouthWeights {
  aa: number;
  ih: number;
  ou: number;
  ee: number;
  oh: number;
}

export type Viseme = keyof MouthWeights | "closed";

export interface TimedViseme {
  startMs: number;
  endMs: number;
  shape: Viseme;
  strength?: number;
  lipsShut?: boolean;
}

export const SPEECH_CHARS_PER_SECOND = 14;
export const MS_PER_CHAR = 1000 / SPEECH_CHARS_PER_SECOND;
export const SHAPE_STRENGTH: Record<keyof MouthWeights, number> = { aa: 0.9, ih: 0.55, ou: 0.7, ee: 0.6, oh: 0.8 };
const SENTENCE_PAUSE_MS = 220;
const CLAUSE_PAUSE_MS = 110;

export const CLOSED_MOUTH: MouthWeights = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };

const VOWEL_SHAPES: Record<string, Viseme> = { a: "aa", e: "ee", i: "ih", o: "oh", u: "ou", y: "ih" };

export function visemeFor(character: string): Viseme {
  return VOWEL_SHAPES[character.toLowerCase()] ?? "closed";
}

function pauseAfter(character: string): number {
  if (/[.!?]/.test(character)) return SENTENCE_PAUSE_MS;
  if (/[,;:]/.test(character)) return CLAUSE_PAUSE_MS;
  return 0;
}

export function buildTimeline(text: string, msPerChar: number = MS_PER_CHAR): TimedViseme[] {
  const timeline: TimedViseme[] = [];
  let cursor = 0;
  for (const character of text) {
    const end = cursor + msPerChar;
    timeline.push({ startMs: cursor, endMs: end, shape: visemeFor(character) });
    cursor = end + pauseAfter(character);
  }
  return timeline;
}

export function weightsAt(timeline: TimedViseme[], timeMs: number): MouthWeights {
  const active = timeline.find((entry) => timeMs >= entry.startMs && timeMs < entry.endMs);
  if (!active || active.shape === "closed") return { ...CLOSED_MOUTH };
  return { ...CLOSED_MOUTH, [active.shape]: active.strength ?? SHAPE_STRENGTH[active.shape] };
}

export function timelineDurationMs(timeline: TimedViseme[]): number {
  return timeline.length === 0 ? 0 : timeline[timeline.length - 1].endMs;
}

export class TextTimedSpeech implements Speech {
  private text = "";
  private elapsedMs = 0;
  private stopped = false;
  private timeline: TimedViseme[] = [];
  private track: TimedViseme[] = [];
  private words = new GrowingMouthTrack();
  private spokenCount = 0;

  constructor(private readonly msPerChar: number = MS_PER_CHAR) {}

  append(piece: string): void {
    if (this.stopped || !piece) return;
    this.text += piece;
    this.retime();
  }

  private retime(): void {
    this.timeline = buildTimeline(this.text, this.msPerChar);
    this.track = this.words.build(this.text, this.timeline, this.msPerChar);
  }

  advance(deltaMs: number): void {
    if (this.stopped || this.isFinished()) return;
    this.elapsedMs += deltaMs;
    this.spokenCount = this.charactersBefore(this.elapsedMs);
  }

  private charactersBefore(timeMs: number): number {
    const characters = Array.from(this.text).length;
    let count = 0;
    for (const entry of this.timeline) {
      if (entry.endMs > timeMs) break;
      count += 1;
    }
    return Math.min(count, characters);
  }

  mouth(): MouthWeights {
    if (this.stopped || this.isFinished()) return { ...CLOSED_MOUTH };
    return blendedWeightsAt(this.track, this.elapsedMs);
  }

  spokenText(): string {
    return Array.from(this.text).slice(0, this.spokenCount).join("");
  }

  fullText(): string {
    return this.text;
  }

  isFinished(): boolean {
    return this.spokenCount >= Array.from(this.text).length;
  }

  end(): void {}

  emotion(): Emotion {
    if (this.stopped || this.isFinished()) return "neutral";
    return emotionOf(sentenceAt(this.text, this.spokenText().length));
  }

  silence(): void {}

  stop(): void {
    this.text = this.spokenText();
    this.words = new GrowingMouthTrack();
    this.retime();
    this.spokenCount = Array.from(this.text).length;
    this.stopped = true;
  }

  reset(): void {
    this.text = "";
    this.elapsedMs = 0;
    this.stopped = false;
    this.timeline = [];
    this.track = [];
    this.words = new GrowingMouthTrack();
    this.spokenCount = 0;
  }
}
