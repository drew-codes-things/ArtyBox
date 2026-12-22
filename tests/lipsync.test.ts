import { describe, expect, it, vi } from "vitest";
import { AudioQueue } from "../src/audio";
import { Conversation } from "../src/conversation";
import { MouthDriver, type VolumeSource } from "../src/mouth";
import { CLOSE_MS, OPEN_MS, fitMouth, limitMouth, nearestShapes, smileOpening, soundedMouth } from "../src/mouthshape";
import { GrowingMouthTrack, SentenceMouth, buildMouthTrack } from "../src/mouthtrack";
import { englishSounds, looksEnglish } from "../src/phonetics";
import { OTHER_SENTENCES, SHORT_ENGLISH_SENTENCES } from "./helpers/sentences";
import { CLOSED_MOUTH, TextTimedSpeech, buildTimeline, timelineDurationMs, type MouthWeights, type TimedViseme } from "../src/visemes";
import { VoicedSpeech } from "../src/voiced";
import { VowelListener, type Spectrum, type VowelShape } from "../src/vowels";
import { installProgressEvent, makeRig, placeholderVrm } from "./helpers/addon-rig";

const SAMPLE_RATE = 48000;
const SIZE = 1024;
const BIN_HZ = SAMPLE_RATE / SIZE;
const FRAME_MS = 1000 / 60;
const SPOKEN_VOWELS: Record<VowelShape, [number, number, number]> = {
  aa: [730, 1090, 2440],
  ih: [270, 2290, 3010],
  ou: [300, 870, 2240],
  ee: [530, 1840, 2480],
  oh: [500, 880, 2500],
};
const VOWELS = Object.keys(SPOKEN_VOWELS) as VowelShape[];

function formantGain(frequency: number, formants: number[]): number {
  return formants.reduce((gain, formant, index) => {
    const width = [80, 100, 160][index];
    return gain * ((formant * formant) / Math.hypot(formant * formant - frequency * frequency, width * frequency));
  }, 1);
}

function spectrumOf(samples: Float64Array): Spectrum {
  const decibels = new Float32Array(SIZE / 2);
  for (let bin = 0; bin < decibels.length; bin += 1) {
    let real = 0;
    let imaginary = 0;
    for (let index = 0; index < SIZE; index += 1) {
      const window = 0.42 - 0.5 * Math.cos((2 * Math.PI * index) / SIZE) + 0.08 * Math.cos((4 * Math.PI * index) / SIZE);
      real += samples[index] * window * Math.cos((2 * Math.PI * bin * index) / SIZE);
      imaginary -= samples[index] * window * Math.sin((2 * Math.PI * bin * index) / SIZE);
    }
    decibels[bin] = 20 * Math.log10(Math.hypot(real, imaginary) / SIZE);
  }
  return { decibels, binHz: BIN_HZ };
}

const synthesised = new Map<string, Spectrum>();

function voiced(formants: number[], pitch: number): Spectrum {
  const key = `${formants.join("/")}@${pitch}`;
  const known = synthesised.get(key) ?? synthesise(formants, pitch);
  synthesised.set(key, known);
  return known;
}

function synthesise(formants: number[], pitch: number): Spectrum {
  const samples = new Float64Array(SIZE);
  for (let harmonic = pitch; harmonic < 5000; harmonic += pitch) {
    const amplitude = (0.02 * formantGain(harmonic, formants)) / Math.max(1, harmonic / 400);
    for (let index = 0; index < SIZE; index += 1) samples[index] += amplitude * Math.sin((2 * Math.PI * harmonic * index) / SAMPLE_RATE + harmonic);
  }
  return spectrumOf(samples);
}

const PITCHES = [100, 140, 180, 220, 260];
const OO_VOICES = [[300, 870, 2240], [320, 1100, 2300], [320, 1300, 2300], [350, 1500, 2400], [320, 1500, 2300], [300, 1650, 2400]];
const IH_VOICES = [[270, 2290, 3010], [310, 2790, 3310], [390, 1990, 2550], [300, 2100, 2900]];

function heardShares(voices: number[][], shape: VowelShape): number {
  let right = 0;
  for (const formants of voices) {
    for (const pitch of PITCHES) {
      const heard = new VowelListener().hear(voiced(formants, pitch));
      if (heard.kind === "vowel" && heard.shape === shape) right += 1;
    }
  }
  return right / (voices.length * PITCHES.length);
}

function hiss(): Spectrum {
  let state = 7;
  let previous = 0;
  const samples = new Float64Array(SIZE).map(() => {
    state = (state * 16807) % 2147483647;
    const white = state / 2147483647 - 0.5;
    const high = white - previous;
    previous = white;
    return high * 0.2;
  });
  return spectrumOf(samples);
}

