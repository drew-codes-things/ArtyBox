export interface Cue {
  start: number;
  end: number;
  text: string;
}

export const MAX_SUBTITLE_BYTES = 2 * 1024 * 1024;
export const MAX_CUES = 6000;
export const MAX_CUE_CHARS = 200;
export const RECENT_SECONDS = 20;
export const MAX_NEARBY_LINES = 2;
export const MAX_NEARBY_CHARS = 600;

const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;
const TIMING = /^\s*((?:\d{1,3}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\s*-->\s*((?:\d{1,3}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)/;
const MARKUP = /<[^<>]*>|\{[^{}]*\}/g;
const CUE_NUMBER = /^\s*\d+\s*$/;
const UNSEEN_CHARACTERS = /[\p{Cc}\p{Cf}<>]+/gu;

export function plainText(text: string, limit: number): string {
  const flat = text.replace(UNSEEN_CHARACTERS, " ").replace(/\s+/g, " ").trim();
  return Array.from(flat).slice(0, limit).join("");
}

function secondsOf(stamp: string): number {
  const parts = stamp.replace(",", ".").split(":").map(Number);
  const [hours, minutes, seconds] = parts.length === 3 ? parts : [0, ...parts];
  return hours * SECONDS_PER_HOUR + minutes * SECONDS_PER_MINUTE + seconds;
}

function cueFrom(timing: string, body: readonly string[]): Cue | null {
  const [, from, to] = TIMING.exec(timing)!;
  const start = secondsOf(from);
  const end = secondsOf(to);
  const text = plainText(body.join("\n").replace(MARKUP, ""), MAX_CUE_CHARS);
  return text && end > start ? { start, end, text } : null;
}

function cuesIn(block: string): Cue[] {
  const lines = block.split("\n");
  const timings = lines.flatMap((line, index) => (TIMING.test(line) ? [index] : []));
  return timings.flatMap((at, order) => {
    const next = timings[order + 1];
    const body = lines.slice(at + 1, next);
    if (next !== undefined && CUE_NUMBER.test(body.at(-1) ?? "")) body.pop();
    return cueFrom(lines[at], body) ?? [];
  });
}

export function decodeSubtitles(bytes: ArrayBuffer): string {
  const [first, second] = new Uint8Array(bytes.slice(0, 2));
  if (first === 0xff && second === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (first === 0xfe && second === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  return new TextDecoder().decode(bytes);
}

export function parseSubtitles(source: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split(/\n[ \t]*\n/)) {
    cues.push(...cuesIn(block).slice(0, MAX_CUES - cues.length));
    if (cues.length >= MAX_CUES) break;
  }
  return cues.sort((first, second) => first.start - second.start);
}

export function nearbyLines(cues: readonly Cue[], position: number): string[] {
  const recent = cues.filter((cue) => cue.start <= position && cue.end >= position - RECENT_SECONDS).slice(-MAX_NEARBY_LINES);
  const lines: string[] = [];
  let room = MAX_NEARBY_CHARS;
  for (const cue of recent.reverse()) {
    if (cue.text.length > room) break;
    room -= cue.text.length;
    lines.unshift(cue.text);
  }
  return lines;
}

export function quietAhead(cues: readonly Cue[], position: number): number {
  let quiet = Infinity;
  for (const cue of cues) {
    if (cue.end <= position) continue;
    if (cue.start <= position) return 0;
    quiet = Math.min(quiet, cue.start - position);
  }
  return quiet;
}
