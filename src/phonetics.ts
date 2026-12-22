import type { Viseme } from "./visemes";

export interface MouthSound {
  shape: Viseme;
  strength?: number;
  length: number;
  lipsShut: boolean;
}

const VOWEL_LENGTH = 1.6;
const GLIDE_LENGTH = 1;
const CONSONANT_LENGTH = 0.7;
const LIPS_LENGTH = 0.9;

function vowel(shape: Exclude<Viseme, "closed">, length: number = VOWEL_LENGTH): MouthSound {
  return { shape, length, lipsShut: false };
}

function glide(first: Exclude<Viseme, "closed">, second: Exclude<Viseme, "closed">): MouthSound[] {
  return [vowel(first, GLIDE_LENGTH), vowel(second, GLIDE_LENGTH)];
}

function consonant(shape: Viseme, strength: number, length: number = CONSONANT_LENGTH): MouthSound {
  return { shape, strength, length, lipsShut: false };
}

const LIPS_SHUT: MouthSound = { shape: "closed", strength: 0, length: LIPS_LENGTH, lipsShut: true };
const TEETH_ON_LIP = consonant("ih", 0.1, LIPS_LENGTH);
const TONGUE_TIP = consonant("ih", 0.2);
const HISS = consonant("ih", 0.15);
const HUSH = consonant("ou", 0.3);
const BACK_OF_MOUTH = consonant("aa", 0.18);
const ROUNDED_GLIDE = consonant("ou", 0.5);
const R_SOUND = consonant("ou", 0.3);
const Y_SOUND = consonant("ih", 0.35);
const TH_SOUND = consonant("ih", 0.22);

const WHOLE_WORDS: Record<string, MouthSound[]> = {
  a: [vowel("aa", GLIDE_LENGTH)],
  the: [TH_SOUND, vowel("aa", GLIDE_LENGTH)],
  to: [TONGUE_TIP, vowel("ou")],
  do: [TONGUE_TIP, vowel("ou")],
  who: [BACK_OF_MOUTH, vowel("ou")],
  you: [Y_SOUND, vowel("ou")],
  your: [Y_SOUND, vowel("oh"), R_SOUND],
  of: [vowel("aa", GLIDE_LENGTH), TEETH_ON_LIP],
  one: [ROUNDED_GLIDE, vowel("aa"), TONGUE_TIP],
  i: glide("aa", "ih"),
};

const CLUSTERS: Record<string, MouthSound[]> = {
  eigh: glide("ee", "ih"),
  ough: [vowel("oh")],
  augh: [vowel("oh")],
  igh: glide("aa", "ih"),
  tch: [HUSH],
  th: [TH_SOUND],
  sh: [HUSH],
  ch: [HUSH],
  ph: [TEETH_ON_LIP],
  wh: [ROUNDED_GLIDE],
  ck: [BACK_OF_MOUTH],
  ng: [BACK_OF_MOUTH],
  qu: [BACK_OF_MOUTH, ROUNDED_GLIDE],
  oo: [vowel("ou")],
  ee: [vowel("ih")],
  ea: [vowel("ih")],
  ie: [vowel("ih")],
  ey: [vowel("ih")],
  ei: [vowel("ee")],
  ai: glide("ee", "ih"),
  ay: glide("ee", "ih"),
  oa: [vowel("oh")],
  oi: glide("oh", "ih"),
  oy: glide("oh", "ih"),
  ou: glide("aa", "ou"),
  ow: glide("aa", "ou"),
  au: [vowel("oh")],
  aw: [vowel("oh")],
  ue: [vowel("ou")],
  ew: [vowel("ou")],
  ui: [vowel("ou")],
};

const CLUSTER_LENGTHS = [4, 3, 2];

const CONSONANTS: Record<string, MouthSound> = {
  b: LIPS_SHUT,
  m: LIPS_SHUT,
  p: LIPS_SHUT,
  f: TEETH_ON_LIP,
  v: TEETH_ON_LIP,
  w: ROUNDED_GLIDE,
  r: R_SOUND,
  j: HUSH,
  s: HISS,
  z: HISS,
  c: BACK_OF_MOUTH,
  g: BACK_OF_MOUTH,
  h: BACK_OF_MOUTH,
  k: BACK_OF_MOUTH,
  q: BACK_OF_MOUTH,
  x: BACK_OF_MOUTH,
  d: TONGUE_TIP,
  l: TONGUE_TIP,
  n: TONGUE_TIP,
  t: TONGUE_TIP,
};

