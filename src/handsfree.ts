import { shouldHold, type SpeechOnset } from "./echo";
import { micProblem, type Mic, type MicProblem } from "./micinput";
import type { PushToTalkHandlers } from "./recognition";
import { SpeechDetector } from "./speechdetect";

export const ECHO_TAIL_MS = 500;
export const QUICK_END_MS = 1000;
export const MAX_QUICK_ENDS = 5;
export const END_WAIT_MS = 5000;
export const MAX_STALLS = 2;

export type HandsFreeState = "off" | "opening" | "listening" | "hearing";
export type HandsFreeProblem = MicProblem | "lost" | "muted" | "service";

export interface Recognizer {
  start(): void;
  stop(): void;
  cancel(): void;
}

export interface HandsFreeDeps {
  createMic(): Mic;
  createRecognizer(handlers: PushToTalkHandlers): Recognizer;
  isReplying(): boolean;
  replyText(): string;
  talkOver(): void;
  send(text: string): void;
  hold(text: string, film: boolean): void;
  filmAudible(): boolean;
  onMuted(muted: boolean): void;
  onTranscript(text: string, film: boolean): void;
  onState(state: HandsFreeState): void;
  onProblem(problem: HandsFreeProblem): void;
  onWorking(): void;
  now?(): number;
}

interface Session {
  recognizer: Recognizer;
  startedAt: number;
  spoke: boolean;
  finishing: boolean;
  carried: string;
  echo: string;
  onset: SpeechOnset;
  film: boolean;
  latest: string;
  waitedMs: number;
}

function joined(first: string, second: string): string {
  return `${first} ${second}`.trim();
}

const FATAL_RECOGNITION_ERRORS: Record<string, HandsFreeProblem> = {
  "not-allowed": "blocked",
  "service-not-allowed": "blocked",
  "audio-capture": "missing",
  network: "service",
  "language-not-supported": "service",
};

export function recognitionProblem(code: string | undefined): HandsFreeProblem | null {
  return (code && FATAL_RECOGNITION_ERRORS[code]) || null;
}

export class HandsFree {
  private state: HandsFreeState = "off";
  private mic: Mic | null = null;
  private detector = new SpeechDetector();
  private session: Session | null = null;
  private tailMs = 0;
  private quickEnds = 0;
  private stalls = 0;
  private muted = false;
  private sinceReplyMs = Infinity;
  private onset: SpeechOnset = "clear";
  private onsetInFilm = false;
  private readonly now: () => number;

  constructor(private readonly deps: HandsFreeDeps) {
    this.now = deps.now ?? (() => Date.now());
  }

  isOn(): boolean {
    return this.state !== "off";
  }

  async start(): Promise<void> {
    if (this.isOn()) return;
    const mic = this.deps.createMic();
    this.mic = mic;
    this.detector = new SpeechDetector();
    this.tailMs = 0;
    this.quickEnds = 0;
    this.stalls = 0;
    this.muted = false;
    this.sinceReplyMs = Infinity;
    this.onset = "clear";
    this.onsetInFilm = false;
    this.show("opening");
    try {
      await mic.open({
        onFrame: (samples, frameMs) => {
          if (this.mic === mic) this.hear(samples, frameMs);
        },
        onLost: () => {
          if (this.mic === mic) this.fail("lost");
        },
        onMuted: (muted) => {
          if (this.mic !== mic) return;
          this.muted = muted;
          this.deps.onMuted(muted);
        },
      });
    } catch (error) {
      if (this.mic === mic) this.fail(micProblem(error));
      return;
    }
    if (this.mic !== mic) return;
    this.show("listening");
    this.deps.onWorking();
    if (this.muted) this.deps.onMuted(true);
    this.beginSession();
  }

  stop(): void {
    if (!this.isOn()) return;
    this.mic?.close();
    this.mic = null;
    this.endSession();
    this.show("off");
  }

  skipFilmLine(): void {
    const session = this.session;
    if (!session?.film || !(session.carried || session.latest)) return;
    this.endSession();
    this.beginSession("", session.echo, this.detector.isHearing());
  }

  private fail(problem: HandsFreeProblem): void {
    this.stop();
    this.deps.onProblem(problem);
  }

  private show(state: HandsFreeState): void {
    if (state === this.state) return;
    this.state = state;
    this.deps.onState(state);
  }

