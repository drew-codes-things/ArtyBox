import { ID_PATTERN } from "../addons/format";
import { CUE_GESTURES, CUE_LIMITS, CUE_TYPES, EMOTIONS, makeCue, type Cue, type CueType } from "./protocol";

export interface PlacedCue {
  cue: Cue;
  at: number;
}

export interface CleanPiece {
  text: string;
  cues: PlacedCue[];
}

type Verdict = { kind: "wait" } | { kind: "text" } | { kind: "tag"; length: number; cue: Cue | null };
type BodyEnd = { how: "wait" } | { how: "closed" | "half-closed"; at: number; length: number } | { how: "unfinished"; at: number };

const WAIT: Verdict = { kind: "wait" };
const TEXT: Verdict = { kind: "text" };
const LONGEST_KEYWORD = 9;
const SHORTEST_MISSPELLING = 4;
const WORD = /^[ \t]{0,2}([a-z]*)/i;
const SEPARATOR = /^[ \t]*[:=：]?[ \t]*/;
const FIRST_TOKEN = /^[^\s,[\]]+/;
const BETWEEN_TOKENS = /[\s,]+/;
const STRENGTH_TOKEN = /^(?:0?\.\d+|0|1(?:\.0+)?)$/;
const SECONDS_TOKEN = /^(\d+(?:\.\d+)?)s$/i;
const LEADING_SETTINGS = /^(?:[ \t,]+(?:\d+(?:\.\d+)?s|0?\.\d+|0|1(?:\.0+)?)(?![\w.]))*/i;

const NAMES: Record<Exclude<CueType, "outfit">, readonly string[]> = { emotion: EMOTIONS, gesture: CUE_GESTURES };

function isOneSlipApart(first: string, second: string): boolean {
  let start = 0;
  while (start < first.length && first[start] === second[start]) start += 1;
  if (first.slice(start + 1) === second.slice(start + 1)) return true;
  if (first.slice(start) === second.slice(start + 1) || first.slice(start + 1) === second.slice(start)) return true;
  const isSwapped = first[start] === second[start + 1] && first[start + 1] === second[start];
  return isSwapped && first.slice(start + 2) === second.slice(start + 2);
}

function closestName<Name extends string>(word: string, names: readonly Name[]): Name | null {
  const wanted = word.toLowerCase();
  const exact = names.find((name) => name === wanted);
  if (exact) return exact;
  if (wanted.length < SHORTEST_MISSPELLING) return null;
  return names.find((name) => name[0] === wanted[0] && isOneSlipApart(wanted, name)) ?? null;
}

function isKnownValue(keyword: CueType, value: string): boolean {
  if (keyword === "outfit") return ID_PATTERN.test(value);
  return closestName(value, NAMES[keyword]) !== null;
}

function isSetting(token: string): boolean {
  return STRENGTH_TOKEN.test(token) || SECONDS_TOKEN.test(token);
}

function tokensOf(body: string): string[] {
  return body.split(BETWEEN_TOKENS).filter(Boolean);
}

function cueFromBody(keyword: CueType, body: string): Cue | null {
  const [value, ...settings] = tokensOf(body.toLowerCase());
  const strength = settings.find((token) => STRENGTH_TOKEN.test(token));
  const seconds = settings.map((token) => SECONDS_TOKEN.exec(token)).find((match) => match !== null);
  return makeCue(keyword, value, strength === undefined ? undefined : Number(strength), seconds ? Number(seconds[1]) : undefined);
}

function findBodyEnd(text: string, from: number, brackets: number, ended: boolean): BodyEnd {
  let depth = 1;
  let nested = false;
  let index = from;
  while (index < text.length) {
    const character = text[index];
    if (character === "\n") return { how: "unfinished", at: index };
    if (character !== "[" && character !== "]") {
      index += 1;
      continue;
    }
    if (index + 1 === text.length && !ended) return { how: "wait" };
    const doubled = text[index + 1] === character;
    if (character === "[") {
      if (!doubled || brackets === 1) return { how: "unfinished", at: index };
      depth += 1;
      nested = true;
      index += 2;
      continue;
    }
    if (!doubled && nested) {
      index += 1;
      continue;
    }
    if (!doubled) return { how: "half-closed", at: index, length: index + 1 };
    depth -= 1;
    index += 2;
    if (depth === 0) return { how: brackets === 1 ? "half-closed" : "closed", at: index - 2, length: index };
  }
  return ended ? { how: "unfinished", at: text.length } : { how: "wait" };
}

function unfinishedLength(keyword: CueType, text: string, bodyAt: number, endAt: number, spaced: boolean): number {
  const body = text.slice(bodyAt, endAt);
  const value = FIRST_TOKEN.exec(body)?.[0] ?? "";
  const isLastWord = endAt === text.length && value.length === body.trimEnd().length;
  const belongsToTag = !spaced || isLastWord || (keyword !== "outfit" && isKnownValue(keyword, value));
  if (!belongsToTag) return bodyAt;
  const settings = LEADING_SETTINGS.exec(body.slice(value.length))?.[0] ?? "";
  return bodyAt + value.length + settings.length;
}

