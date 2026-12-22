import { englishSounds, looksEnglish } from "./phonetics";
import { CLOSED_MOUTH, SHAPE_STRENGTH, buildTimeline, timelineDurationMs, weightsAt, type MouthWeights, type TimedViseme } from "./visemes";
import type { VowelShape } from "./vowels";

export const BLEND_MS = 50;
export const ALIGN_WINDOW_MS = 180;
export const MAX_DRIFT_MS = 250;
export const VOWEL_STRENGTH_FLOOR = 0.5;
const DRIFT_FOLLOW = 0.3;

const SENTENCE = /[^.!?\n]*[.!?\n]*/g;
const WORD_LETTER = /^[a-z'’]$/i;
const SENTENCE_END = /[.!?]/;
const SPACE = /\s/;
const LONG_SENTENCE_UNITS = 400;
const LONGEST_SENTENCE_UNITS = LONG_SENTENCE_UNITS * 2;

function englishFlags(characters: string[]): boolean[] {
  const flags: boolean[] = [];
  for (const [sentence] of characters.join("").matchAll(SENTENCE)) {
    const isEnglish = looksEnglish(sentence);
    for (let count = Array.from(sentence).length; count > 0; count -= 1) flags.push(isEnglish);
  }
  return flags;
}

function wordEnd(characters: string[], start: number): number {
  let end = start;
  while (end < characters.length && WORD_LETTER.test(characters[end])) end += 1;
  return end;
}

function joinsNextWord(characters: string[], end: number): boolean {
  return characters[end] === " " && WORD_LETTER.test(characters[end + 1] ?? "");
}

function spreadWord(word: string, startMs: number, endMs: number): TimedViseme[] {
  const sounds = englishSounds(word);
  const total = sounds.reduce((sum, sound) => sum + sound.length, 0);
  let cursor = startMs;
  return sounds.map((sound) => {
    const entry = { startMs: cursor, endMs: cursor + ((endMs - startMs) * sound.length) / total, shape: sound.shape, strength: sound.strength, lipsShut: sound.lipsShut };
    cursor = entry.endMs;
    return entry;
  });
}

function isHighSurrogate(unit: number): boolean {
  return unit >= 0xd800 && unit <= 0xdbff;
}

function endsPart(text: string, index: number, length: number): boolean {
  const character = text[index];
  if (character === "\n") return true;
  if (SPACE.test(character)) return length >= LONG_SENTENCE_UNITS || SENTENCE_END.test(text[index - 1] ?? "");
  return length >= LONGEST_SENTENCE_UNITS && !isHighSurrogate(text.charCodeAt(index));
}

class PartScanner {
  private scanned = 0;
  private start = 0;

  ends(text: string): number[] {
    const ends: number[] = [];
    for (; this.scanned < text.length; this.scanned += 1) {
      if (!endsPart(text, this.scanned, this.scanned + 1 - this.start)) continue;
      this.start = this.scanned + 1;
      ends.push(this.start);
    }
    return ends;
  }
}

function append(track: TimedViseme[], entries: TimedViseme[], offsetMs = 0): void {
  for (const entry of entries) track.push({ ...entry, startMs: entry.startMs + offsetMs, endMs: entry.endMs + offsetMs });
}

function buildPart(text: string, msPerChar?: number): TimedViseme[] {
  const timeline = buildTimeline(text, msPerChar);
  const characters = Array.from(text);
  const english = englishFlags(characters);
  const track: TimedViseme[] = [];
  let index = 0;
  while (index < characters.length) {
    const end = english[index] ? wordEnd(characters, index) : index;
    if (end === index) {
      track.push(timeline[index]);
      index += 1;
      continue;
    }
    const last = joinsNextWord(characters, end) ? end : end - 1;
    append(track, spreadWord(characters.slice(index, end).join(""), timeline[index].startMs, timeline[last].endMs));
    index = last + 1;
  }
  return track;
}

export function buildMouthTrack(text: string, msPerChar?: number): TimedViseme[] {
  return new GrowingMouthTrack().build(text, buildTimeline(text, msPerChar), msPerChar);
}

export class GrowingMouthTrack {
  private readonly scanner = new PartScanner();
  private readonly track: TimedViseme[] = [];
  private settledEntries = 0;
  private settledUnits = 0;
  private settledCharacters = 0;

  build(text: string, timeline: TimedViseme[], msPerChar?: number): TimedViseme[] {
    this.track.length = this.settledEntries;
    for (const end of this.scanner.ends(text)) {
      const part = text.slice(this.settledUnits, end);
      this.place(part, timeline, msPerChar);
      this.settledEntries = this.track.length;
      this.settledUnits = end;
      this.settledCharacters += Array.from(part).length;
    }
    this.place(text.slice(this.settledUnits), timeline, msPerChar);
    return this.track;
  }

  private place(part: string, timeline: TimedViseme[], msPerChar?: number): void {
    if (part) append(this.track, buildPart(part, msPerChar), timeline[this.settledCharacters].startMs);
  }
}

export function blendedWeightsAt(track: TimedViseme[], timeMs: number): MouthWeights {
  const samples = [-BLEND_MS / 2, 0, BLEND_MS / 2].map((offset) => weightsAt(track, timeMs + offset));
  const blended = { ...CLOSED_MOUTH };
  for (const sample of samples) {
    for (const shape of Object.keys(blended) as (keyof MouthWeights)[]) blended[shape] += sample[shape] / samples.length;
  }
  return blended;
}

export class SentenceMouth {
  private readonly track: TimedViseme[];
  private readonly durationMs: number;
  private driftMs = 0;
  private reachedMs = 0;

  constructor(text: string, msPerChar?: number) {
    this.track = buildMouthTrack(text, msPerChar);
    this.durationMs = timelineDurationMs(this.track);
  }

  soundAt(share: number, heard: VowelShape | null): TimedViseme | null {
    const expectedMs = Math.min(1, Math.max(0, share)) * this.durationMs;
    if (heard) this.follow(expectedMs, heard);
    this.reachedMs = Math.max(this.reachedMs, expectedMs + this.driftMs);
    return this.track.find((entry) => this.reachedMs >= entry.startMs && this.reachedMs < entry.endMs) ?? null;
  }

  private follow(expectedMs: number, heard: VowelShape): void {
    const around = expectedMs + this.driftMs;
    let nearest: number | null = null;
    for (const entry of this.track) {
      if (entry.shape !== heard || (entry.strength ?? SHAPE_STRENGTH[heard]) < VOWEL_STRENGTH_FLOOR) continue;
      const middle = (entry.startMs + entry.endMs) / 2;
      if (Math.abs(middle - around) > ALIGN_WINDOW_MS) continue;
      if (nearest === null || Math.abs(middle - around) < Math.abs(nearest - around)) nearest = middle;
    }
    if (nearest === null) return;
    const wantedDrift = Math.max(-MAX_DRIFT_MS, Math.min(MAX_DRIFT_MS, nearest - expectedMs));
    this.driftMs += (wantedDrift - this.driftMs) * DRIFT_FOLLOW;
  }
}
