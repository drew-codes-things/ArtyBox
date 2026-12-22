import type { Emotion } from "./cues/protocol";
import type { MouthWeights, TimedViseme } from "./visemes";
import type { VowelShape } from "./vowels";

export interface Speech {
  append(piece: string): void;
  end(): void;
  advance(deltaMs: number): void;
  mouth(): MouthWeights;
  textSound?(heard: VowelShape | null): TimedViseme | null;
  emotion(): Emotion;
  spokenText(): string;
  fullText(): string;
  isFinished(): boolean;
  silence(): void;
  stop(): void;
  reset(): void;
}

export interface SpokenSentence {
  text: string;
  audio: ArrayBuffer | null;
  emotion: Emotion;
  pauseMs: number;
}

export const SENTENCE_PAUSE_MS = 250;
export const QUESTION_PAUSE_MS = 300;
export const LINE_PAUSE_MS = 350;
export const PARAGRAPH_PAUSE_MS = 500;
export const CLAUSE_PAUSE_MS = 120;
export const LONG_UNFINISHED_CHARS = 160;
export const MAX_SENTENCE_CHARS = 400;

const SAD_WORDS = /\b(sorry|unfortunately|sadly|afraid|apologi[sz]e)\b|[😢😞😔]/iu;
const HAPPY_SIGNS = /!|[😀😃😄😊🙂😁🎉]/u;
const ENDS_IN_QUESTION = /[?？]["')\]]*\s*$/u;
const SENTENCE_END = /[。！？]+["')\]」』]*\s*|[.!?…]+["')\]]*(?:\s+|$)|\n+/gu;
const CLAUSE_BREAK = /[,;:，；：]\s+/gu;
const HAS_WORDS = /[\p{L}\p{N}]/u;

export function emotionOf(text: string): Emotion {
  if (SAD_WORDS.test(text)) return "sad";
  if (HAPPY_SIGNS.test(text)) return "happy";
  if (ENDS_IN_QUESTION.test(text)) return "surprised";
  return "neutral";
}

export function pauseAfter(raw: string): number {
  if (/\n\s*\n\s*$/.test(raw)) return PARAGRAPH_PAUSE_MS;
  if (/\n\s*$/.test(raw)) return LINE_PAUSE_MS;
  const trimmed = raw.trimEnd();
  if (/[?!？！]["')\]]*$/u.test(trimmed)) return QUESTION_PAUSE_MS;
  if (/[.…。]["')\]]*$/u.test(trimmed)) return SENTENCE_PAUSE_MS;
  return CLAUSE_PAUSE_MS;
}

export function isSpeakable(raw: string): boolean {
  return HAS_WORDS.test(raw);
}

export function toSentence(raw: string, audio: ArrayBuffer | null): SpokenSentence {
  return { text: raw, audio, emotion: emotionOf(raw), pauseMs: pauseAfter(raw) };
}

function lastBreakIn(text: string, pattern: RegExp): number {
  let end = -1;
  for (const match of text.matchAll(pattern)) end = (match.index ?? 0) + match[0].length;
  return end;
}

function cutLongUnfinished(pending: string): number {
  if (pending.length >= MAX_SENTENCE_CHARS) {
    const head = pending.slice(0, MAX_SENTENCE_CHARS);
    const clause = lastBreakIn(head, CLAUSE_BREAK);
    if (clause > 0) return clause;
    const space = head.lastIndexOf(" ");
    return space > 0 ? space + 1 : MAX_SENTENCE_CHARS;
  }
  if (pending.length >= LONG_UNFINISHED_CHARS) return Math.max(0, lastBreakIn(pending, CLAUSE_BREAK));
  return 0;
}

export function sentenceAt(text: string, position: number): string {
  let start = 0;
  for (const match of text.matchAll(SENTENCE_END)) {
    const end = (match.index ?? 0) + match[0].length;
    if (end > position) return text.slice(start, end);
    start = end;
  }
  return text.slice(start);
}

export class SentenceCollector {
  private pending = "";

  push(piece: string): string[] {
    this.pending += piece;
    const sentences: string[] = [];
    for (;;) {
      const end = this.nextEnd();
      if (end <= 0) break;
      sentences.push(this.pending.slice(0, end));
      this.pending = this.pending.slice(end);
    }
    return sentences;
  }

  private nextEnd(): number {
    for (const match of this.pending.matchAll(SENTENCE_END)) {
      const end = (match.index ?? 0) + match[0].length;
      if (end < this.pending.length) return end;
    }
    return cutLongUnfinished(this.pending);
  }

  flush(): string[] {
    const rest = this.pending;
    this.pending = "";
    return rest ? [rest] : [];
  }

  reset(): void {
    this.pending = "";
  }
}
