import type { ChatMessage } from "../brain";
import type { Cue as BodyCue } from "../cues/protocol";
import { TagStripper, type CleanPiece } from "../cues/tags";
import type { StreamEvent } from "../stream";
import { MS_PER_CHAR } from "../visemes";
import { commentMessages, commentText } from "./prompt";
import { RemarkCues } from "./remarkcues";
import { quietAhead, type Cue } from "./subtitles";

export type Frequency = "off" | "rarely" | "sometimes" | "often";

export const INTERVAL_SECONDS: Record<Exclude<Frequency, "off">, number> = { rarely: 300, sometimes: 150, often: 60 };
export const INTERVAL_JITTER = 0.25;
export const LATE_AFTER_MS = 12000;
export const PERSON_QUIET_MS = 20000;
export const CHOOSE_QUIET_SECONDS = 2;
export const SPEECH_MARGIN_SECONDS = 1;
export const CUE_LOOKAHEAD_SECONDS = 0.3;
const MAX_TICK_MS = 2000;

export function parseFrequency(stored: string | null): Frequency {
  return stored === "rarely" || stored === "sometimes" || stored === "often" ? stored : "off";
}

export function speakingSeconds(text: string): number {
  return (text.length * MS_PER_CHAR) / 1000 + SPEECH_MARGIN_SECONDS;
}

export interface Moment {
  position: number;
  playing: boolean;
}

export type AskOutcome = "asked" | "busy" | "unready";

export interface CommentaryDeps {
  request(messages: ChatMessage[], signal: AbortSignal): AsyncIterable<StreamEvent>;
  ready(): boolean;
  busy(): boolean;
  personSpeaking(): boolean;
  say(text: string, cues: readonly BodyCue[]): boolean;
  isSaying(): boolean;
  hush(): void;
  onDropped(askedByPerson: boolean): void;
  onFailed(message: string): void;
  now(): number;
  random(): number;
}

interface Pending {
  controller: AbortController;
  askedAt: number;
  askedByPerson: boolean;
  text: string | null;
  cues: BodyCue[];
}

export class Commentary {
  private frequency: Frequency = "off";
  private cues: readonly Cue[] = [];
  private title = "";
  private pending: Pending | null = null;
  private speaking = false;
  private playedMs = 0;
  private dueAfterMs = Infinity;
  private lastTickAt: number | null = null;
  private quietUntil = -Infinity;
  private readonly remarkCues = new RemarkCues();

  constructor(private readonly deps: CommentaryDeps) {}

  setFrequency(frequency: Frequency): void {
    this.frequency = frequency;
    this.schedule();
  }

  start(title: string): void {
    this.cancel();
    this.title = title;
    this.cues = [];
    this.schedule();
  }

  setCues(cues: readonly Cue[]): void {
    this.cues = cues;
  }

  isWaiting(): boolean {
    return this.pending !== null;
  }

  personSaid(text: string): void {
    if (!text.trim()) return;
    this.cancel();
    this.quietUntil = this.deps.now() + PERSON_QUIET_MS;
  }

  cancel(): void {
    this.pending?.controller.abort();
    this.pending = null;
    if (!this.speaking) return;
    this.speaking = false;
    if (this.deps.isSaying()) this.deps.hush();
  }

  askNow(moment: Moment): AskOutcome {
    if (!this.deps.ready()) return "unready";
    if (this.pending || this.deps.busy() || this.deps.personSpeaking()) return "busy";
    this.ask(moment, true);
    return "asked";
  }

  tick(moment: Moment): void {
    const now = this.deps.now();
    const elapsed = this.lastTickAt === null ? 0 : Math.min(MAX_TICK_MS, now - this.lastTickAt);
    this.lastTickAt = now;
    if (moment.playing) this.playedMs += elapsed;
    if (this.deps.personSpeaking()) {
      this.cancel();
      this.quietUntil = now + PERSON_QUIET_MS;
      return;
    }
    if (this.speaking) this.watchSpeech(moment);
    else if (this.pending) this.deliver(this.pending, moment, now);
    else if (this.isDue(moment, now)) this.ask(moment, false);
  }

  private schedule(): void {
    this.playedMs = 0;
    if (this.frequency === "off") {
      this.dueAfterMs = Infinity;
      return;
    }
    const spread = 1 + (this.deps.random() * 2 - 1) * INTERVAL_JITTER;
    this.dueAfterMs = INTERVAL_SECONDS[this.frequency] * 1000 * spread;
  }

  private isDue(moment: Moment, now: number): boolean {
    if (!moment.playing || this.playedMs < this.dueAfterMs || now < this.quietUntil) return false;
    if (!this.deps.ready() || this.deps.busy()) return false;
    return quietAhead(this.cues, moment.position) >= CHOOSE_QUIET_SECONDS;
  }

  private ask(moment: Moment, askedByPerson: boolean): void {
    const askedAt = this.deps.now();
    const pending: Pending = { controller: new AbortController(), askedAt, askedByPerson, text: null, cues: [] };
    this.pending = pending;
    this.schedule();
    const messages = commentMessages({ title: this.title, position: moment.position, cues: this.cues });
    void this.collect(pending, messages);
  }

  private async collect(pending: Pending, messages: ChatMessage[]): Promise<void> {
    const tags = new TagStripper();
    let reply = "";
    const take = (piece: CleanPiece): void => {
      reply += piece.text;
      pending.cues.push(...piece.cues.map(({ cue }) => cue));
    };
    try {
      for await (const event of this.deps.request(messages, pending.controller.signal)) {
        if (this.pending !== pending) return;
        if (event.type === "text") take(tags.push(event.text));
        else if (event.type === "cue") pending.cues.push(event.cue);
        else if (event.type === "tool") return this.drop(pending);
        else if (event.type === "error") return this.fail(pending, event.message);
      }
    } catch (error) {
      if (this.pending === pending) this.fail(pending, (error as Error).message);
      return;
    }
    if (this.pending !== pending) return;
    take(tags.finish());
    pending.text = commentText(reply);
    if (!pending.text) this.drop(pending);
  }

  private fail(pending: Pending, message: string): void {
    pending.controller.abort();
    this.pending = null;
    this.deps.onFailed(message);
  }

  private drop(pending: Pending): void {
    pending.controller.abort();
    this.pending = null;
    this.deps.onDropped(pending.askedByPerson);
  }

  private deliver(pending: Pending, moment: Moment, now: number): void {
    if (now - pending.askedAt > LATE_AFTER_MS || this.deps.busy()) return this.drop(pending);
    if (pending.text === null) return;
    if (moment.playing && quietAhead(this.cues, moment.position) < speakingSeconds(pending.text)) return;
    this.pending = null;
    this.speaking = this.deps.say(pending.text, this.remarkCues.pick(pending.cues, now));
  }

  private watchSpeech(moment: Moment): void {
    if (!this.deps.isSaying()) {
      this.speaking = false;
      return;
    }
    if (moment.playing && quietAhead(this.cues, moment.position) <= CUE_LOOKAHEAD_SECONDS) this.cancel();
  }
}
