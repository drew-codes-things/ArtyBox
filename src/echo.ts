export const ECHO_RUN_WORDS = 3;
export const NEAR_ECHO_WORDS = 4;
export const NEAR_ECHO_SHARE = 0.7;
export const TAIL_WORDS = 4;
export const TAIL_PREFIX_WORDS = 2;
export const TAIL_PHRASE_WORDS = 3;
export const WHOLE_ECHO_WORDS = 8;

export type SpeechOnset = "during" | "just-after" | "clear";

function plainWord(word: string): string {
  return word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function plainWords(text: string): string[] {
  return text.split(/\s+/).map(plainWord).filter(Boolean);
}

function longestRun(heard: string[], said: string[]): number {
  let longest = 0;
  for (let from = 0; from < heard.length; from += 1) {
    for (let start = 0; start < said.length; start += 1) {
      let length = 0;
      while (from + length < heard.length && said[start + length] === heard[from + length]) length += 1;
      longest = Math.max(longest, length);
    }
  }
  return longest;
}

function wordsInOrder(heard: string[], said: string[]): number {
  let row = new Array<number>(said.length + 1).fill(0);
  for (const word of heard) {
    const next = [0];
    for (let index = 0; index < said.length; index += 1) {
      next.push(said[index] === word ? row[index] + 1 : Math.max(row[index + 1], next[index]));
    }
    row = next;
  }
  return row[said.length];
}

function isNearlyQuoted(heard: string[], said: string[]): boolean {
  if (heard.length < NEAR_ECHO_WORDS) return false;
  return said.some((_word, start) => wordsInOrder(heard, said.slice(start, start + heard.length + 1)) >= heard.length * NEAR_ECHO_SHARE);
}

function containsRun(words: string[], run: string[]): boolean {
  return words.some((_word, start) => run.every((word, offset) => words[start + offset] === word));
}

function startsWithEndOf(heard: string[], said: string[]): boolean {
  const longest = Math.min(heard.length, said.length);
  for (let length = TAIL_PREFIX_WORDS; length <= longest; length += 1) {
    if (said.slice(-length).every((word, offset) => heard[offset] === word)) return true;
  }
  return false;
}

function mayBeTheEnd(heard: string[], said: string[]): boolean {
  const lastPhrase = said.slice(-TAIL_PHRASE_WORDS);
  const saysLastPhrase = lastPhrase.length === TAIL_PHRASE_WORDS && containsRun(heard, lastPhrase);
  return containsRun(said.slice(-TAIL_WORDS), heard) || startsWithEndOf(heard, said) || saysLastPhrase;
}

function repeatsReply(heard: string[], said: string[]): boolean {
  const run = longestRun(heard, said);
  return run === heard.length || run >= ECHO_RUN_WORDS || isNearlyQuoted(heard, said);
}

export function shouldHold(transcript: string, characterSaid: string, onset: SpeechOnset): boolean {
  const heard = plainWords(transcript);
  const said = plainWords(characterSaid);
  if (onset === "clear" || heard.length === 0 || said.length === 0) return false;
  if (onset === "during") return repeatsReply(heard, said);
  return mayBeTheEnd(heard, said) || (heard.length >= WHOLE_ECHO_WORDS && isNearlyQuoted(heard, said));
}
