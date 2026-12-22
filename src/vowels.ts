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

function toProfile(levels: Float64Array): Float64Array {
  let top = -Infinity;
  for (const level of levels) top = Math.max(top, level);
  const floor = top - DYNAMIC_RANGE_DB;
  let sum = 0;
  for (let band = 0; band < BAND_COUNT; band += 1) {
    levels[band] = Math.max(floor, levels[band]);
    sum += levels[band];
  }
  for (let band = 0; band < BAND_COUNT; band += 1) levels[band] -= sum / BAND_COUNT;
  return levels;
}

function templateFor(formants: readonly number[]): Float64Array {
  const levels = new Float64Array(BAND_COUNT).map((_, band) => {
    let peak = -Infinity;
    for (let frequency = BAND_EDGES_HZ[band]; frequency < BAND_EDGES_HZ[band + 1]; frequency += TEMPLATE_STEP_HZ) {
      peak = Math.max(peak, envelopeDb(frequency, formants));
    }
    return peak;
  });
  return toProfile(levels);
}

const TEMPLATES = Object.fromEntries(SHAPES.map((shape) => [shape, templateFor(FORMANTS[shape])])) as Record<VowelShape, Float64Array>;

function peakBetween({ decibels, binHz }: Spectrum, fromHz: number, toHz: number): number {
  const end = Math.min(decibels.length, Math.ceil(toHz / binHz));
  let peak = -Infinity;
  for (let bin = Math.ceil(fromHz / binHz); bin < end; bin += 1) {
    if (decibels[bin] > peak) peak = decibels[bin];
  }
  return peak;
}

function distance(a: Float64Array, b: Float64Array): number {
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
  private readonly voice = new Map<VowelShape, Float64Array>();
  private readonly measured = new Float64Array(BAND_COUNT);
  private readonly corrected = new Float64Array(BAND_COUNT);
  private readonly offset = new Float64Array(BAND_COUNT);

  hear(spectrum: Spectrum): Heard {
    for (let band = 0; band < BAND_COUNT; band += 1) this.measured[band] = peakBetween(spectrum, BAND_EDGES_HZ[band], BAND_EDGES_HZ[band + 1]);
    let lowest = -Infinity;
    for (let band = 0; band < LOW_BANDS; band += 1) lowest = Math.max(lowest, this.measured[band]);
    let loudest = lowest;
    for (let band = LOW_BANDS; band < BAND_COUNT; band += 1) loudest = Math.max(loudest, this.measured[band]);
    const hiss = peakBetween(spectrum, HISS_FROM_HZ, HISS_TO_HZ);
    if (!(Math.max(loudest, hiss) >= SILENT_DB)) return { kind: "silent" };
    if (hiss > lowest) return { kind: "noise" };
    toProfile(this.measured);
    return this.classify(spectrum);
  }

  private classify(spectrum: Spectrum): Heard {
    const nearest = this.nearestTemplate();
    const shape = isOoOrIh(spectrum, nearest) ? ooOrIh(spectrum) : nearest;
    if (shape === null) return { kind: "unsure" };
    this.learn(shape);
    return { kind: "vowel", shape };
  }

  private nearestTemplate(): VowelShape | null {
    this.measureVoiceOffset();
    for (let band = 0; band < BAND_COUNT; band += 1) this.corrected[band] = this.measured[band] - this.offset[band];
    let best: VowelShape | null = null;
    let bestApart = Infinity;
    let secondApart = Infinity;
    for (const shape of SHAPES) {
      const apart = distance(this.corrected, TEMPLATES[shape]);
      if (apart < bestApart) {
        secondApart = bestApart;
        bestApart = apart;
        best = shape;
      } else if (apart < secondApart) secondApart = apart;
    }
    return bestApart > MAX_DISTANCE_DB || secondApart - bestApart < MIN_LEAD_DB ? null : best;
  }

  private measureVoiceOffset(): void {
    this.offset.fill(0);
    if (this.voice.size < MIN_HEARD_SHAPES) return;
    for (const [shape, average] of this.voice) {
      for (let band = 0; band < BAND_COUNT; band += 1) this.offset[band] += (average[band] - TEMPLATES[shape][band]) / this.voice.size;
    }
    for (let band = 0; band < BAND_COUNT; band += 1) this.offset[band] = Math.max(-MAX_VOICE_OFFSET_DB, Math.min(MAX_VOICE_OFFSET_DB, this.offset[band]));
  }

  private learn(shape: VowelShape): void {
    const average = this.voice.get(shape);
    if (!average) {
      this.voice.set(shape, this.measured.slice());
      return;
    }
    for (let band = 0; band < BAND_COUNT; band += 1) average[band] += (this.measured[band] - average[band]) * LEARN_RATE;
  }
}
