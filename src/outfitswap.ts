import type { CoverEffect } from "./addons/change";

export const SECONDS_BETWEEN_COVERS = 1;
const VEIL_PER_SECOND = 4;
const MAX_TURN_PER_SECOND = 2.5 * Math.PI;
const FULL_TURN = 2 * Math.PI;
const GENTLE_START_SHARE = 0.3;

export interface SwapTiming {
  seconds: number;
  swapAt: number;
  cover: CoverEffect;
}

export interface CoverFrame {
  turn: number;
  veil: number;
  glitter: boolean;
}

interface RunningSwap {
  timing: SwapTiming;
  swap: (() => void) | null;
  age: number;
  isVeiled: boolean;
}

function approach(from: number, to: number, most: number): number {
  return from + Math.min(most, Math.max(-most, to - from));
}

function gentleStart(share: number): number {
  const held = Math.min(1, Math.max(0, share));
  const covered = held < GENTLE_START_SHARE ? held ** 2 / (2 * GENTLE_START_SHARE) : held - GENTLE_START_SHARE / 2;
  return covered / (1 - GENTLE_START_SHARE / 2);
}

function needsVeil(cover: CoverEffect): boolean {
  return cover === "fade" || cover === "sparkle";
}

export class OutfitSwap {
  private running: RunningSwap | null = null;
  private clock = 0;
  private lastVeilAt = -Infinity;
  private readonly shown: CoverFrame = { turn: 0, veil: 0, glitter: false };

  get active(): boolean {
    return this.running !== null;
  }

  get frame(): Readonly<CoverFrame> {
    return this.shown;
  }

  begin(timing: SwapTiming, swap: () => void): void {
    this.finish();
    const isVeiled = needsVeil(timing.cover) && this.clock - this.lastVeilAt >= SECONDS_BETWEEN_COVERS;
    if (isVeiled) {
      this.lastVeilAt = this.clock;
      this.shown.glitter = timing.cover === "sparkle";
    }
    this.running = { timing, swap, age: 0, isVeiled };
  }

  finish(): void {
    const { running } = this;
    this.running = null;
    this.swapNow(running);
  }

  clearCover(): void {
    Object.assign(this.shown, { turn: 0, veil: 0, glitter: false });
  }

  advance(deltaSeconds: number): void {
    this.clock += deltaSeconds;
    const { running } = this;
    if (running) running.age += deltaSeconds;
    this.shown.veil = approach(this.shown.veil, this.veilGoal(), VEIL_PER_SECOND * deltaSeconds);
    this.shown.turn = approach(this.shown.turn, this.turnGoal(), MAX_TURN_PER_SECOND * deltaSeconds);
    if (this.shown.turn >= FULL_TURN) this.shown.turn = 0;
    if (!running) return;
    const { seconds, swapAt } = running.timing;
    if (running.age >= seconds) this.running = null;
    if (running.age >= seconds * swapAt) this.swapNow(running);
  }

  private swapNow(running: RunningSwap | null): void {
    const swap = running?.swap;
    if (!running || !swap) return;
    running.swap = null;
    swap();
  }

  private veilGoal(): number {
    if (!this.running?.isVeiled) return 0;
    const { age, timing } = this.running;
    const swapTime = timing.seconds * timing.swapAt;
    return Math.max(0, age < swapTime ? age / swapTime : 1 - (age - swapTime) / (timing.seconds - swapTime));
  }

  private turnGoal(): number {
    const running = this.running;
    if (running?.timing.cover !== "turn") return this.shown.turn < Math.PI ? 0 : FULL_TURN;
    const swapTime = running.timing.seconds * running.timing.swapAt;
    const { age, timing } = running;
    if (age < swapTime) return Math.PI * gentleStart(age / swapTime);
    return FULL_TURN - Math.PI * gentleStart((timing.seconds - age) / (timing.seconds - swapTime));
  }
}