function flat(decibels: number): Spectrum {
  return { decibels: new Float32Array(SIZE / 2).fill(decibels), binHz: BIN_HZ };
}

const open = (mouth: MouthWeights): number => Math.max(...Object.values(mouth));
const shapeOf = (entry: TimedViseme | null): string => entry?.shape ?? "none";
const text = (word: string): string => englishSounds(word).map((sound) => sound.shape).join(" ");

describe("English sounds", () => {
  it("reads digraphs as one sound", () => {
    expect(text("moon")).toBe("closed ou ih");
    expect(text("see")).toBe("ih ih");
    expect(text("sea")).toBe(text("see"));
    expect(text("out")).toBe("aa ou ih");
    expect(englishSounds("she")).toHaveLength(2);
    expect(englishSounds("chat")).toHaveLength(3);
    expect(englishSounds("this")).toHaveLength(3);
  });

  it("leaves silent letters out and stretches the vowel before a silent e", () => {
    expect(text("make")).toBe("closed ee ih aa");
    expect(text("home")).toBe("aa oh closed");
    expect(text("knee")).toBe("ih ih");
    expect(text("liked")).toBe("ih aa ih aa ih");
    expect(englishSounds("he")).toHaveLength(2);
  });

  it("shuts the lips for m, b and p and nearly shuts them for f and v", () => {
    for (const letter of ["m", "b", "p"]) expect(englishSounds(letter)).toMatchObject([{ shape: "closed", lipsShut: true }]);
    for (const letter of ["f", "v"]) expect(englishSounds(letter)[0].strength).toBeLessThanOrEqual(0.1);
  });

  it("leaves other languages to the letter rule", () => {
    expect(looksEnglish("The weather is nice today.")).toBe(true);
    expect(looksEnglish("Hello there!")).toBe(true);
    for (const sentence of ["Ich bin nicht sicher.", "Je ne sais pas.", "Où est la gare ?", "Привет, как дела?", "Kurdish makes long wandering sentences without familiar words"]) {
      expect(looksEnglish(sentence)).toBe(false);
    }
    const sentence = "Das ist nicht meine Katze.";
    expect(buildMouthTrack(sentence, 50)).toEqual(buildTimeline(sentence, 50));
  });
});

const SHORT_FOREIGN = [
  "Hola amigo", "Muchas gracias", "Buenos dias", "No lo se", "Vale, claro", "Hasta luego",
  "Grazie mille", "Va bene", "Ciao bella", "Come stai?", "Buona notte", "A domani",
  "Guten Morgen", "Danke dir", "Alles klar", "Was ist das?", "Bis bald", "Sehr gerne",
  "Merci beaucoup", "Bonne nuit", "Salut toi", "Comme tu veux", "De rien", "A demain",
  "Terima kasih", "Selamat pagi", "Apa kabar", "Sampai jumpa", "Baik sekali", "Tidak apa",
  "Arigatou ne", "Ohayou gozaimasu", "Sore wa nani", "Mata ashita", "Genki desu ka", "Ii desu yo",
];
const SHORT_ENGLISH = ["Hello there", "Sure thing", "Good night", "Thank you", "See you soon", "I'm here", "Why not?", "Good morning!", "It's done."];

describe("short phrases", () => {
  it.each(SHORT_FOREIGN)("reads %s by the letter rule", (phrase) => {
    expect(looksEnglish(phrase)).toBe(false);
    expect(buildMouthTrack(phrase, 50)).toEqual(buildTimeline(phrase, 50));
  });

  it.each(SHORT_ENGLISH)("reads %s as English", (phrase) => {
    expect(looksEnglish(phrase)).toBe(true);
  });
});

const WEAKLY_ENGLISH = ["Paris is a city in France.", "My cat was asleep.", "Is that one of mine?"];
const WEAK_BUT_NOT_ENGLISH = ["Torno a casa in macchina.", "Het is in orde.", "Was ist in der Kiste?", "Is goed.", "Is, is, is."];

describe("words that other languages use too", () => {
  it.each(WEAKLY_ENGLISH)("reads %s as English", (sentence) => {
    expect(looksEnglish(sentence)).toBe(true);
  });

  it.each(WEAK_BUT_NOT_ENGLISH)("does not take %s for English", (sentence) => {
    expect(looksEnglish(sentence)).toBe(false);
  });

  it("never calls a sentence with a foreign letter English", () => {
    expect(looksEnglish("The café is nice.")).toBe(false);
  });

  it("needs a known word, and at least as many English ones as foreign ones", () => {
    for (const sentence of ["", "3.5", "Zzz."]) expect(looksEnglish(sentence)).toBe(false);
    expect(looksEnglish("the und")).toBe(true);
    expect(looksEnglish("the und der")).toBe(false);
  });
});

