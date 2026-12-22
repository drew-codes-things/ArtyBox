import { CUE_LIMITS, NO_FEELING, type Cue, type CueGesture, type Emotion, type Feeling } from "./protocol";
import type { PlacedCue } from "./tags";

export const GUESS_STRENGTH = 0.5;
export const GESTURE_PATIENCE_MS = 1500;
const MS_PER_SECOND = 1000;

export interface CueActions {
  playGesture(name: CueGesture): boolean;
  askOutfit(id: string): void;
}

interface Timed<Value> {
  value: Value;
  leftMs: number;
}

export class CueDirector {
  guessesFromWords = true;

  private queue: PlacedCue[] = [];
  private accepted = 0;
  private outfits = 0;
  private carriesEmotion = false;
  private feeling: Timed<Feeling> | null = null;
  private gesture: Timed<CueGesture> | null = null;

  constructor(private readonly actions: CueActions) {}

  add({ cue, at }: PlacedCue): void {
    if (this.accepted >= CUE_LIMITS.maxCuesPerReply) return;
    if (cue.type === "outfit" && this.outfits >= CUE_LIMITS.maxOutfitsPerReply) return;
    if (cue.type === "outfit") this.outfits += 1;
    if (cue.type === "emotion") this.carriesEmotion = true;
    this.accepted += 1;
    this.queue.push({ cue, at });
  }

  clear(): void {
    this.queue = [];
    this.accepted = 0;
    this.outfits = 0;
    this.carriesEmotion = false;
    this.feeling = null;
    this.gesture = null;
  }

  advance(deltaMs: number, spoken: string, isFinished: boolean, guessed: Emotion): Feeling {
    this.age(deltaMs);
    while (this.queue.length > 0 && (isFinished || spoken.slice(this.queue[0].at).trim() !== "")) this.start(this.queue.shift()!.cue);
    if (this.gesture && this.actions.playGesture(this.gesture.value)) this.gesture = null;
    if (this.feeling) return this.feeling.value;
    const mayGuess = this.guessesFromWords && !this.carriesEmotion && guessed !== "neutral";
    return mayGuess ? { emotion: guessed, strength: GUESS_STRENGTH } : NO_FEELING;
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
    else this.actions.askOutfit(cue.id);
  }
}