  private hear(samples: ArrayLike<number>, frameMs: number): void {
    this.awaitEnd(frameMs);
    if (!this.isOn()) return;
    const replying = this.deps.isReplying();
    const replyStarts = replying && this.sinceReplyMs > 0;
    this.sinceReplyMs = replying ? 0 : this.sinceReplyMs + frameMs;
    this.tailMs = replying ? ECHO_TAIL_MS : Math.max(0, this.tailMs - frameMs);
    if (replying && this.session) this.session.echo = this.deps.replyText();
    const filmAudible = this.deps.filmAudible();
    if (filmAudible && this.session && !this.session.finishing) this.session.film = true;
    if (replyStarts && this.detector.isHearingClearly()) this.deps.talkOver();
    const wasQuiet = !this.detector.isHearing() && !this.detector.isCandidate();
    const event = this.detector.push(samples, frameMs, this.tailMs > 0, replying);
    if (wasQuiet && this.detector.isCandidate()) {
      this.onset = this.onsetNow();
      this.onsetInFilm = filmAudible;
    }
    if (event === "start") this.speechStarted(replying);
    else if (event === "end") this.speechEnded();
    else if (this.isEchoFilterStale() || this.isFilmSoundStale(filmAudible)) this.discardSession();
  }

  private onsetNow(): SpeechOnset {
    if (this.sinceReplyMs === 0) return "during";
    return this.sinceReplyMs <= ECHO_TAIL_MS ? "just-after" : "clear";
  }

  private isEchoFilterStale(): boolean {
    const session = this.session;
    if (!session?.echo || session.spoke || this.tailMs > 0) return false;
    return !this.detector.isHearing() && !this.detector.isCandidate();
  }

  private isFilmSoundStale(filmAudible: boolean): boolean {
    const session = this.session;
    if (!session?.film || session.spoke || filmAudible) return false;
    return !this.detector.isHearing() && !this.detector.isCandidate();
  }

  private awaitEnd(frameMs: number): void {
    const session = this.session;
    if (!session?.finishing) return;
    session.waitedMs += frameMs;
    if (session.waitedMs < END_WAIT_MS) return;
    this.endSession();
    this.stalls += 1;
    const heard = joined(session.carried, session.latest);
    if (heard) this.deps.hold(heard, session.film);
    if (this.stalls >= MAX_STALLS) return this.fail("service");
    this.beginSession();
  }

  private speechStarted(replying: boolean): void {
    if (this.session && !this.session.finishing) {
      this.session.spoke = true;
      this.session.onset = this.onset;
      this.session.film ||= this.onsetInFilm;
    }
    this.show("hearing");
    if (replying) this.deps.talkOver();
  }

  private speechEnded(): void {
    this.show("listening");
    const session = this.session;
    if (!session || session.finishing) return;
    session.finishing = true;
    session.recognizer.stop();
  }

  private beginSession(carried = "", echo = "", film = false): void {
    const session: Session = {
      recognizer: this.deps.createRecognizer({
        onTranscript: (text) => this.transcribed(session, text),
        onEnd: (text) => this.recognized(session, text),
        onError: (_message, code) => this.recognitionFailed(session, code),
      }),
      startedAt: this.now(),
      spoke: this.detector.isHearing(),
      finishing: false,
      carried,
      echo,
      onset: this.detector.isHearing() ? this.onset : "clear",
      film: film || (this.detector.isHearing() && this.onsetInFilm),
      latest: "",
      waitedMs: 0,
    };
    this.session = session;
    try {
      session.recognizer.start();
    } catch {
      this.fail("service");
    }
  }

  private endSession(): void {
    const session = this.session;
    this.session = null;
    session?.recognizer.cancel();
  }

  private discardSession(): void {
    if (!this.session || this.session.finishing) return;
    this.endSession();
    this.beginSession();
  }

  private transcribed(session: Session, text: string): void {
    if (session !== this.session || !session.spoke) return;
    session.latest = text;
    this.deps.onTranscript(joined(session.carried, text), session.film);
  }

  private recognized(session: Session, text: string): void {
    if (session !== this.session) return;
    this.session = null;
    this.stalls = 0;
    this.countQuickEnd(session, text);
    if (this.quickEnds >= MAX_QUICK_ENDS) return this.fail("service");
    const heard = session.spoke ? joined(session.carried, text) : "";
    const stillSpeaking = !session.finishing && this.detector.isHearing();
    if (heard && !stillSpeaking) this.deliver(heard, session);
    if (!this.isOn()) return;
    const replyAudible = this.deps.isReplying() || this.tailMs > 0;
    const echo = replyAudible ? this.deps.replyText() : "";
    if (stillSpeaking) this.beginSession(heard, session.echo || echo, session.film);
    else this.beginSession("", echo);
  }

  private deliver(heard: string, session: Session): void {
    if (session.film || shouldHold(heard, session.echo, session.onset)) this.deps.hold(heard, session.film);
    else this.deps.send(heard);
  }

  private countQuickEnd(session: Session, text: string): void {
    const quick = !session.finishing && !text && this.now() - session.startedAt < QUICK_END_MS;
    this.quickEnds = quick ? this.quickEnds + 1 : 0;
  }

  private recognitionFailed(session: Session, code: string | undefined): void {
    const problem = recognitionProblem(code);
    if (session === this.session && problem) this.fail(problem);
  }
}