const FOREIGN_WITH_SHARED_WORDS = [
  "Amsterdam is in Nederland", "Wat is in de doos?", "Dat was in mei", "Het is koud", "Of was het gisteren?", "Jan is in de tuin", "Ze was in Utrecht", "Waar is mijn fiets?", "Alles is goed", "Hij was boos",
  "Was passiert in Berlin?", "Was machst du?", "Was gibt es Neues?", "Er was in Hamburg", "Was kostet das in Euro?", "In Ordnung", "Was willst du in Rom?", "Warum ist er hier?", "Was los in Bonn?", "Na, was geht?",
  "A my idziemy do domu", "A my co?", "Czekamy na was", "My was kochamy", "A was tu nie ma", "My tu zostaniemy", "Kot jest w domu", "A my w kinie", "Dobranoc wszystkim", "A on tam stoi",
  "A my fydd yn mynd", "Sut wyt ti heddiw?", "Mae o yn y ty", "Dw i yn byw yn Aber", "Bore da a hwyl", "Is law y bont", "A oes heddwch?", "Diolch yn fawr", "Mae a wnelo ag arian",
  "Voy a casa", "Vamos a ver", "A mi me gusta", "Mi casa es tu casa", "Hola a todos", "Llego a las dos", "Vive in situ", "Gracias a ti", "Estoy a punto", "A veces llueve",
  "Torno a casa in macchina", "Vivo a Roma in centro", "Andiamo a Pisa in treno", "A dopo, ciao", "Sono in ritardo", "Vado a letto", "In bocca al lupo", "A presto in ufficio", "Siamo a Bari in ferie", "Penso a te",
];
const PLAIN_ENGLISH = [
  "Paris is a city in France.", "My cat was asleep.", "Is that one of mine?", "Hello there", "Sure thing", "Good night", "Thank you", "See you soon", "I'm here", "Why not?",
  "Good morning!", "It's done.", "London is a big place.", "That was a long day.", "My dog is asleep.", "It is a lot of work.", "This is my house.", "He is a kind man.", "It was my fault.", "Bob is my best friend.",
  "Rome was a great empire.", "One of my books.", "My mum is a nurse.", "The box is empty.", "Where is it?", "She was tired.", "What a day!", "Is it open?", "Jane is a doctor in Leeds.", "My train was late.",
  "Most of it is gone.", "It costs a lot of money.", "Cork is a port.", "My sister was born in May.",
  "Tom was in a hurry.", "A cup of tea.", "Dinner is in an hour.", "Venice is full of water.", "Ben was at work in York.", "Time is money.",
];

describe("telling short English from other languages", () => {
  it.each(FOREIGN_WITH_SHARED_WORDS)("does not take %s for English", (sentence) => {
    expect(looksEnglish(sentence)).toBe(false);
  });

  it.each(PLAIN_ENGLISH)("reads %s as English", (sentence) => {
    expect(looksEnglish(sentence)).toBe(true);
  });
});

const ENGLISH_STILL_MISSED = ["Let us go.", "Fine by me.", "Of course.", "No problem."];
const OTHER_STILL_TAKEN: string[] = [];
const otherSentences = Object.values(OTHER_SENTENCES).flat();

describe("a table of short sentences", () => {
  it("holds 80 English and 80 others from at least 12 languages", () => {
    expect([SHORT_ENGLISH_SENTENCES.length, otherSentences.length]).toEqual([80, 80]);
    expect(Object.keys(OTHER_SENTENCES).length).toBeGreaterThanOrEqual(12);
  });

  it("takes all but the listed English sentences as English", () => {
    expect(SHORT_ENGLISH_SENTENCES.filter((sentence) => !looksEnglish(sentence))).toEqual(ENGLISH_STILL_MISSED);
  });

  it("takes none of the other sentences as English", () => {
    expect(otherSentences.filter(looksEnglish)).toEqual(OTHER_STILL_TAKEN);
  });
});

describe("where a long reply is cut into parts", () => {
  const isSettled = (reply: string): boolean => {
    const growing = new GrowingMouthTrack();
    const first = growing.build(reply, buildTimeline(reply, 50), 50)[0];
    return growing.build(`${reply}x`, buildTimeline(`${reply}x`, 50), 50)[0] === first;
  };

  it("cuts at a space after the end of a sentence, not after any other word", () => {
    expect(isSettled("moo. ")).toBe(true);
    expect(isSettled("moo, ")).toBe(false);
  });

  it("cuts at a space once a sentence has grown long", () => {
    expect(isSettled("moo ".repeat(100))).toBe(true);
    expect(isSettled("moo ".repeat(99))).toBe(false);
  });

  it("cuts a very long word, but never through an emoji", () => {
    expect(isSettled("a".repeat(800))).toBe(true);
    expect(isSettled("a".repeat(799))).toBe(false);
    const reply = `a${"😀".repeat(450)}`;
    expect(buildMouthTrack(reply, 50)).toHaveLength(buildTimeline(reply, 50).length);
  });

  it("places a later part by characters, not by the units of an emoji", () => {
    const reply = "😀. Ich.";
    expect(buildMouthTrack(reply, 50)[3].startMs).toBeCloseTo(buildTimeline(reply, 50)[3].startMs);
  });
});

