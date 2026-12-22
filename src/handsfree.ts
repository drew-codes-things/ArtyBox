import { withoutEcho } from "./echo";
import { micProblem, type Mic, type MicProblem } from "./micinput";
import type { PushToTalkHandlers } from "./recognition";
import { SpeechDetector } from "./speechdetect";

export const ECHO_TAIL_MS = 500;
export const QUICK_END_MS = 1000;
export const MAX_QUICK_ENDS = 5;

export type HandsFreeState = "off" | "opening" | "listening" | "hearing";
export type HandsFreeProblem = MicProblem | "lost" | "service";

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
  onTranscript(text: string): void;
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
    this.show("opening");
    try {
      await mic.open({
        onFrame: (samples, frameMs) => {
          if (this.mic === mic) this.hear(samples, frameMs);
        },
        onLost: () => {
          if (this.mic === mic) this.fail("lost");
        },
      });
    } catch (error) {
      if (this.mic === mic) this.fail(micProblem(error));
      return;
    }
    if (this.mic !== mic) return;
    this.show("listening");
    this.deps.onWorking();
    this.beginSession();
  }

  stop(): void {
    if (!this.isOn()) return;
    this.mic?.close();
    this.mic = null;
    this.endSession();
    this.show("off");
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
    const replying = this.deps.isReplying();
    const replyJustOver = !replying && this.tailMs > 0 && this.tailMs <= frameMs;
    this.tailMs = replying ? ECHO_TAIL_MS : Math.max(0, this.tailMs - frameMs);
    if (replying && this.session) this.session.echo = this.deps.replyText();
    const event = this.detector.push(samples, frameMs, this.tailMs > 0);
    if (event === "start") this.speechStarted(replying);
    else if (event === "end") this.speechEnded();
    else if (replyJustOver && !this.detector.isHearing() && !this.detector.isCandidate()) this.discardSession();
  }

  private speechStarted(replying: boolean): void {
    if (this.session) this.session.spoke = true;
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

  private beginSession(carried = "", echo = ""): void {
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

  private heardIn(session: Session, text: string): string {
    const own = session.echo ? withoutEcho(text, session.echo) : text;
    return `${session.carried} ${own}`.trim();
  }

  private transcribed(session: Session, text: string): void {
    if (session !== this.session || !session.spoke) return;
    this.deps.onTranscript(this.heardIn(session, text));
  }

  private recognized(session: Session, text: string): void {
    if (session !== this.session) return;
    this.session = null;
    this.countQuickEnd(session, text);
    if (this.quickEnds >= MAX_QUICK_ENDS) return this.fail("service");
    const heard = session.spoke ? this.heardIn(session, text) : "";
    const stillSpeaking = !session.finishing && this.detector.isHearing();
    if (heard && !stillSpeaking) this.deps.send(heard);
    if (!this.isOn()) return;
    const echo = this.deps.isReplying() ? this.deps.replyText() : "";
    this.beginSession(stillSpeaking ? heard : "", echo);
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
