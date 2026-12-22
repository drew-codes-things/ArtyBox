import type { ChatMessage } from "./brain";
import { interruptReply, type InterruptReason, type InterruptRecord, type Stoppable } from "./interrupt";
import { MouthDriver, type VolumeSource } from "./mouth";
import type { StreamEvent } from "./stream";
import { CLOSED_MOUTH, TextTimedSpeech, type MouthWeights } from "./visemes";
import { CueDirector, type CueActions } from "./cues/director";
import type { Cue, Emotion } from "./cues/protocol";
import { TagStripper, type CleanPiece } from "./cues/tags";
import type { Speech } from "./speech";
import type { AvatarState } from "./avatar";

export type StreamFactory = (messages: ChatMessage[], signal: AbortSignal, toolsOff: boolean) => AsyncIterable<StreamEvent>;

export interface ConversationEvents {
  onState(state: AvatarState): void;
  onCaption(spoken: string, full: string): void;
  onTool(name: string): void;
  onTurnStart(aside: boolean): void;
  onError(message: string): void;
  onGesture?: CueActions["playGesture"];
  onOutfit?: CueActions["askOutfit"];
  onMove?: CueActions["playMove"];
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
  strength: number;
}

export class Conversation {
  readonly history: ChatMessage[] = [];
  readonly interruptions: InterruptRecord[] = [];
  readonly cues: CueDirector;

  private readonly speech: Speech;
  private readonly mouth: MouthDriver;
  private readonly tags = new TagStripper();
  private receivedLength = 0;
  private controller: AbortController | null = null;
  private streamDone = true;
  private turn = 0;
  private lastCaption = "";
  private settled = true;
  private aside = false;

  constructor(private readonly deps: ConversationDeps) {
    this.speech = deps.speech ?? new TextTimedSpeech();
    this.mouth = new MouthDriver(deps.audio, this.speech);
    this.cues = new CueDirector({
      playGesture: (name) => deps.events.onGesture?.(name) ?? true,
      askOutfit: (id) => deps.events.onOutfit?.(id) ?? false,
      playMove: (move) => deps.events.onMove?.(move) ?? true,
    });
  }

  isBusy(): boolean {
    return this.controller !== null || !this.speech.isFinished();
  }

  isSayingAside(): boolean {
    return this.aside && this.isBusy();
  }

  say(text: string, cues: readonly Cue[] = []): boolean {
    if (this.isBusy() || !text.trim()) return false;
    this.startReply(true);
    for (const cue of cues) this.cues.add({ cue, at: 0 });
    this.streamDone = true;
    this.speech.append(text);
    this.speech.end();
    this.deps.events.onState("speaking");
    return true;
  }

  mouthSource(): "audio" | "text" {
    return this.mouth.source();
  }

  async send(text: string, toolsOff = false): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (this.isBusy()) this.stop("barge-in");
    this.record({ role: "user", content: trimmed });
    const controller = new AbortController();
    this.controller = controller;
    const turn = this.startReply(false);
    this.deps.events.onState("thinking");
    await this.consume(turn, controller, toolsOff);
  }

  private startReply(aside: boolean): number {
    this.aside = aside;
    this.speech.reset();
    this.cues.clear();
    this.tags.reset();
    this.receivedLength = 0;
    this.mouth.resume();
    this.lastCaption = "";
    this.streamDone = false;
    this.settled = false;
    this.turn += 1;
    this.deps.events.onTurnStart(aside);
    return this.turn;
  }

  private async consume(turn: number, controller: AbortController, toolsOff: boolean): Promise<void> {
    let speaking = false;
    let heardText = false;
    let reportedError = false;
    try {
      for await (const event of this.deps.stream(this.history, controller.signal, toolsOff)) {
        if (turn !== this.turn) return;
        if (event.type === "text") {
          const isTextShown = this.receive(this.tags.push(event.text));
          heardText ||= isTextShown;
          if (isTextShown && !speaking) {
            speaking = true;
            this.deps.events.onState("speaking");
          }
        } else if (event.type === "cue") {
          this.cues.add({ cue: event.cue, at: this.receivedLength });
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
    heardText = this.receive(this.tags.finish()) || heardText;
    if (!heardText && !reportedError) this.deps.events.onError(EMPTY_TURN_MESSAGE);
    this.speech.end();
    this.streamDone = true;
    this.controller = null;
    this.settleIfFinished();
  }

  private receive(piece: CleanPiece): boolean {
    for (const placed of piece.cues) this.cues.add(placed);
    this.receivedLength += piece.text.length;
    this.speech.append(piece.text);
    return piece.text !== "";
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
    const feeling = this.cues.advance(deltaMs, spoken, this.streamDone && this.speech.isFinished(), this.speech.emotion());
    return { mouth: level === 0 ? { ...CLOSED_MOUTH } : mouth, level, ...feeling };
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
    this.cues.clear();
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
