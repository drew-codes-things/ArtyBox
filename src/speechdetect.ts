import { rootMeanSquare } from "./volume";

export const QUIET_MIN_LEVEL = 0.015;
export const QUIET_NOISE_RATIO = 3;
export const TALK_OVER_MIN_LEVEL = 0.06;
export const TALK_OVER_NOISE_RATIO = 4;
export const MAX_THRESHOLD = 0.25;
export const SUSTAIN_SHARE = 0.7;
export const SPEECH_MS = 250;
export const TALK_OVER_SPEECH_MS = 550;
export const CANDIDATE_GAP_MS = 200;
export const END_SILENCE_MS = 900;
export const MAX_UTTERANCE_MS = 30000;
export const NOISE_WINDOW_MS = 3000;
export const CALIBRATION_MS = 200;

export type SpeechEvent = "start" | "end" | "drop" | null;

interface NoiseSample {
  level: number;
  at: number;
}

class NoiseFloor {
  private samples: NoiseSample[] = [];

  add(level: number, at: number): void {
    while (this.samples.length > 0 && this.samples[this.samples.length - 1].level >= level) this.samples.pop();
    this.samples.push({ level, at });
    while (this.samples[0].at <= at - NOISE_WINDOW_MS) this.samples.shift();
  }

  level(): number {
    return this.samples[0]?.level ?? 0;
  }
}

function onsetThreshold(floor: number, guarded: boolean): number {
  const minimum = guarded ? TALK_OVER_MIN_LEVEL : QUIET_MIN_LEVEL;
  const ratio = guarded ? TALK_OVER_NOISE_RATIO : QUIET_NOISE_RATIO;
  return Math.max(minimum, Math.min(MAX_THRESHOLD, floor * ratio));
}

export class SpeechDetector {
  private readonly noise = new NoiseFloor();
  private state: "idle" | "candidate" | "speaking" = "idle";
  private clock = 0;
  private voicedMs = 0;
  private silentMs = 0;
  private utteranceMs = 0;
  private loudMs = 0;

  isHearingClearly(): boolean {
    return this.state === "speaking" && this.loudMs >= SPEECH_MS;
  }

  isHearing(): boolean {
    return this.state === "speaking";
  }

  isCandidate(): boolean {
    return this.state === "candidate";
  }

  push(samples: ArrayLike<number>, frameMs: number, guarded: boolean, overPlayback: boolean = guarded): SpeechEvent {
    const measured = rootMeanSquare(samples);
    const level = Number.isFinite(measured) ? measured : 0;
    this.clock += frameMs;
    this.noise.add(level, this.clock);
    if (this.clock <= CALIBRATION_MS) return null;
    if (level >= TALK_OVER_MIN_LEVEL) this.loudMs += frameMs;
    if (this.state === "speaking") return this.sustain(level, frameMs);
    return this.listen(level, frameMs, guarded, overPlayback ? TALK_OVER_SPEECH_MS : SPEECH_MS);
  }

  private listen(level: number, frameMs: number, guarded: boolean, neededMs: number): SpeechEvent {
    if (level < onsetThreshold(this.noise.level(), guarded)) return this.pauseCandidate(frameMs);
    this.state = "candidate";
    this.voicedMs += frameMs;
    this.silentMs = 0;
    if (this.voicedMs < neededMs) return null;
    this.state = "speaking";
    this.utteranceMs = this.voicedMs;
    return "start";
  }

  private pauseCandidate(frameMs: number): SpeechEvent {
    if (this.state !== "candidate") {
      this.loudMs = 0;
      return null;
    }
    this.silentMs += frameMs;
    if (this.silentMs < CANDIDATE_GAP_MS) return null;
    this.rest();
    return "drop";
  }

  private sustain(level: number, frameMs: number): SpeechEvent {
    this.utteranceMs += frameMs;
    const voiced = level >= onsetThreshold(this.noise.level(), false) * SUSTAIN_SHARE;
    this.silentMs = voiced ? 0 : this.silentMs + frameMs;
    if (this.silentMs < END_SILENCE_MS && this.utteranceMs < MAX_UTTERANCE_MS) return null;
    this.rest();
    return "end";
  }

  private rest(): void {
    this.state = "idle";
    this.voicedMs = 0;
    this.silentMs = 0;
    this.utteranceMs = 0;
    this.loudMs = 0;
  }
}