function isStartOfKeyword(word: string): boolean {
  return CUE_TYPES.some((type) => type.startsWith(word.toLowerCase())) || closestName(word, CUE_TYPES) !== null;
}

function judge(buffer: string, streamEnded: boolean): Verdict {
  const text = buffer.slice(0, CUE_LIMITS.maxTagCharacters);
  const ended = streamEnded || buffer.length >= CUE_LIMITS.maxTagCharacters;
  if (text.length === 1) return ended ? TEXT : WAIT;
  const brackets = text[1] === "[" ? 2 : 1;
  const head = WORD.exec(text.slice(brackets));
  const word = head?.[1] ?? "";
  const wordEnd = brackets + (head?.[0].length ?? 0);
  if (word.length > LONGEST_KEYWORD) return TEXT;
  if (wordEnd === text.length) {
    if (!ended) return WAIT;
    return brackets === 2 && isStartOfKeyword(word) ? { kind: "tag", length: text.length, cue: null } : TEXT;
  }
  const keyword = closestName(word, CUE_TYPES);
  const separator = SEPARATOR.exec(text.slice(wordEnd))?.[0] ?? "";
  if (!keyword || !separator) return TEXT;
  const bodyAt = wordEnd + separator.length;
  if (bodyAt === text.length && !ended) return WAIT;
  const end = findBodyEnd(text, bodyAt, brackets, ended);
  if (end.how === "wait") return WAIT;

  const hasMark = /[:=：]/.test(separator);
  const isCertain = brackets === 2 && hasMark && word.toLowerCase() === keyword;
  const body = text.slice(bodyAt, end.at);
  const [value = "", ...settings] = tokensOf(body);
  const isValueKnown = isKnownValue(keyword, value) && (hasMark || keyword !== "outfit");
  const isNested = body.includes("[");
  const isOnlySettings = settings.every(isSetting);
  const isMeantAsTag = isCertain || (isValueKnown && (isOnlySettings || (brackets === 2 && hasMark)));
  if (!isMeantAsTag) return TEXT;
  if (end.how === "closed") return { kind: "tag", length: end.length, cue: isCertain && !isNested ? cueFromBody(keyword, body) : null };
  if (end.how === "half-closed" && isOnlySettings) return { kind: "tag", length: end.length, cue: null };
  if (brackets === 1) return TEXT;
  return { kind: "tag", length: unfinishedLength(keyword, text, bodyAt, end.at, /[ \t]$/.test(separator)), cue: null };
}

export class TagStripper {
  private buffer = "";
  private length = 0;
  private last = "";
  private mayDropSpace = false;
  private mayDropLine = false;

  push(piece: string): CleanPiece {
    this.buffer += piece;
    return this.drain(false);
  }

  finish(): CleanPiece {
    return this.drain(true);
  }

  reset(): void {
    this.buffer = "";
    this.length = 0;
    this.last = "";
    this.mayDropSpace = false;
    this.mayDropLine = false;
  }

  private drain(ended: boolean): CleanPiece {
    const clean: CleanPiece = { text: "", cues: [] };
    while (this.buffer) {
      if (this.dropGapAfterTag()) continue;
      const open = this.buffer.indexOf("[");
      if (open !== 0) {
        this.emit(clean, open < 0 ? this.buffer.length : open);
        continue;
      }
      const verdict = judge(this.buffer, ended);
      if (verdict.kind === "wait") break;
      if (verdict.kind === "text") {
        this.emit(clean, 1);
        continue;
      }
      if (verdict.cue) clean.cues.push({ cue: verdict.cue, at: this.length });
      this.buffer = this.buffer.slice(verdict.length);
      this.mayDropLine = this.last === "" || this.last === "\n";
      this.mayDropSpace = this.mayDropLine || this.last === " " || this.last === "\t";
    }
    return clean;
  }

  private dropGapAfterTag(): boolean {
    const next = this.buffer[0];
    const isSpace = next === " " || next === "\t";
    if (this.mayDropSpace && isSpace) this.mayDropSpace = this.last === "";
    else if (this.mayDropLine && next === "\n") {
      this.mayDropLine = this.last === "";
      this.mayDropSpace = this.last === "";
    } else return false;
    this.buffer = this.buffer.slice(1);
    return true;
  }

  private emit(clean: CleanPiece, count: number): void {
    const text = this.buffer.slice(0, count);
    clean.text += text;
    this.length += count;
    this.last = text[count - 1];
    this.buffer = this.buffer.slice(count);
    this.mayDropSpace = false;
    this.mayDropLine = false;
  }
}
