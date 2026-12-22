import { GUESS_STRENGTH } from "../cues/director";
import type { Cue, CueGesture } from "../cues/protocol";

export const REMARK_GESTURE_GAP_MS = 180000;

const SMALL_GESTURES: ReadonlySet<CueGesture> = new Set(["nod", "tilt"]);

export class RemarkCues {
  private lastGestureAt = -Infinity;

  pick(cues: readonly Cue[], now: number): Cue[] {
    const picked: Cue[] = [];
    const emotion = cues.find((cue) => cue.type === "emotion");
    if (emotion) picked.push({ ...emotion, strength: Math.min(GUESS_STRENGTH, emotion.strength) });
    const gesture = cues.find((cue) => cue.type === "gesture" && SMALL_GESTURES.has(cue.name));
    if (gesture && now - this.lastGestureAt >= REMARK_GESTURE_GAP_MS) {
      this.lastGestureAt = now;
      picked.push(gesture);
    }
    return picked;
  }
}