describe("long text", () => {
  const streamed = (reply: string): TextTimedSpeech => {
    const speech = new TextTimedSpeech(50);
    for (let start = 0; start < reply.length; start += 4) speech.append(reply.slice(start, start + 4));
    return speech;
  };
  const elapsedMs = (work: () => void): number => {
    const started = performance.now();
    work();
    return performance.now() - started;
  };

  it("takes a long run of dots in one piece without stalling", () => {
    expect(elapsedMs(() => new TextTimedSpeech(50).append(".".repeat(50000)))).toBeLessThan(2000);
  });

  it("takes a long run of dots in small pieces without stalling", () => {
    expect(elapsedMs(() => streamed(".".repeat(4000)))).toBeLessThan(2000);
  });

  it("takes time in step with the length of a long reply with no punctuation", () => {
    const fastestMs = (repeats: number): number => {
      const reply = "the moon ".repeat(repeats);
      const timeline = buildTimeline(reply, 50);
      const grow = (): void => {
        const growing = new GrowingMouthTrack();
        for (let end = 4; end < reply.length + 4; end += 4) growing.build(reply.slice(0, end), timeline, 50);
      };
      return Math.min(...Array.from({ length: 3 }, () => elapsedMs(grow)));
    };
    expect(fastestMs(1200) / fastestMs(300)).toBeLessThan(9);
  });

  it.each(["the moon and you ".repeat(200), "a".repeat(2000), "😀".repeat(900), "Hello there.\n".repeat(80)])("builds the same long track in pieces as at once", (reply) => {
    const growing = new GrowingMouthTrack();
    let track: TimedViseme[] = [];
    for (let end = 7; end < reply.length + 7; end += 7) track = growing.build(reply.slice(0, end), buildTimeline(reply.slice(0, end), 50), 50);
    const whole = buildMouthTrack(reply, 50);
    expect(track.map((entry) => entry.shape)).toEqual(whole.map((entry) => entry.shape));
    expect(timelineDurationMs(track)).toBeCloseTo(timelineDurationMs(whole));
  });
});

describe("buildMouthTrack", () => {
  it("keeps the length of the letter timeline, with vowels longer than consonants and no gap between words", () => {
    const sentence = "Please see the moon.";
    const track = buildMouthTrack(sentence, 50);
    expect(timelineDurationMs(track)).toBeCloseTo(timelineDurationMs(buildTimeline(sentence, 50)));
    const gaps = track.slice(1).filter((entry, index) => entry.startMs - track[index].endMs > 1e-6);
    expect(gaps).toEqual([]);
    const length = (entry: TimedViseme) => entry.endMs - entry.startMs;
    const moon = track.slice(-4, -1);
    expect(length(moon[1])).toBeGreaterThan(length(moon[2]));
  });

  it("builds the same track when the text arrives in pieces", () => {
    const reply = "I see the moon. It is 3.5 times smaller!\nAh 😀 yes. Ich bin hier. Home again";
    const growing = new GrowingMouthTrack();
    for (let end = 1; end <= reply.length; end += 3) growing.build(reply.slice(0, end), buildTimeline(reply.slice(0, end), 50), 50);
    const track = growing.build(reply, buildTimeline(reply, 50), 50);
    const whole = buildMouthTrack(reply, 50);
    expect(track.map((entry) => entry.shape)).toEqual(whole.map((entry) => entry.shape));
    track.forEach((entry, index) => expect(entry.startMs).toBeCloseTo(whole[index].startMs));
  });

  it("blends from one shape to the next", () => {
    const speech = new TextTimedSpeech(100);
    speech.append("ao");
    speech.advance(95);
    const mouth = speech.mouth();
    expect(mouth.aa).toBeGreaterThan(0);
    expect(mouth.oh).toBeGreaterThan(0);
  });

  it("closes in the pause after a sentence", () => {
    const speech = new TextTimedSpeech(100);
    speech.append("So. Go");
    speech.advance(410);
    expect(open(speech.mouth())).toBe(0);
  });
});

