import { keepAwake } from "./keepawake";

export const FRAME_INTERVAL_MS = 40;
export const MAX_FRAME_MS = 100;
const ANALYSER_SIZE = 2048;
const MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
};

export type MicProblem = "blocked" | "missing" | "busy" | "failed";

export interface MicListener {
  onFrame(samples: ArrayLike<number>, frameMs: number): void;
  onLost(): void;
  onMuted(muted: boolean): void;
}

export interface Mic {
  open(listener: MicListener): Promise<void>;
  close(): void;
}

export function micProblem(error: unknown): MicProblem {
  const name = (error as { name?: unknown } | null)?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return "blocked";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "missing";
  if (name === "NotReadableError" || name === "AbortError") return "busy";
  return "failed";
}

function stopTracks(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

export class BrowserMic implements Mic {
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private closed = false;
  private letSleep: () => void = () => undefined;

  constructor(
    private readonly devices: Pick<MediaDevices, "getUserMedia"> | undefined = globalThis.navigator?.mediaDevices,
    private readonly createContext: () => AudioContext = () => new AudioContext(),
    private readonly now: () => number = () => performance.now(),
  ) {}

  async open(listener: MicListener): Promise<void> {
    if (!this.devices) throw new DOMException("This page cannot use a microphone", "NotSupportedError");
    const context = this.createContext();
    this.context = context;
    context.resume().catch(() => undefined);
    this.letSleep = keepAwake(context);
    let stream: MediaStream;
    try {
      stream = await this.devices.getUserMedia(MIC_CONSTRAINTS);
    } catch (error) {
      this.close();
      throw error;
    }
    if (this.closed) {
      stopTracks(stream);
      return;
    }
    this.stream = stream;
    for (const track of stream.getAudioTracks()) this.watch(track, listener);
    this.read(context, stream, listener);
  }

  private watch(track: MediaStreamTrack, listener: MicListener): void {
    const report = (muted: boolean): void => {
      if (!this.closed) listener.onMuted(muted);
    };
    track.addEventListener("ended", () => this.lose(listener));
    track.addEventListener("mute", () => report(true));
    track.addEventListener("unmute", () => report(false));
    if (track.muted) report(true);
  }

  private read(context: AudioContext, stream: MediaStream, listener: MicListener): void {
    const analyser = context.createAnalyser();
    analyser.fftSize = ANALYSER_SIZE;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(ANALYSER_SIZE);
    let last = this.now();
    this.timer = setInterval(() => {
      const now = this.now();
      analyser.getFloatTimeDomainData(samples);
      listener.onFrame(samples, Math.min(MAX_FRAME_MS, now - last));
      last = now;
    }, FRAME_INTERVAL_MS);
  }

  private lose(listener: MicListener): void {
    if (this.closed) return;
    this.close();
    listener.onLost();
  }

  close(): void {
    this.closed = true;
    this.letSleep();
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    if (this.stream) stopTracks(this.stream);
    this.stream = null;
    this.context?.close().catch(() => undefined);
    this.context = null;
  }
}
