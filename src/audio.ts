import { keepAwake } from "./keepawake";
import { rootMeanSquare } from "./volume";
import type { Spectrum } from "./vowels";

const ANALYSER_SIZE = 1024;
const SPECTRUM_SMOOTHING = 0.5;

export type ContextFactory = () => AudioContext;

export class AudioQueue {
  private context: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private gain: GainNode | null = null;
  private samples = new Float32Array(ANALYSER_SIZE);
  private frequencies = new Float32Array(ANALYSER_SIZE / 2);
  private queue: AudioBuffer[] = [];
  private current: AudioBufferSourceNode | null = null;
  private startedAt = 0;
  private waking = false;
  private muted = false;
  private generation = 0;
  private letSleep: () => void = () => undefined;

  constructor(private readonly createContext: ContextFactory = () => new AudioContext()) {}

  unlock(): void {
    if (this.context?.state === "closed") this.discardContext();
    const context = this.context ?? this.openContext();
    if (context.state === "running") return;
    this.waking = true;
    const awake = (): void => {
      this.waking = false;
    };
    context.resume().then(awake, awake);
  }

  private openContext(): AudioContext {
    const context = this.createContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = ANALYSER_SIZE;
    analyser.smoothingTimeConstant = SPECTRUM_SMOOTHING;
    const gain = context.createGain();
    gain.gain.value = this.muted ? 0 : 1;
    analyser.connect(gain);
    gain.connect(context.destination);
    this.context = context;
    this.analyser = analyser;
    this.gain = gain;
    this.letSleep = keepAwake(context);
    return context;
  }

  private discardContext(): void {
    this.stop();
    this.letSleep();
    this.context = null;
  }

  canPlay(): boolean {
    if (!this.context || this.muted) return false;
    return this.context.state === "running" || (this.waking && this.context.state === "suspended");
  }

  isBlocked(): boolean {
    return this.context !== null && !this.muted && this.context.state !== "running";
  }

  async enqueue(encoded: ArrayBuffer): Promise<number> {
    const context = this.context;
    if (!context || !this.canPlay()) return 0;
    const generation = this.generation;
    let buffer: AudioBuffer;
    try {
      buffer = await context.decodeAudioData(encoded);
    } catch {
      return 0;
    }
    if (generation !== this.generation || !this.canPlay()) return 0;
    this.queue.push(buffer);
    if (!this.current) this.playNext();
    return buffer.duration;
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
    this.startedAt = this.context.currentTime;
    source.start();
  }

  isPlaying(): boolean {
    return this.current !== null;
  }

  position(): number {
    if (!this.current || !this.context) return 0;
    return Math.max(0, this.context.currentTime - this.startedAt);
  }

  volume(): number {
    if (!this.analyser || !this.current) return 0;
    this.analyser.getFloatTimeDomainData(this.samples);
    return rootMeanSquare(this.samples);
  }

  spectrum(): Spectrum | null {
    if (!this.analyser || !this.current || this.context?.state !== "running") return null;
    this.analyser.getFloatFrequencyData(this.frequencies);
    return { decibels: this.frequencies, binHz: this.context.sampleRate / ANALYSER_SIZE };
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.gain) this.gain.gain.value = muted ? 0 : 1;
    if (muted) this.stop();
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
