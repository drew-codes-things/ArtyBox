import { rootMeanSquare } from "./volume";

const ANALYSER_SIZE = 1024;

export class AudioQueue {
  private context: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private gain: GainNode | null = null;
  private samples = new Float32Array(ANALYSER_SIZE);
  private queue: AudioBuffer[] = [];
  private current: AudioBufferSourceNode | null = null;
  private muted = false;
  private generation = 0;

  private ensureContext(): AudioContext {
    if (this.context) return this.context;
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = ANALYSER_SIZE;
    const gain = context.createGain();
    gain.gain.value = this.muted ? 0 : 1;
    analyser.connect(gain);
    gain.connect(context.destination);
    this.context = context;
    this.analyser = analyser;
    this.gain = gain;
    return context;
  }

  async enqueue(encoded: ArrayBuffer): Promise<void> {
    const context = this.ensureContext();
    const generation = this.generation;
    const buffer = await context.decodeAudioData(encoded);
    if (generation !== this.generation) return;
    this.queue.push(buffer);
    if (!this.current) this.playNext();
  }

  private playNext(): void {
    const buffer = this.queue.shift();
    if (!buffer || !this.context || !this.analyser) return;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.analyser);
    source.onended = () => {
      if (this.current !== source) return;
      this.current = null;
      this.playNext();
    };
    this.current = source;
    source.start();
  }

  isPlaying(): boolean {
    return this.current !== null;
  }

  volume(): number {
    if (!this.analyser || !this.current) return 0;
    this.analyser.getFloatTimeDomainData(this.samples);
    return rootMeanSquare(this.samples);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.gain) this.gain.gain.value = muted ? 0 : 1;
  }

  isMuted(): boolean {
    return this.muted;
  }

  stop(): void {
    this.generation += 1;
    this.queue = [];
    const source = this.current;
    this.current = null;
    if (!source) return;
    source.onended = null;
    source.stop();
  }
}
