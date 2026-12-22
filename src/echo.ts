export const ECHO_MIN_WORDS = 3;

function plainWord(word: string): string {
  return word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function plainWords(text: string): string[] {
  return text.split(/\s+/).map(plainWord).filter(Boolean);
}

function leadingEchoLength(heard: string[], said: string[]): number {
  let longest = 0;
  for (let start = 0; start < said.length; start += 1) {
    let length = 0;
    while (length < heard.length && said[start + length] === heard[length]) length += 1;
    longest = Math.max(longest, length);
  }
  return longest;
}

export function withoutEcho(transcript: string, characterSaid: string): string {
  const words = transcript.split(/\s+/).filter((word) => plainWord(word) !== "");
  const echoed = leadingEchoLength(words.map(plainWord), plainWords(characterSaid));
  if (echoed < ECHO_MIN_WORDS) return transcript.trim();
  return words.slice(echoed).join(" ");
}