const SILENT_STARTS = /^(k(?=n)|w(?=r)|g(?=n))/;
const VOWEL_LETTER = /[aeiouy]/;
const SILENT_FINAL_E = /[aeiouy][^aeiouy]*[^aeiouy]e$/;
const SILENT_E_BEFORE_S = /[aeiouy][^aeiouy]*[^aeiouyscxzhg]es$/;
const SILENT_E_BEFORE_D = /[aeiouy][^aeiouy]*[^aeiouytd]ed$/;
const MAGIC_E_ENDING = /^[aeiou][^aeiouywrx](e|es|ed)$/;

const LONG_VOWELS: Record<string, MouthSound[]> = {
  a: glide("ee", "ih"),
  e: [vowel("ih")],
  i: glide("aa", "ih"),
  o: [vowel("oh")],
  u: [vowel("ou")],
};

function silentEIndex(word: string): number {
  if (SILENT_FINAL_E.test(word)) return word.length - 1;
  if (SILENT_E_BEFORE_S.test(word) || SILENT_E_BEFORE_D.test(word)) return word.length - 2;
  return -1;
}

function singleVowel(word: string, index: number, silent: number): MouthSound[] {
  const letter = word[index];
  if (silent >= 0 && LONG_VOWELS[letter] && MAGIC_E_ENDING.test(word.slice(index)) && !VOWEL_LETTER.test(word[index - 1] ?? "")) return LONG_VOWELS[letter];
  if (letter === "a") return [vowel("aa")];
  if (letter === "e") return [vowel(index === word.length - 1 && !VOWEL_LETTER.test(word.slice(0, index)) ? "ih" : "ee")];
  if (letter === "o") return [vowel("oh")];
  if (letter === "i") return [vowel("ih")];
  if (letter === "u") return [vowel(index === word.length - 1 ? "ou" : "aa")];
  if (index === 0 && word.length > 1) return [Y_SOUND];
  return [vowel("ih")];
}

export function englishSounds(rawWord: string): MouthSound[] {
  const word = rawWord.toLowerCase().replace(/['’]/g, "");
  if (Object.hasOwn(WHOLE_WORDS, word)) return WHOLE_WORDS[word];
  const silent = silentEIndex(word);
  const sounds: MouthSound[] = [];
  let index = SILENT_STARTS.test(word) ? 1 : 0;
  while (index < word.length) {
    const size = CLUSTER_LENGTHS.find((length) => index + length <= word.length && Object.hasOwn(CLUSTERS, word.slice(index, index + length)));
    if (size) {
      sounds.push(...CLUSTERS[word.slice(index, index + size)]);
      index += size;
      continue;
    }
    const letter = word[index];
    const isDoubled = letter === word[index - 1] && !VOWEL_LETTER.test(letter);
    if (index !== silent && !isDoubled) {
      if (VOWEL_LETTER.test(letter)) sounds.push(...singleVowel(word, index, silent));
      else if (CONSONANTS[letter]) sounds.push(CONSONANTS[letter]);
    }
    index += 1;
  }
  return sounds;
}

const ENGLISH_WORDS = new Set(
  "the and is are was you your it this that to of for with have has not be can will what how my we they there here hello yes please thank thanks".split(" "),
);
const FOREIGN_WORDS = new Set(
  "der die das und ist nicht ich du wir sie ein eine mit auf el los las que por para con una es y je tu nous vous les des est pas une avec pour il gli che non sono een het dat niet ik jij van och att det som inte jag nie jest się na".split(" "),
);
const FOREIGN_LETTER = /(?![a-z])\p{L}/iu;
const WORDS_NEEDING_ENGLISH_EVIDENCE = 6;

export function looksEnglish(sentence: string): boolean {
  if (FOREIGN_LETTER.test(sentence)) return false;
  const words = sentence.toLowerCase().match(/[a-z']+/g) ?? [];
  const english = words.filter((word) => ENGLISH_WORDS.has(word)).length;
  const foreign = words.filter((word) => FOREIGN_WORDS.has(word)).length;
  if (foreign > english) return false;
  return english > 0 || words.length < WORDS_NEEDING_ENGLISH_EVIDENCE;
}