describe("VowelListener", () => {
  it.each([120, 220])("hears the five vowels at %i Hz", (pitch) => {
    for (const shape of VOWELS) expect(new VowelListener().hear(voiced(SPOKEN_VOWELS[shape], pitch))).toEqual({ kind: "vowel", shape });
  });

  it("keeps hearing a long held vowel", () => {
    const listener = new VowelListener();
    const sound = voiced(SPOKEN_VOWELS.aa, 120);
    for (let frame = 0; frame < 600; frame += 1) expect(listener.hear(sound)).toEqual({ kind: "vowel", shape: "aa" });
  });

  it("learns a voice with a duller tone while it speaks", () => {
    const dull = (spectrum: Spectrum): Spectrum => ({ ...spectrum, decibels: spectrum.decibels.map((level, bin) => level - (7 * bin * BIN_HZ) / 3000) });
    const listener = new VowelListener();
    for (let turn = 0; turn < 20; turn += 1) for (const shape of VOWELS) listener.hear(dull(voiced(SPOKEN_VOWELS[shape], 120)));
    for (const shape of VOWELS) expect(listener.hear(dull(voiced(SPOKEN_VOWELS[shape], 120)))).toEqual({ kind: "vowel", shape });
  });

  it("hears a fronted oo as oo and an ih as ih from 100 to 260 Hz", () => {
    expect(heardShares(OO_VOICES, "ou")).toBeGreaterThan(0.95);
    expect(heardShares(IH_VOICES, "ih")).toBeGreaterThan(0.85);
  });

  it("makes no new arrays while it listens", () => {
    const listener = new VowelListener();
    const sounds = [voiced(SPOKEN_VOWELS.aa, 120), voiced(SPOKEN_VOWELS.ee, 120)];
    for (const sound of sounds) listener.hear(sound);
    const spies = [vi.spyOn(Array, "from"), vi.spyOn(Array.prototype, "map"), vi.spyOn(Array.prototype, "sort"), vi.spyOn(Array.prototype, "slice")];
    for (const sound of sounds) listener.hear(sound);
    const [from, map, sort, slice] = spies;
    const made = [from.mock.calls.length, map.mock.calls.length, sort.mock.calls.length, slice.mock.calls.length];
    vi.restoreAllMocks();
    expect(made).toEqual([0, 0, 0, 0]);
  });

  it("tells silence and hiss apart and does not guess at a sound with no formants", () => {
    const listener = new VowelListener();
    expect(listener.hear(flat(-Infinity))).toEqual({ kind: "silent" });
    expect(listener.hear(hiss())).toEqual({ kind: "noise" });
    expect(listener.hear(flat(-40))).toEqual({ kind: "unsure" });
  });
});

describe("sound blended with the words", () => {
  it("falls back to loudness only when unsure and no words are known", () => {
    expect(soundedMouth({ kind: "unsure" }, null)).toEqual({ ...CLOSED_MOUTH, aa: 0.9 });
  });

  it("takes the written shape when unsure and shuts the lips on m, b and p", () => {
    const vowelSound = buildMouthTrack("the moo", 100).find((entry) => entry.shape === "ou")!;
    const lips = buildMouthTrack("the mom", 100).find((entry) => entry.lipsShut)!;
    expect(soundedMouth({ kind: "unsure" }, vowelSound).ou).toBeGreaterThan(0);
    expect(soundedMouth({ kind: "unsure" }, buildMouthTrack("tea", 100)[0])).toEqual({ ...CLOSED_MOUTH, aa: 0.9 });
    expect(open(soundedMouth({ kind: "vowel", shape: "aa" }, lips))).toBeLessThan(0.1);
    expect(open(soundedMouth({ kind: "silent" }, vowelSound))).toBe(0);
  });

  it("follows the text in order and lets the sound move the timing", () => {
    const sentence = "so we saw all, yes";
    const early = new SentenceMouth(sentence, 100);
    const plain = new SentenceMouth(sentence, 100);
    let heardAhead: TimedViseme | null = null;
    for (let frame = 0; frame < 20; frame += 1) heardAhead = early.soundAt(0.2, "ih");
    expect(shapeOf(heardAhead)).toBe("ih");
    expect(shapeOf(plain.soundAt(0.2, null))).not.toBe("ih");
  });

  it("is offered for the sentence being played, using the clip length", async () => {
    let position = 0;
    const speech = new VoicedSpeech({
      player: { enqueue: async () => 2, isPlaying: () => true, position: () => position, canPlay: () => true, stop: () => undefined },
      fetchVoice: async () => ({ kind: "audio", audio: new ArrayBuffer(8) }),
      voiceKey: () => "voice",
    });
    speech.reset();
    speech.append("Moo ah, yes.");
    speech.end();
    expect(speech.textSound(null)).toBeNull();
    await Promise.resolve();
    speech.advance(1);
    await Promise.resolve();
    position = 0.3;
    expect(shapeOf(speech.textSound(null))).toBe("ou");
    position = 0.6;
    expect(shapeOf(speech.textSound(null))).toBe("aa");
    speech.stop();
    expect(speech.textSound(null)).toBeNull();
  });
});

