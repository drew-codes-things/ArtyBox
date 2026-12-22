export const ECHO_RUN_WORDS = 3;
export const CLEAR_ECHO_WORDS = 5;
export const NEAR_ECHO_WORDS = 4;
export const NEAR_ECHO_SHARE = 0.7;

export type HeardVerdict = "own" | "unsure" | "echo";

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

export function judgeHeard(transcript: string, characterSaid: string): HeardVerdict {
  const heard = plainWords(transcript);
  const said = plainWords(characterSaid);
  if (heard.length === 0 || said.length === 0) return "own";
  const run = longestRun(heard, said);
  if (run === heard.length) return run >= CLEAR_ECHO_WORDS ? "echo" : "unsure";
  return run >= ECHO_RUN_WORDS || isNearlyQuoted(heard, said) ? "unsure" : "own";
}
