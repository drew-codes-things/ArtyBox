import type { MouthWeights } from "./visemes";

export type VowelShape = keyof MouthWeights;

export interface Spectrum {
  decibels: Float32Array;
  binHz: number;
}

export type Heard = { kind: "vowel"; shape: VowelShape } | { kind: "noise" } | { kind: "silent" } | { kind: "unsure" };

const BAND_EDGES_HZ = [150, 400, 650, 950, 1350, 1800, 2500, 3500];
const BAND_COUNT = BAND_EDGES_HZ.length - 1;
const LOW_BANDS = 4;
const HISS_FROM_HZ = 2500;
const HISS_TO_HZ = 9000;
const SILENT_DB = -80;
const DYNAMIC_RANGE_DB = 45;
const MAX_DISTANCE_DB = 7;
const MIN_LEAD_DB = 0.5;
const MAX_VOICE_OFFSET_DB = 8;
const MIN_HEARD_SHAPES = 2;
const LEARN_RATE = 0.05;
const TEMPLATE_STEP_HZ = 25;
const FIRST_FORMANT_LOW_HZ = [150, 450] as const;
const FIRST_FORMANT_HIGH_HZ = [450, 750] as const;
const BACK_SECOND_FORMANT_HZ = [800, 1750] as const;
const FRONT_SECOND_FORMANT_HZ = [1850, 3200] as const;
const CLOSE_VOWEL_LEAD_DB = 5;
const OO_FROM_DB = 8;
const IH_UP_TO_DB = 3;

const FORMANTS: Record<VowelShape, readonly [number, number, number]> = {
  aa: [750, 1150, 2600],
  ih: [300, 2250, 2950],
  ou: [320, 850, 2300],
  ee: [530, 1850, 2500],
  oh: [520, 900, 2500],
};
const BANDWIDTHS_HZ = [90, 110, 170] as const;
const SOURCE_CORNER_HZ = 400;

const SHAPES = Object.keys(FORMANTS) as VowelShape[];

function envelopeDb(frequency: number, formants: readonly number[]): number {
  let level = -20 * Math.log10(Math.max(1, frequency / SOURCE_CORNER_HZ));
  for (let index = 0; index < formants.length; index += 1) {
    const centre = formants[index] * formants[index];
    level += 20 * Math.log10(centre / Math.hypot(centre - frequency * frequency, BANDWIDTHS_HZ[index] * frequency));
  }
  return level;
}

function toProfile(levels: number[]): number[] {
  const floor = Math.max(...levels) - DYNAMIC_RANGE_DB;
  const lifted = levels.map((level) => Math.max(floor, level));
  const mean = lifted.reduce((sum, level) => sum + level, 0) / lifted.length;
  return lifted.map((level) => level - mean);
}

function templateFor(formants: readonly number[]): number[] {
  const levels = Array.from({ length: BAND_COUNT }, (_, band) => {
    let peak = -Infinity;
    for (let frequency = BAND_EDGES_HZ[band]; frequency < BAND_EDGES_HZ[band + 1]; frequency += TEMPLATE_STEP_HZ) {
      peak = Math.max(peak, envelopeDb(frequency, formants));
    }
    return peak;
  });
  return toProfile(levels);
}

const TEMPLATES = Object.fromEntries(SHAPES.map((shape) => [shape, templateFor(FORMANTS[shape])])) as Record<VowelShape, number[]>;

function peakBetween({ decibels, binHz }: Spectrum, fromHz: number, toHz: number): number {
  const end = Math.min(decibels.length, Math.ceil(toHz / binHz));
  let peak = -Infinity;
  for (let bin = Math.ceil(fromHz / binHz); bin < end; bin += 1) {
    if (decibels[bin] > peak) peak = decibels[bin];
  }
  return peak;
}

function distance(a: number[], b: number[]): number {
  let sum = 0;
  for (let band = 0; band < BAND_COUNT; band += 1) sum += (a[band] - b[band]) ** 2;
  return Math.sqrt(sum / BAND_COUNT);
}

function leadDb(spectrum: Spectrum, over: readonly [number, number], under: readonly [number, number]): number {
  return peakBetween(spectrum, over[0], over[1]) - peakBetween(spectrum, under[0], under[1]);
}

function isOoOrIh(spectrum: Spectrum, nearest: VowelShape | null): boolean {
  if (nearest === "ou" || nearest === "ih") return true;
  return nearest !== "ee" && leadDb(spectrum, FIRST_FORMANT_LOW_HZ, FIRST_FORMANT_HIGH_HZ) > CLOSE_VOWEL_LEAD_DB;
}

function ooOrIh(spectrum: Spectrum): VowelShape | null {
  const backLead = leadDb(spectrum, BACK_SECOND_FORMANT_HZ, FRONT_SECOND_FORMANT_HZ);
  if (backLead >= OO_FROM_DB) return "ou";
  return backLead <= IH_UP_TO_DB ? "ih" : null;
}

export class VowelListener {
  private readonly voice = new Map<VowelShape, number[]>();

  hear(spectrum: Spectrum): Heard {
    const levels = Array.from({ length: BAND_COUNT }, (_, band) => peakBetween(spectrum, BAND_EDGES_HZ[band], BAND_EDGES_HZ[band + 1]));
    const loudest = Math.max(...levels, peakBetween(spectrum, HISS_FROM_HZ, HISS_TO_HZ));
    if (!(loudest >= SILENT_DB)) return { kind: "silent" };
    if (peakBetween(spectrum, HISS_FROM_HZ, HISS_TO_HZ) > Math.max(...levels.slice(0, LOW_BANDS))) return { kind: "noise" };
    return this.classify(spectrum, toProfile(levels));
  }

  private classify(spectrum: Spectrum, measured: number[]): Heard {
    const offset = this.voiceOffset();
    const corrected = measured.map((level, band) => level - offset[band]);
    const [best, second] = SHAPES.map((shape) => ({ shape, apart: distance(corrected, TEMPLATES[shape]) })).sort((a, b) => a.apart - b.apart);
    const nearest = best.apart > MAX_DISTANCE_DB || second.apart - best.apart < MIN_LEAD_DB ? null : best.shape;
    const shape = isOoOrIh(spectrum, nearest) ? ooOrIh(spectrum) : nearest;
    if (shape === null) return { kind: "unsure" };
    this.learn(shape, measured);
    return { kind: "vowel", shape };
  }

  private voiceOffset(): number[] {
    const offset = new Array<number>(BAND_COUNT).fill(0);
    if (this.voice.size < MIN_HEARD_SHAPES) return offset;
    for (const [shape, average] of this.voice) {
      for (let band = 0; band < BAND_COUNT; band += 1) offset[band] += (average[band] - TEMPLATES[shape][band]) / this.voice.size;
    }
    return offset.map((value) => Math.max(-MAX_VOICE_OFFSET_DB, Math.min(MAX_VOICE_OFFSET_DB, value)));
  }

  private learn(shape: VowelShape, measured: number[]): void {
    const average = this.voice.get(shape);
    if (!average) {
      this.voice.set(shape, [...measured]);
      return;
    }
    for (let band = 0; band < BAND_COUNT; band += 1) average[band] += (measured[band] - average[band]) * LEARN_RATE;
  }
}
