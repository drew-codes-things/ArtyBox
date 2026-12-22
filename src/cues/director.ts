import type { Move } from "../moves/format";
import { CUE_LIMITS, NO_FEELING, type Cue, type CueGesture, type Emotion, type Feeling } from "./protocol";
import type { PlacedCue } from "./tags";

export const GUESS_STRENGTH = 0.5;
export const GESTURE_PATIENCE_MS = 1500;
const MS_PER_SECOND = 1000;

export interface CueActions {
  playGesture(name: CueGesture): boolean;
  askOutfit(id: string): boolean;
  playMove?(move: Move): boolean;
}

interface Timed<Value> {
  value: Value;
  leftMs: number;
}

export class CueDirector {
  guessesFromWords = true;

  private queue: PlacedCue[] = [];
  private accepted = 0;
  private outfitsAsked = 0;
  private carriesMove = false;
  private carriesEmotion = false;
  private feeling: Timed<Feeling> | null = null;
  private gesture: Timed<CueGesture | Move> | null = null;

  constructor(private readonly actions: CueActions) {}

  add({ cue, at }: PlacedCue): void {
    if (this.accepted >= CUE_LIMITS.maxCuesPerReply) return;
    if (cue.type === "move" && this.carriesMove) return;
    if (cue.type === "move") this.carriesMove = true;
    if (cue.type === "emotion") this.carriesEmotion = true;
    this.accepted += 1;
    this.queue.push({ cue, at });
  }

  clear(): void {
    this.queue = [];
    this.accepted = 0;
    this.outfitsAsked = 0;
    this.carriesMove = false;
    this.carriesEmotion = false;
    this.feeling = null;
    this.gesture = null;
  }

  advance(deltaMs: number, spoken: string, isFinished: boolean, guessed: Emotion): Feeling {
    this.age(deltaMs);
    while (this.queue.length > 0 && (isFinished || spoken.slice(this.queue[0].at).trim() !== "")) this.start(this.queue.shift()!.cue);
    if (this.gesture && this.play(this.gesture.value)) this.gesture = null;
    if (this.feeling) return this.feeling.value;
    const mayGuess = this.guessesFromWords && !this.carriesEmotion && guessed !== "neutral";
    return mayGuess ? { emotion: guessed, strength: GUESS_STRENGTH } : NO_FEELING;
  }

  private play(value: CueGesture | Move): boolean {
    if (typeof value === "string") return this.actions.playGesture(value);
    return this.actions.playMove?.(value) ?? true;
  }

  private age(deltaMs: number): void {
    if (this.feeling) this.feeling.leftMs -= deltaMs;
    if (this.feeling && this.feeling.leftMs <= 0) this.feeling = null;
    if (this.gesture) this.gesture.leftMs -= deltaMs;
    if (this.gesture && this.gesture.leftMs <= 0) this.gesture = null;
  }

  private start(cue: Cue): void {
    if (cue.type === "emotion") this.feeling = { value: { emotion: cue.name, strength: cue.strength }, leftMs: cue.seconds * MS_PER_SECOND };
    else if (cue.type === "gesture") this.gesture = { value: cue.name, leftMs: GESTURE_PATIENCE_MS };
    else if (cue.type === "move") this.gesture = { value: cue.move, leftMs: GESTURE_PATIENCE_MS };
    else if (this.outfitsAsked < CUE_LIMITS.maxOutfitsPerReply && this.actions.askOutfit(cue.id)) this.outfitsAsked += 1;
  }
}