describe("mouth limits", () => {
  it("opens and closes no faster than a mouth can", () => {
    const wide = { ...CLOSED_MOUTH, aa: 0.9 };
    expect(limitMouth(CLOSED_MOUTH, wide, 9).aa).toBeCloseTo(9 / OPEN_MS);
    expect(limitMouth(wide, CLOSED_MOUTH, 15).aa).toBeCloseTo(0.9 - 15 / CLOSE_MS);
    expect(limitMouth(wide, CLOSED_MOUTH, 1000)).toEqual(CLOSED_MOUTH);
  });

  it("keeps each weight and their sum between 0 and 1", () => {
    const mouth = fitMouth({ aa: 2, ih: -1, ou: Number.NaN, ee: 0.8, oh: 0.7 });
    expect(Object.values(mouth).every((weight) => weight >= 0 && weight <= 1)).toBe(true);
    expect(Object.values(mouth).reduce((sum, weight) => sum + weight)).toBeLessThanOrEqual(1 + 1e-9);
  });

  it("opens less under a big smile", () => {
    expect(smileOpening({ emotion: "laughing", strength: 1 })).toBeCloseTo(0.6);
    expect(smileOpening({ emotion: "sad", strength: 1 })).toBe(1);
  });

  it("gives a shape the model lacks to the nearest one it has", () => {
    const only = { aa: { binds: [{}] }, ou: { binds: [{}] }, ee: { binds: [] } };
    const mouth = nearestShapes({ aa: 0, ih: 0.3, ou: 0, ee: 0.2, oh: 0.4 }, only);
    expect(mouth).toEqual({ aa: 0.5, ih: 0, ou: 0.4, ee: 0, oh: 0 });
    const any = { ...CLOSED_MOUTH, ee: 0.5 };
    expect(nearestShapes(any, undefined)).toEqual(any);
  });
});

function playing(spectrum: () => Spectrum | null, volume = () => 0.3): VolumeSource {
  return { isPlaying: () => true, volume, spectrum };
}

const quiet = new TextTimedSpeech();

function settle(driver: MouthDriver): MouthWeights {
  let mouth = driver.frame(FRAME_MS);
  for (let frame = 0; frame < 30; frame += 1) mouth = driver.frame(FRAME_MS);
  return mouth;
}

describe("MouthDriver with sound shapes", () => {
  it("opens the vowel it hears and shuts at once on stop", () => {
    const sound = voiced(SPOKEN_VOWELS.ou, 120);
    const driver = new MouthDriver(playing(() => sound), quiet);
    const mouth = settle(driver);
    expect(mouth.ou).toBeGreaterThan(0.5);
    expect(mouth.aa).toBe(0);
    driver.stop();
    expect(driver.frame(FRAME_MS)).toEqual(CLOSED_MOUTH);
    expect(driver.level()).toBe(0);
  });

  it("does not analyse silence or a hidden page", () => {
    const spectrum = vi.fn(() => flat(-40));
    settle(new MouthDriver(playing(spectrum, () => 0), quiet));
    const hidden = settle(new MouthDriver(playing(spectrum), quiet, () => true));
    expect(spectrum).not.toHaveBeenCalled();
    expect(hidden.aa).toBeGreaterThan(0);
  });

  it("closes smoothly to fully shut when the sound ends", () => {
    let isPlaying = true;
    const driver = new MouthDriver({ isPlaying: () => isPlaying, volume: () => 0.3 }, quiet);
    settle(driver);
    isPlaying = false;
    expect(driver.frame(FRAME_MS).aa).toBeGreaterThan(0);
    expect(settle(driver)).toEqual(CLOSED_MOUTH);
  });

  it("opens less while a happy reply is shown", () => {
    const widest = (reply: string): number => {
      const conversation = new Conversation({
        audio: { isPlaying: () => true, volume: () => 0.3, stop: () => undefined },
        stream: async function* () {},
        events: { onState: () => undefined, onCaption: () => undefined, onTool: () => undefined, onTurnStart: () => undefined, onError: () => undefined },
      });
      conversation.say(reply, [{ type: "emotion", name: reply.endsWith("!") ? "laughing" : "calm", strength: 1, seconds: 15 }]);
      let most = 0;
      for (let frame = 0; frame < 40; frame += 1) most = Math.max(most, conversation.tick(FRAME_MS).mouth.aa);
      return most;
    };
    expect(widest("Hurray and hurray and hurray!")).toBeLessThan(widest("Hurray and hurray and hurray.") * 0.9);
  });
});

