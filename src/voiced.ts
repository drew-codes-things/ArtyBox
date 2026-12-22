import type { Emotion } from "./cues/protocol";
import { SentenceMouth } from "./mouthtrack";
import { SentenceCollector, isSpeakable, toSentence, type Speech, type SpokenSentence } from "./speech";
import type { VoiceAnswer, VoiceFetch } from "./voice";
import { CLOSED_MOUTH, MS_PER_CHAR, TextTimedSpeech, type MouthWeights, type TimedViseme } from "./visemes";
import type { VowelShape } from "./vowels";

export interface SentencePlayer {
  enqueue(encoded: ArrayBuffer): Promise<number>;
  isPlaying(): boolean;
  position(): number;
  canPlay(): boolean;
  stop(): void;
}

export type VoiceFallback = "language" | "absent" | "failed";

export interface VoicedSpeechOptions {
  player: SentencePlayer;
  fetchVoice: VoiceFetch;
  voiceKey: () => string | null;
  onFallback?: (reason: VoiceFallback) => void;
  msPerChar?: number;
  now?: () => number;
}

export const FETCHES_AHEAD = 2;
export const AUDIO_END_GRACE_MS = 750;
export const ABSENT_RETRY_MS = 60000;
const MS_PER_SECOND = 1000;

interface Track {
  readonly message: SpokenSentence;
  advance(deltaMs: number): void;
  revealed(): string;
  mouth(): MouthWeights;
  isDone(): boolean;
}

function firstCharacters(text: string, count: number): string {
  return Array.from(text).slice(0, count).join("");
}

class TextTrack implements Track {
  private readonly timing: TextTimedSpeech;

  constructor(
    readonly message: SpokenSentence,
    msPerChar: number,
  ) {
    this.timing = new TextTimedSpeech(msPerChar);
    this.timing.append(message.text);
  }

  advance(deltaMs: number): void {
    this.timing.advance(deltaMs);
  }

  revealed(): string {
    return this.timing.spokenText();
  }

  mouth(): MouthWeights {
    return this.timing.mouth();
  }

  isDone(): boolean {
    return this.timing.isFinished();
  }
}

class AudioTrack implements Track {
  private durationMs = 0;
  private elapsedMs = 0;
  private started = false;
  private cutShort = false;
  private shown = 0;
  private readonly words: SentenceMouth;

  constructor(
    readonly message: SpokenSentence,
    private readonly player: SentencePlayer,
    msPerChar: number,
  ) {
    this.words = new SentenceMouth(message.text, msPerChar);
  }

  async begin(audio: ArrayBuffer): Promise<boolean> {
    const seconds = await this.player.enqueue(audio);
    if (seconds <= 0 || this.cutShort) return false;
    this.durationMs = seconds * MS_PER_SECOND;
    this.started = true;
    return true;
  }

  advance(deltaMs: number): void {
    if (this.started) this.elapsedMs += deltaMs;
  }

  revealed(): string {
    if (this.cutShort) return this.message.text;
    if (!this.started) return "";
    const characters = Array.from(this.message.text).length;
    const share = this.playedShare();
    this.shown = Math.max(this.shown, Math.min(characters - 1, Math.floor(characters * share)));
    return firstCharacters(this.message.text, this.shown);
  }

  mouth(): MouthWeights {
    return { ...CLOSED_MOUTH };
  }

  textSound(heard: VowelShape | null): TimedViseme | null {
    return this.started && !this.cutShort ? this.words.soundAt(this.playedShare(), heard) : null;
  }

  private playedShare(): number {
    return Math.min(1, (this.player.position() * MS_PER_SECOND) / this.durationMs);
  }

  isDone(): boolean {
    if (this.cutShort) return true;
    if (!this.started) return false;
    return !this.player.isPlaying() || this.elapsedMs >= this.durationMs + AUDIO_END_GRACE_MS;
  }

  finishNow(): void {
    this.cutShort = true;
  }
}

interface Pending {
  raw: string;
  controller: AbortController;
  asked: boolean;
  message: SpokenSentence | null;
}

export class VoicedSpeech implements Speech {
  private readonly stream: TextTimedSpeech;
  private readonly collector = new SentenceCollector();
  private readonly msPerChar: number;
  private sentenceMode = false;
  private pending: Pending[] = [];
  private current: Track | null = null;
  private pauseLeftMs = 0;
  private spoken = "";
  private received = "";
  private ended = true;
  private stopped = false;
  private generation = 0;
  private absentFor: string | null = null;
  private absentAt = 0;
  private readonly now: () => number;
  private reported = new Set<VoiceFallback>();

  constructor(private readonly options: VoicedSpeechOptions) {
    this.msPerChar = options.msPerChar ?? MS_PER_CHAR;
    this.stream = new TextTimedSpeech(this.msPerChar);
    this.now = options.now ?? (() => Date.now());
  }

  isVoiced(): boolean {
    return this.sentenceMode;
  }

  reset(): void {
    this.options.player.stop();
    this.dropPending();
    this.generation += 1;
    this.stream.reset();
    this.collector.reset();
    this.current = null;
    this.pauseLeftMs = 0;
    this.spoken = "";
    this.received = "";
    this.ended = false;
    this.stopped = false;
    this.reported.clear();
    this.sentenceMode = this.voiceReady();
  }

