import { CLOSED_MOUTH, type MouthWeights } from "./visemes";
import { opennessToMouth, smoothOpenness, volumeToOpenness } from "./volume";

export interface VolumeSource {
  isPlaying(): boolean;
  volume(): number;
}

export interface TimedMouth {
  mouth(): MouthWeights;
}

export class MouthDriver {
  private openness = 0;
  private halted = false;

  constructor(
    private readonly audio: VolumeSource,
    private readonly speech: TimedMouth,
  ) {}

  frame(): MouthWeights {
    if (this.halted) return { ...CLOSED_MOUTH };
    if (this.audio.isPlaying()) {
      this.openness = smoothOpenness(this.openness, volumeToOpenness(this.audio.volume()));
      return opennessToMouth(this.openness);
    }
    this.openness = 0;
    return this.speech.mouth();
  }

  source(): "audio" | "text" {
    return this.audio.isPlaying() ? "audio" : "text";
  }

  stop(): void {
    this.halted = true;
    this.openness = 0;
  }

  resume(): void {
    this.halted = false;
  }
}