describe("AudioQueue spectrum", () => {
  it("gives nothing while the context is suspended or nothing plays, and leaves the sound path alone", async () => {
    const connected: unknown[] = [];
    const read = vi.fn();
    const context = {
      state: "running",
      sampleRate: SAMPLE_RATE,
      currentTime: 0,
      destination: {},
      createAnalyser: () => ({ fftSize: 0, smoothingTimeConstant: 0, connect: (node: unknown) => connected.push(node), getFloatFrequencyData: read }),
      createGain: () => ({ gain: { value: 1 }, connect: () => undefined }),
      createBufferSource: () => ({ connect: () => undefined, start: () => undefined, stop: () => undefined }),
      decodeAudioData: async () => ({ duration: 1 }),
    };
    const queue = new AudioQueue(() => context as unknown as AudioContext);
    queue.unlock();
    expect(queue.spectrum()).toBeNull();
    await queue.enqueue(new ArrayBuffer(4));
    expect(queue.spectrum()?.binHz).toBe(BIN_HZ);
    context.state = "suspended";
    expect(queue.spectrum()).toBeNull();
    expect(read).toHaveBeenCalledOnce();
    expect(connected).toHaveLength(1);
  });
});

describe("a model that lacks mouth shapes", () => {
  it("is driven through the shape it has", async () => {
    installProgressEvent();
    const { avatar } = makeRig();
    await avatar.loadFromFile(new File([(await placeholderVrm()) as Uint8Array<ArrayBuffer>], "pal.vrm"));
    const values = new Map<string, number>();
    const manager = { expressionMap: { aa: { binds: [{}] } }, setValue: (name: string, value: number) => values.set(name, value), update: () => undefined };
    Object.assign(avatar.vrm!, { expressionManager: manager });
    avatar.setMouth({ ...CLOSED_MOUTH, oh: 0.6 });
    avatar.update(1 / 60);
    expect(values.get("aa")).toBe(0.6);
  });
});

const startedVoice = async (position: () => number, seconds: () => Promise<number> = async () => 2): Promise<VoicedSpeech> => {
  const speech = new VoicedSpeech({
    player: { enqueue: seconds, isPlaying: () => true, position, canPlay: () => true, stop: () => undefined },
    fetchVoice: async () => ({ kind: "audio", audio: new ArrayBuffer(8) }),
    voiceKey: () => "voice",
  });
  speech.reset();
  speech.append("Moo ah.");
  speech.end();
  await Promise.resolve();
  speech.advance(1);
  await Promise.resolve();
  return speech;
};