  private voiceReady(): boolean {
    const key = this.options.voiceKey();
    const stillAbsent = key === this.absentFor && this.now() - this.absentAt < ABSENT_RETRY_MS;
    return key !== null && !stillAbsent && this.options.player.canPlay();
  }

  append(piece: string): void {
    if (this.stopped || !piece) return;
    if (!this.sentenceMode) {
      this.stream.append(piece);
      return;
    }
    this.received += piece;
    for (const raw of this.collector.push(piece)) this.enqueueSentence(raw);
    this.askAhead();
  }

  end(): void {
    if (this.stopped) return;
    this.ended = true;
    if (!this.sentenceMode) return;
    for (const raw of this.collector.flush()) this.enqueueSentence(raw);
    this.askAhead();
  }

  private enqueueSentence(raw: string): void {
    this.pending.push({ raw, controller: new AbortController(), asked: false, message: null });
  }

  private askAhead(): void {
    for (const entry of this.pending.slice(0, FETCHES_AHEAD)) {
      if (!entry.asked) this.ask(entry);
    }
  }

  private ask(entry: Pending): void {
    entry.asked = true;
    if (!isSpeakable(entry.raw) || !this.voiceReady()) {
      entry.message = toSentence(entry.raw, null);
      return;
    }
    const generation = this.generation;
    const settle = (answer: VoiceAnswer): void => {
      if (generation !== this.generation || entry.message) return;
      entry.message = toSentence(entry.raw, this.audioFrom(answer));
    };
    this.options.fetchVoice(entry.raw.trim(), entry.controller.signal).then(settle, () => settle({ kind: "failed" }));
  }

  private audioFrom(answer: VoiceAnswer): ArrayBuffer | null {
    if (answer.kind === "audio") return answer.audio;
    if (answer.kind === "absent") {
      this.absentFor = this.options.voiceKey();
      this.absentAt = this.now();
    }
    this.report(answer.kind);
    return null;
  }

  private report(reason: VoiceFallback): void {
    if (this.reported.has(reason)) return;
    this.reported.add(reason);
    this.options.onFallback?.(reason);
  }

  advance(deltaMs: number): void {
    if (this.stopped) return;
    if (!this.sentenceMode) {
      this.stream.advance(deltaMs);
      return;
    }
    if (this.current) {
      this.advanceCurrent(this.current, deltaMs);
      return;
    }
    this.pauseLeftMs = Math.max(0, this.pauseLeftMs - deltaMs);
    if (this.pauseLeftMs > 0) return;
    const next = this.pending[0];
    if (!next?.message) return;
    this.pending.shift();
    this.begin(next.message);
    this.askAhead();
  }

  private advanceCurrent(track: Track, deltaMs: number): void {
    if (track instanceof AudioTrack && !this.options.player.canPlay()) this.cutAudio(track);
    track.advance(deltaMs);
    if (!track.isDone()) return;
    if (track instanceof AudioTrack && this.options.player.isPlaying()) this.options.player.stop();
    this.spoken += track.message.text;
    this.pauseLeftMs = track.message.pauseMs;
    this.current = null;
  }

  private cutAudio(track: AudioTrack): void {
    this.options.player.stop();
    track.finishNow();
  }

  private begin(message: SpokenSentence): void {
    if (!message.audio || !this.options.player.canPlay()) {
      this.current = new TextTrack(message, this.msPerChar);
      return;
    }
    const track = new AudioTrack(message, this.options.player, this.msPerChar);
    this.current = track;
    const generation = this.generation;
    const fallBack = (played: boolean): void => {
      if (played || generation !== this.generation || this.current !== track || track.isDone()) return;
      if (this.options.player.canPlay()) this.report("failed");
      this.current = new TextTrack({ ...message, audio: null }, this.msPerChar);
    };
    track.begin(message.audio).then(fallBack, () => fallBack(false));
  }

  mouth(): MouthWeights {
    if (!this.sentenceMode) return this.stream.mouth();
    return this.current?.mouth() ?? { ...CLOSED_MOUTH };
  }

  textSound(heard: VowelShape | null): TimedViseme | null {
    return this.current instanceof AudioTrack ? this.current.textSound(heard) : null;
  }

  emotion(): Emotion {
    if (!this.sentenceMode) return this.stream.emotion();
    return this.current?.message.emotion ?? "neutral";
  }

  spokenText(): string {
    if (!this.sentenceMode) return this.stream.spokenText();
    return this.spoken + (this.current?.revealed() ?? "");
  }

  fullText(): string {
    return this.sentenceMode ? this.received : this.stream.fullText();
  }

  isFinished(): boolean {
    if (this.stopped) return true;
    if (!this.sentenceMode) return this.stream.isFinished();
    return this.ended && this.current === null && this.pending.length === 0;
  }

  silence(): void {
    this.options.player.stop();
    if (!this.sentenceMode || this.stopped) return;
    if (this.current instanceof AudioTrack) this.current.finishNow();
    for (const entry of this.pending.filter((pending) => pending.asked)) {
      entry.controller.abort();
      entry.message = toSentence(entry.raw, null);
    }
  }

  stop(): void {
    const said = this.spokenText();
    this.dropPending();
    this.generation += 1;
    this.options.player.stop();
    this.stream.stop();
    this.spoken = said;
    this.received = said;
    this.current = null;
    this.pauseLeftMs = 0;
    this.stopped = true;
  }

  private dropPending(): void {
    for (const entry of this.pending) entry.controller.abort();
    this.pending = [];
  }
}
