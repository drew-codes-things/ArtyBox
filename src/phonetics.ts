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
  "the and you your it they there here hello yes please thank thanks with for have has not be can what how our this that sure thing good night morning evening hi hey bye goodbye welcome sorry great why when where who which yeah see very really much more some just about would could should don't can't won't i'm i'll i've it's that's what's let's you're we're they're he's she's isn't know think want need love like look today tomorrow tonight again home happy right well nice cool soon later weather little people something anything nothing always never only from them their his she mum dad mother father sister brother grandma grandpa friend wife husband children boy girl woman people dog cat bird birds horse fish house kitchen garden window floor walls shop city town street road river sea trees breakfast dinner supper bread milk tea coffee cheese cake apple eggs food cup book books phone keys shoes coat socks clothes bike boat money song hour hours weeks year years month yesterday summer morning eyes feet teeth mouth hurt hurts rain snow asleep awake tired busy ready hungry thirsty hot dry old big small tall green black white yellow early empty funny delicious lovely beautiful quiet quick slow missing broken shut clean dirty easy strong going coming leaving reading cooking falling boiling sleeping eating drinking working playing walking running waiting looking making doing getting having melting knows knits owns paints sleeps eats drinks works plays walks likes loves wants needs lives says goes went came got made took saw said told found kept sat slept bought broke served down take wait work wishes late".split(" "),
);
const FOREIGN_WORDS = new Set(
  "der die das und ist nicht ich du wir sie ein eine mit auf el los las que por para con una es y je tu nous vous les des est pas une avec pour il gli che non sono een het dat niet ik jij van och att det som inte jag nie jest się na yn yr mae tack takk maten".split(" "),
);
const SHARED_WORDS_IN_ENGLISH_ORDER = /\b(is|was|of) (a|my)\b|\b(is|was) (at|in an?|in bed)\b|\bfull of\b|^my name is\b/;
const FOREIGN_LETTER = /(?![a-z])\p{L}/iu;

export function looksEnglish(sentence: string): boolean {
  if (FOREIGN_LETTER.test(sentence)) return false;
  const words = sentence.toLowerCase().match(/[a-z']+/g) ?? [];
  const english = words.filter((word) => ENGLISH_WORDS.has(word)).length;
  const foreign = words.filter((word) => FOREIGN_WORDS.has(word)).length;
  return (english > 0 && english >= foreign) || (foreign === 0 && SHARED_WORDS_IN_ENGLISH_ORDER.test(words.join(" ")));
}