describe("guards", () => {
  const sound = () => voiced(SPOKEN_VOWELS.ou, 120);

  it("opens less for a quiet sound", () => {
    const widest = (volume: number) => settle(new MouthDriver(playing(sound, () => volume), quiet)).ou;
    expect(widest(0.07)).toBeCloseTo(0.7 * 0.3);
    expect(widest(0.3)).toBeCloseTo(0.7);
  });

  it("starts the next clip from a shut mouth", () => {
    let isPlaying = true;
    const driver = new MouthDriver({ isPlaying: () => isPlaying, volume: () => 0.3 }, quiet);
    settle(driver);
    isPlaying = false;
    settle(driver);
    isPlaying = true;
    driver.frame(FRAME_MS);
    expect(driver.level()).toBeCloseTo(0.6 * 0.9);
  });

  it("forgets the open mouth on stop", () => {
    const driver = new MouthDriver(playing(sound), quiet);
    settle(driver);
    driver.stop();
    driver.resume();
    expect(driver.frame(0)).toEqual(CLOSED_MOUTH);
  });

  it("reports no level while halted", () => {
    let isPlaying = true;
    const driver = new MouthDriver({ isPlaying: () => isPlaying, volume: () => 0.3 }, quiet);
    driver.stop();
    isPlaying = true;
    expect(driver.level()).toBe(0);
    driver.resume();
    settle(driver);
    driver.stop();
    expect(driver.level()).toBe(0);
  });

  it("limits one weight to 1 before sharing out the total", () => {
    expect(fitMouth({ ...CLOSED_MOUTH, aa: 3, oh: 1 })).toEqual({ ...CLOSED_MOUTH, aa: 0.5, oh: 0.5 });
  });

  it("does not move when time runs backwards", () => {
    const half = { ...CLOSED_MOUTH, aa: 0.5 };
    expect(limitMouth(half, { ...CLOSED_MOUTH, oh: 0.9 }, -40)).toEqual(half);
  });

  it("keeps the sum within 1 after moving shapes to the nearest", () => {
    const mouth = nearestShapes({ ...CLOSED_MOUTH, ih: 0.8, ee: 0.8 }, { aa: { binds: [{}] } });
    expect(mouth).toEqual({ ...CLOSED_MOUTH, aa: 1 });
  });

  it("gives the written vowel a quarter of the mouth when the sound differs", () => {
    const written: TimedViseme = { startMs: 0, endMs: 100, shape: "oh" };
    const mouth = soundedMouth({ kind: "vowel", shape: "aa" }, written);
    expect(mouth.aa).toBeCloseTo(0.9 * 0.75);
    expect(mouth.oh).toBeCloseTo(0.8 * 0.25);
  });

  const teach = (listener: VowelListener, shape: VowelShape, shiftDb: number, bands: number[]) => {
    const voice = (listener as unknown as { voice: Map<VowelShape, Float64Array> }).voice;
    const clean = new VowelListener();
    clean.hear(voiced(SPOKEN_VOWELS[shape], 120));
    const learnt = (clean as unknown as { voice: Map<VowelShape, Float64Array> }).voice.get(shape)!;
    voice.set(shape, learnt.map((level, band) => level + (bands.includes(band) ? shiftDb : 0)));
  };

  const boosted = (spectrum: Spectrum, fromHz: number, toHz: number, db: number): Spectrum => ({
    ...spectrum,
    decibels: spectrum.decibels.map((level, bin) => (bin * BIN_HZ >= fromHz && bin * BIN_HZ < toHz ? level + db : level)),
  });

  it("still hears a vowel when one band holds no sound at all", () => {
    const cut = boosted(voiced(SPOKEN_VOWELS.aa, 120), 2500, 3500, -Infinity);
    expect(new VowelListener().hear(cut)).toEqual({ kind: "vowel", shape: "aa" });
  });

  it("decides between oo and ih by the second formant when the nearest shape is one of them", () => {
    const sound = boosted(boosted(voiced(SPOKEN_VOWELS.ih, 120), 650, 950, 18), 150, 400, -8);
    expect(new VowelListener().hear(sound)).toEqual({ kind: "vowel", shape: "ou" });
  });

  it("asks the same of a low first formant that is not near ee", () => {
    for (const f2 of [1200, 1500]) expect(new VowelListener().hear(voiced([260, f2, 2400], 120))).toEqual({ kind: "vowel", shape: "ou" });
    for (const f2 of [1700, 1800]) expect(new VowelListener().hear(voiced([400, f2, f2 + 700], 120))).toEqual({ kind: "vowel", shape: "ee" });
  });

  it("does not guess between oo and ih when the second formant is in neither place", () => {
    const sound = boosted(voiced(SPOKEN_VOWELS.ih, 120), 800, 1750, 10);
    expect(new VowelListener().hear(sound)).toEqual({ kind: "unsure" });
  });

  it("corrects a voice by a limited amount only", () => {
    const listener = new VowelListener();
    teach(listener, "aa", 200, [0, 1]);
    teach(listener, "oh", 200, [0, 1]);
    expect(listener.hear(voiced(SPOKEN_VOWELS.aa, 120))).toEqual({ kind: "vowel", shape: "aa" });
  });

  it("corrects nothing until it has heard two shapes", () => {
    const listener = new VowelListener();
    teach(listener, "aa", 200, [1, 2, 3]);
    expect(listener.hear(voiced(SPOKEN_VOWELS.oh, 120))).toEqual({ kind: "vowel", shape: "oh" });
  });

  const followed = (sentence: string, share: number, heard: VowelShape[]): TimedViseme | null => {
    const mouth = new SentenceMouth(sentence, 100);
    for (const shape of heard) for (let frame = 0; frame < 40; frame += 1) mouth.soundAt(share, shape);
    return mouth.soundAt(share, null);
  };

  it("moves the words no further than the drift limit", () => {
    const reached = followed("xxxxioaxxxxxxxxxxxxx", 0.155, ["ih", "oh", "aa"]);
    expect(reached?.startMs).toBe(500);
  });

  it("never goes back in the words", () => {
    const mouth = new SentenceMouth("xoxxxxxxxx", 100);
    const before = mouth.soundAt(0.3, null)!;
    let after = before;
    for (let frame = 0; frame < 40; frame += 1) after = mouth.soundAt(0.3, "oh")!;
    expect(after.startMs).toBeGreaterThanOrEqual(before.startMs);
  });

  it("offers no words for a clip that was cut short", async () => {
    const speech = await startedVoice(() => 0.6);
    expect(speech.textSound(null)).not.toBeNull();
    speech.silence();
    expect(speech.textSound(null)).toBeNull();
  });

  it("shuts the mouth as soon as the text is finished", () => {
    const speech = new TextTimedSpeech(100);
    speech.append("ba");
    speech.advance(200);
    expect(speech.isFinished()).toBe(true);
    expect(speech.mouth()).toEqual(CLOSED_MOUTH);
  });
});
