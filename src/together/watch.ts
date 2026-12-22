import { Commentary, type AskOutcome, type CommentaryDeps, type Frequency } from "./commentary";
import { Ducker, type VolumeControl } from "./duck";
import { Sway } from "./motion";
import { fileTitle } from "./prompt";
import { MAX_SUBTITLE_BYTES, decodeSubtitles, parseSubtitles } from "./subtitles";

export interface Player extends VolumeControl {
  src: string;
  readonly currentTime: number;
  readonly paused: boolean;
  readonly ended: boolean;
  readonly muted: boolean;
  pause(): void;
  play(): Promise<void>;
  load(): void;
  removeAttribute(name: "src"): void;
}

export interface Listener {
  energy(): number | null;
  close(): void;
}

export interface FileLinks {
  createObjectURL(file: Blob): string;
  revokeObjectURL(url: string): void;
}

export interface WatchDeps extends CommentaryDeps {
  player: Player;
  links: FileLinks;
  characterSpeaking(): boolean;
  listen(): Listener;
}

export type MediaKind = "video" | "music";

export interface FilmHold {
  wasAudible(): boolean;
  release(): void;
}

export const FILM_TAIL_MS = 1500;

const VIDEO_NAME = /\.(mp4|m4v|webm|ogv|mov|mkv)$/i;
const MUSIC_NAME = /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)$/i;

export function mediaKind(file: { name: string; type: string }): MediaKind | null {
  if (file.type.startsWith("audio/") || (!file.type && MUSIC_NAME.test(file.name))) return "music";
  if (file.type.startsWith("video/") || (!file.type && VIDEO_NAME.test(file.name))) return "video";
  return null;
}

export class Watch {
  private readonly commentary: Commentary;
  private readonly ducker: Ducker;
  private sway = new Sway();
  private url: string | null = null;
  private kind: MediaKind | null = null;
  private listener: Listener | null = null;
  private generation = 0;
  private audibleAt = -Infinity;
  private starts = 0;

  constructor(private readonly deps: WatchDeps) {
    this.commentary = new Commentary(deps);
    this.ducker = new Ducker(deps.player);
  }

  isOpen(): boolean {
    return this.url !== null;
  }

  isPlaying(): boolean {
    return this.url !== null && !this.deps.player.paused && !this.deps.player.ended;
  }

  noteStarted(): void {
    this.starts += 1;
    this.noteSound();
  }

  noteStopped(): void {
    if (!this.isSilenced()) this.audibleAt = this.deps.now();
  }

  noteSound(): void {
    if (this.isPlaying() && !this.isSilenced()) this.audibleAt = this.deps.now();
  }

  filmAudible(): boolean {
    this.noteSound();
    return this.deps.now() - this.audibleAt <= FILM_TAIL_MS;
  }

  holdFilm(resumeFailed: (error: Error) => void): FilmHold {
    const heard = this.filmAudible();
    const heldAt = this.deps.now();
    const paused = this.isPlaying();
    if (paused) this.deps.player.pause();
    const { generation, starts } = this;
    const untouched = (): boolean => generation === this.generation && starts === this.starts;
    return {
      wasAudible: () => heard || this.soundedSince(heldAt),
      release: () => {
        if (paused && untouched() && this.deps.player.paused) void this.deps.player.play().catch(resumeFailed);
      },
    };
  }

  load(file: File): boolean {
    const kind = mediaKind(file);
    if (!kind) return false;
    this.close();
    this.kind = kind;
    this.url = this.deps.links.createObjectURL(file);
    this.deps.player.src = this.url;
    this.commentary.start(fileTitle(file.name));
    return true;
  }

  async addSubtitles(file: Blob): Promise<number> {
    const generation = this.generation;
    const cues = parseSubtitles(decodeSubtitles(await file.slice(0, MAX_SUBTITLE_BYTES).arrayBuffer()));
    if (generation !== this.generation || !this.url) return 0;
    if (cues.length > 0) this.commentary.setCues(cues);
    return cues.length;
  }

  setFrequency(frequency: Frequency): void {
    this.commentary.setFrequency(frequency);
  }

  askNow(): AskOutcome {
    if (!this.url) return "unready";
    return this.commentary.askNow(this.moment());
  }

  isWaitingToSpeak(): boolean {
    return this.commentary.isWaiting();
  }

  personSaid(text: string): void {
    if (this.url) this.commentary.personSaid(text);
  }

  interrupt(): void {
    this.commentary.cancel();
  }

  hide(): void {
    this.commentary.cancel();
    this.ducker.release();
  }

  startListening(): void {
    if (this.kind === "music") this.listener ??= this.deps.listen();
  }

  tick(): void {
    if (!this.url) return;
    this.noteSound();
    this.commentary.tick(this.moment());
    this.followSpeech();
  }

  followSpeech(): void {
    if (this.url) this.ducker.follow(this.deps.characterSpeaking());
  }

  swayAngle(deltaSeconds: number, reducedMotion: boolean): number {
    const swaying = this.kind === "music" && this.isPlaying();
    const energy = swaying && !reducedMotion ? (this.listener?.energy() ?? null) : null;
    return this.sway.step({ deltaSeconds, swaying, energy, reducedMotion });
  }

  close(): void {
    this.noteSound();
    this.generation += 1;
    this.commentary.cancel();
    this.listener?.close();
    this.listener = null;
    this.sway = new Sway();
    if (!this.url) return;
    this.ducker.release();
    this.deps.player.pause();
    this.deps.player.removeAttribute("src");
    this.deps.player.load();
    this.deps.links.revokeObjectURL(this.url);
    this.url = null;
    this.kind = null;
  }

  private isSilenced(): boolean {
    return this.deps.player.muted || this.deps.player.volume === 0;
  }

  private soundedSince(moment: number): boolean {
    this.noteSound();
    return this.audibleAt >= moment;
  }

  private moment(): { position: number; playing: boolean } {
    return { position: this.deps.player.currentTime, playing: this.isPlaying() };
  }
}
