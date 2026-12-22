import { fitMouth, limitMouth, soundedMouth } from "./mouthshape";
import { CLOSED_MOUTH, SHAPE_STRENGTH, type MouthWeights, type TimedViseme } from "./visemes";
import { smoothOpenness, volumeToOpenness } from "./volume";
import { VowelListener, type Heard, type Spectrum, type VowelShape } from "./vowels";

export interface VolumeSource {
  isPlaying(): boolean;
  volume(): number;
  spectrum?(): Spectrum | null;
}

export interface TimedMouth {
  mouth(): MouthWeights;
  textSound?(heard: VowelShape | null): TimedViseme | null;
}

const DEFAULT_FRAME_MS = 1000 / 60;

function isPageHidden(): boolean {
  return typeof document !== "undefined" && document.hidden;
}

export class MouthDriver {
  private openness = 0;
  private halted = false;
  private shape: MouthWeights = { ...CLOSED_MOUTH };
  private weights: MouthWeights = { ...CLOSED_MOUTH };
  private readonly listener = new VowelListener();

  constructor(
    private readonly audio: VolumeSource,
    private readonly speech: TimedMouth,
    private readonly isHidden: () => boolean = isPageHidden,
  ) {}

  frame(deltaMs: number = DEFAULT_FRAME_MS, opening = 1): MouthWeights {
    if (this.halted) return { ...CLOSED_MOUTH };
    this.weights = limitMouth(this.weights, fitMouth(this.target(), opening), deltaMs);
    return { ...this.weights };
  }

  private target(): MouthWeights {
    if (!this.audio.isPlaying()) {
      this.openness = 0;
      return this.speech.mouth();
    }
    const loudness = volumeToOpenness(this.audio.volume());
    this.openness = smoothOpenness(this.openness, loudness);
    if (loudness > 0) this.shape = this.shapeOfSound();
    return fitMouth(this.shape, this.openness);
  }

  private shapeOfSound(): MouthWeights {
    const heard = this.listen();
    const text = this.speech.textSound?.(heard.kind === "vowel" ? heard.shape : null) ?? null;
    return soundedMouth(heard, text);
  }

  private listen(): Heard {
    const spectrum = this.isHidden() ? null : (this.audio.spectrum?.() ?? null);
    return spectrum ? this.listener.hear(spectrum) : { kind: "unsure" };
  }

  level(): number {
    if (this.halted) return 0;
    if (this.audio.isPlaying()) return this.openness * SHAPE_STRENGTH.aa;
    return Math.max(...Object.values(this.weights));
  }

  source(): "audio" | "text" {
    return this.audio.isPlaying() ? "audio" : "text";
  }

  stop(): void {
    this.halted = true;
    this.openness = 0;
    this.shape = { ...CLOSED_MOUTH };
    this.weights = { ...CLOSED_MOUTH };
  }

  resume(): void {
    this.halted = false;
  }
}
