import type { AvatarState } from "./avatar";

export type ShotName = "face" | "waist" | "full";

export type Mood = "moving" | "speaking" | "attending" | "idle";

export interface ShotSignals {
  state: AvatarState;
  hearing: boolean;
  wholeBody: boolean;
  grabbed: boolean;
  reducedMotion: boolean;
}

export const MIN_SHOT_SECONDS = 7;
export const MIN_SHOT_BEFORE_WHOLE_BODY_SECONDS = 1.5;
export const USER_QUIET_SECONDS = 20;
export const IDLE_AFTER_SECONDS = 25;
export const FIXED_SHOT: ShotName = "waist";

interface Rhythm {
  main: ShotName;
  mainSeconds: number;
  relief: ShotName;
  reliefSeconds: number;
}

const RHYTHMS: Record<Mood, Rhythm> = {
  moving: { main: "full", mainSeconds: Infinity, relief: "full", reliefSeconds: 0 },
  speaking: { main: "face", mainSeconds: 14, relief: "waist", reliefSeconds: 9 },
  attending: { main: "waist", mainSeconds: 18, relief: "face", reliefSeconds: 9 },
  idle: { main: "full", mainSeconds: 16, relief: "waist", reliefSeconds: 20 },
};

export function preferredShot(mood: Mood, moodSeconds: number): ShotName {
  const rhythm = RHYTHMS[mood];
  const place = moodSeconds % (rhythm.mainSeconds + rhythm.reliefSeconds);
  return place < rhythm.mainSeconds ? rhythm.main : rhythm.relief;
}

export class ShotDirector {
  private shot: ShotName = FIXED_SHOT;
  private shotSeconds = MIN_SHOT_SECONDS;
  private mood: Mood = "attending";
  private moodSeconds = 0;
  private quietSeconds = 0;
  private restSeconds = 0;
  private held = false;

  get paused(): boolean {
    return this.held || this.restSeconds > 0;
  }

  current(): ShotName {
    return this.shot;
  }

  touch(): void {
    this.restSeconds = USER_QUIET_SECONDS;
  }

  hold(): void {
    this.held = true;
  }

  release(): void {
    this.held = false;
    this.restSeconds = 0;
    this.shotSeconds = MIN_SHOT_SECONDS;
  }

  tick(deltaSeconds: number, signals: ShotSignals): ShotName | null {
    this.follow(deltaSeconds, signals);
    if (signals.grabbed) this.touch();
    else this.restSeconds = Math.max(0, this.restSeconds - deltaSeconds);
    this.shotSeconds += deltaSeconds;
    if (signals.reducedMotion) this.cut(FIXED_SHOT);
    if (this.paused) return null;
    if (!signals.reducedMotion) this.consider();
    return this.shot;
  }

  private follow(deltaSeconds: number, signals: ShotSignals): void {
    const busy = signals.wholeBody || signals.hearing || signals.state !== "listening";
    this.quietSeconds = busy ? 0 : this.quietSeconds + deltaSeconds;
    const mood = this.moodFor(signals);
    this.moodSeconds = mood === this.mood ? this.moodSeconds + deltaSeconds : 0;
    this.mood = mood;
  }

  private moodFor(signals: ShotSignals): Mood {
    if (signals.wholeBody) return "moving";
    if (signals.state === "speaking") return "speaking";
    return this.quietSeconds < IDLE_AFTER_SECONDS ? "attending" : "idle";
  }

  private consider(): void {
    const wanted = preferredShot(this.mood, this.moodSeconds);
    const minimum = this.mood === "moving" ? MIN_SHOT_BEFORE_WHOLE_BODY_SECONDS : MIN_SHOT_SECONDS;
    if (this.shotSeconds >= minimum) this.cut(wanted);
  }

  private cut(next: ShotName): void {
    if (next === this.shot) return;
    this.shot = next;
    this.shotSeconds = 0;
  }
}
