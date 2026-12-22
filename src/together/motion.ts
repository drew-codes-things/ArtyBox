export const SWAY_ANGLE = 0.035;
export const CLOCK_CYCLE_SECONDS = 2.8;
export const BEAT_RISE = 1.35;
export const BEAT_FLOOR = 0.02;
export const MIN_BEAT_SECONDS = 0.3;
export const MAX_BEAT_SECONDS = 1.2;
const BEATS_TO_TRUST = 4;
const BEATS_KEPT = 8;
const BEATS_PER_CYCLE = 2;
const AVERAGE_SECONDS = 1;
const SWAY_EASE = 3;

export class BeatTracker {
  private average = 0;
  private sinceBeat = Infinity;
  private intervals: number[] = [];

  push(energy: number, deltaSeconds: number): void {
    this.sinceBeat += deltaSeconds;
    const onset = energy > BEAT_FLOOR && energy > this.average * BEAT_RISE && this.sinceBeat >= MIN_BEAT_SECONDS;
    this.average += (energy - this.average) * Math.min(1, deltaSeconds / AVERAGE_SECONDS);
    if (this.sinceBeat > MAX_BEAT_SECONDS * BEATS_TO_TRUST) this.intervals = [];
    if (!onset) return;
    if (this.sinceBeat <= MAX_BEAT_SECONDS) this.intervals = [...this.intervals, this.sinceBeat].slice(-BEATS_KEPT);
    this.sinceBeat = 0;
  }

  beatSeconds(): number | null {
    if (this.intervals.length < BEATS_TO_TRUST) return null;
    return [...this.intervals].sort((first, second) => first - second)[Math.floor(this.intervals.length / 2)];
  }
}

export interface SwayInput {
  deltaSeconds: number;
  swaying: boolean;
  energy: number | null;
  reducedMotion: boolean;
}

export class Sway {
  private readonly beats = new BeatTracker();
  private phase = 0;
  private strength = 0;

  step({ deltaSeconds, swaying, energy, reducedMotion }: SwayInput): number {
    if (reducedMotion) {
      this.strength = 0;
      return 0;
    }
    if (energy !== null) this.beats.push(energy, deltaSeconds);
    const beat = this.beats.beatSeconds();
    const cycle = beat === null ? CLOCK_CYCLE_SECONDS : beat * BEATS_PER_CYCLE;
    this.phase = (this.phase + deltaSeconds / cycle) % 1;
    this.strength += ((swaying ? 1 : 0) - this.strength) * (1 - Math.exp(-SWAY_EASE * deltaSeconds));
    return Math.sin(this.phase * Math.PI * 2) * SWAY_ANGLE * this.strength;
  }
}

export const FACE_PLAYER_BESIDE = -0.55;
export const FACE_PLAYER_BELOW = -0.3;
export const LOOK_EVERY_MIN_SECONDS = 9;
export const LOOK_EVERY_MAX_SECONDS = 22;
export const LOOK_HOLD_SECONDS = 2;
const LOOK_BACK_SHARE = 0.8;

export class PersonGlance {
  private untilNext: number;
  private holding = 0;

  constructor(private readonly random: () => number) {
    this.untilNext = this.nextWait();
  }

  step(deltaSeconds: number, bodyTurn: number, reducedMotion: boolean): number {
    if (reducedMotion) return 0;
    if (this.holding > 0) {
      this.holding -= deltaSeconds;
    } else {
      this.untilNext -= deltaSeconds;
      if (this.untilNext <= 0) {
        this.holding = LOOK_HOLD_SECONDS;
        this.untilNext = this.nextWait();
      }
    }
    return this.holding > 0 ? -bodyTurn * LOOK_BACK_SHARE : 0;
  }

  private nextWait(): number {
    return LOOK_EVERY_MIN_SECONDS + this.random() * (LOOK_EVERY_MAX_SECONDS - LOOK_EVERY_MIN_SECONDS);
  }
}
