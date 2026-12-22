import type { ChatMessage } from "./brain";
import { interruptReply, type InterruptReason, type InterruptRecord, type Stoppable } from "./interrupt";
import { MouthDriver, type VolumeSource } from "./mouth";
import type { StreamEvent } from "./stream";
import { CLOSED_MOUTH, TextTimedSpeech, type MouthWeights } from "./visemes";
import type { Emotion, Speech } from "./speech";
import type { AvatarState } from "./avatar";

export type StreamFactory = (messages: ChatMessage[], signal: AbortSignal) => AsyncIterable<StreamEvent>;

export interface ConversationEvents {
  onState(state: AvatarState): void;
  onCaption(spoken: string, full: string): void;
  onTool(name: string): void;
  onTurnStart(): void;
  onError(message: string): void;
}

export interface ConversationDeps {
  stream: StreamFactory;
  audio: Stoppable & VolumeSource;
  events: ConversationEvents;
  speech?: Speech;
}

export const MAX_HISTORY_MESSAGES = 60;
export const MAX_INTERRUPTION_RECORDS = 50;
export const EMPTY_TURN_MESSAGE = "Arty sent no reply. Try again.";

export interface FrameResult {
  mouth: MouthWeights;
  level: number;
  emotion: Emotion;
}

export class Conversation {
  readonly history: ChatMessage[] = [];
  readonly interruptions: InterruptRecord[] = [];

  private readonly speech: Speech;
  private readonly mouth: MouthDriver;
  private controller: AbortController | null = null;
  private streamDone = true;
  private turn = 0;
  private lastCaption = "";
  private settled = true;
  private aside = false;

  constructor(private readonly deps: ConversationDeps) {
    this.speech = deps.speech ?? new TextTimedSpeech();
    this.mouth = new MouthDriver(deps.audio, this.speech);
  }

  isBusy(): boolean {
    return this.controller !== null || !this.speech.isFinished();
  }

  isSayingAside(): boolean {
    return this.aside && this.isBusy();
  }

  say(text: string): boolean {
    if (this.isBusy() || !text.trim()) return false;
    this.startReply(true);
    this.streamDone = true;
    this.speech.append(text);
    this.speech.end();
    this.deps.events.onState("speaking");
    return true;
  }

  mouthSource(): "audio" | "text" {
    return this.mouth.source();
  }

  async send(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (this.isBusy()) this.stop("barge-in");
    this.record({ role: "user", content: trimmed });
    const controller = new AbortController();
    this.controller = controller;
    const turn = this.startReply(false);
    this.deps.events.onState("thinking");
    await this.consume(turn, controller);
  }

  private startReply(aside: boolean): number {
    this.aside = aside;
    this.speech.reset();
    this.mouth.resume();
    this.lastCaption = "";
    this.streamDone = false;
    this.settled = false;
    this.turn += 1;
    this.deps.events.onTurnStart();
    return this.turn;
  }

  private async consume(turn: number, controller: AbortController): Promise<void> {
    let speaking = false;
    let heardText = false;
    let reportedError = false;
    try {
      for await (const event of this.deps.stream(this.history, controller.signal)) {
        if (turn !== this.turn) return;
        if (event.type === "text") {
          heardText = true;
          this.speech.append(event.text);
          if (!speaking) {
            speaking = true;
            this.deps.events.onState("speaking");
          }
        } else if (event.type === "tool") {
          this.deps.events.onTool(event.name);
        } else if (event.type === "error") {
          reportedError = true;
          this.deps.events.onError(event.message);
        }
      }
    } catch (error) {
      if (turn !== this.turn || controller.signal.aborted) return;
      reportedError = true;
      this.deps.events.onError((error as Error).message);
    }
    if (turn !== this.turn) return;
    if (!heardText && !reportedError) this.deps.events.onError(EMPTY_TURN_MESSAGE);
    this.speech.end();
    this.streamDone = true;
    this.controller = null;
    this.settleIfFinished();
  }

  tick(deltaMs: number): FrameResult {
    this.speech.advance(deltaMs);
    const spoken = this.speech.spokenText();
    if (spoken !== this.lastCaption) {
      this.lastCaption = spoken;
      this.deps.events.onCaption(spoken, this.speech.fullText());
    }
    this.settleIfFinished();
    const mouth = this.mouth.frame();
    const level = Math.max(mouth.aa, mouth.oh, mouth.ou, mouth.ee, mouth.ih);
    return { mouth: level === 0 ? { ...CLOSED_MOUTH } : mouth, level, emotion: this.speech.emotion() };
  }

  silence(): void {
    this.speech.silence();
  }

  private settleIfFinished(): void {
    if (this.settled || !this.streamDone || !this.speech.isFinished()) return;
    this.settled = true;
    const full = this.speech.fullText();
    if (full && !this.aside) this.record({ role: "assistant", content: full });
    this.deps.events.onState("listening");
  }

  private record(message: ChatMessage): void {
    this.history.push(message);
    if (this.history.length > MAX_HISTORY_MESSAGES) this.history.splice(0, this.history.length - MAX_HISTORY_MESSAGES);
    while (this.history.length > 0 && this.history[0].role !== "user") this.history.shift();
  }

  stop(reason: InterruptReason): InterruptRecord | null {
    if (!this.isBusy()) {
      this.deps.audio.stop();
      return null;
    }
    const controller = this.controller;
    const record = interruptReply(
      {
        audio: this.deps.audio,
        mouth: this.mouth,
        reply: { stop: () => controller?.abort() },
        speech: this.speech,
      },
      reason,
    );
    this.turn += 1;
    this.controller = null;
    this.streamDone = true;
    this.speech.stop();
    this.settled = true;
    if (record.spokenText && !this.aside) this.record({ role: "assistant", content: record.spokenText });
    this.lastCaption = record.spokenText;
    this.deps.events.onCaption(record.spokenText, record.spokenText);
    this.deps.events.onState("listening");
    this.interruptions.push(record);
    if (this.interruptions.length > MAX_INTERRUPTION_RECORDS) this.interruptions.shift();
    return record;
  }
}
