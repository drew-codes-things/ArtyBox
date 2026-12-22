import { describe, expect, it, vi } from "vitest";
import { CueDirector, GESTURE_PATIENCE_MS, GUESS_STRENGTH } from "../src/cues/director";
import { GESTURE_GAP_S, GestureGate } from "../src/cues/gesturegate";
import { CUE_LIMITS, NO_FEELING, makeCue, type Cue } from "../src/cues/protocol";

const TEXT = "One is here. Two is here. ";
const SECOND_AT = 13;

function rig(canPlay = true) {
  const state = { canPlay };
  const playGesture = vi.fn(() => state.canPlay);
  const askOutfit = vi.fn((id: string) => id !== "unknown");
  return { director: new CueDirector({ playGesture, askOutfit }), playGesture, askOutfit, state };
}

function cue(type: string, value: string, strength?: number, seconds?: number): Cue {
  return makeCue(type, value, strength, seconds)!;
}

describe("feelings in time", () => {
  it("start when their sentence is heard, one after the other", () => {
    const { director } = rig();
    director.add({ cue: cue("emotion", "happy", 0.8), at: 0 });
    director.add({ cue: cue("emotion", "sad", 0.4), at: SECOND_AT });
    expect(director.advance(16, "", false, "neutral")).toEqual(NO_FEELING);
    expect(director.advance(16, "O", false, "neutral")).toEqual({ emotion: "happy", strength: 0.8 });
    expect(director.advance(16, TEXT.slice(0, SECOND_AT), false, "neutral").emotion).toBe("happy");
    expect(director.advance(16, TEXT.slice(0, SECOND_AT + 1), false, "neutral")).toEqual({ emotion: "sad", strength: 0.4 });
  });

  it("wait through the space between two sentences", () => {
    const { director } = rig();
    director.add({ cue: cue("emotion", "sad"), at: SECOND_AT - 1 });
    expect(director.advance(16, TEXT.slice(0, SECOND_AT), false, "neutral")).toEqual(NO_FEELING);
    expect(director.advance(16, TEXT.slice(0, SECOND_AT + 1), false, "neutral").emotion).toBe("sad");
  });

  it("end after their length", () => {
    const { director } = rig();
    director.add({ cue: cue("emotion", "proud", 1, 2), at: 0 });
    director.advance(16, "One", false, "neutral");
    expect(director.advance(1999, "One", false, "neutral").emotion).toBe("proud");
    expect(director.advance(1, "One", false, "neutral")).toEqual(NO_FEELING);
  });

  it("come at the end of the reply when no text follows them", () => {
    const { director } = rig();
    director.add({ cue: cue("emotion", "shy"), at: TEXT.length });
    expect(director.advance(16, TEXT, false, "neutral")).toEqual(NO_FEELING);
    expect(director.advance(16, TEXT, true, "neutral").emotion).toBe("shy");
  });

  it("all go at once when cleared", () => {
    const { director, playGesture, askOutfit } = rig(false);
    for (const at of [0, SECOND_AT]) {
      director.add({ cue: cue("emotion", "happy"), at });
      director.add({ cue: cue("gesture", "nod"), at });
    }
    director.add({ cue: cue("outfit", "red"), at: SECOND_AT });
    director.advance(16, "One", false, "neutral");
    playGesture.mockClear();
    director.clear();
    expect(director.advance(16, TEXT, true, "neutral")).toEqual(NO_FEELING);
    expect(playGesture).not.toHaveBeenCalled();
    expect(askOutfit).not.toHaveBeenCalled();
  });

  it("are limited in number", () => {
    const { director, askOutfit } = rig();
    director.add({ cue: cue("outfit", "red"), at: 0 });
    director.add({ cue: cue("outfit", "blue"), at: 0 });
    for (let count = 1; count < CUE_LIMITS.maxCuesPerReply; count += 1) director.add({ cue: cue("emotion", "happy"), at: 0 });
    director.add({ cue: cue("emotion", "sad"), at: 0 });
    expect(director.advance(16, "One", false, "neutral").emotion).toBe("happy");
    expect(askOutfit.mock.calls).toEqual([["red"]]);
  });
});

describe("the one outfit question of a reply", () => {
  it("is not used up by an id nobody knows", () => {
    const { director, askOutfit } = rig();
    for (const id of ["unknown", "red", "blue"]) director.add({ cue: cue("outfit", id), at: 0 });
    director.advance(16, "One", false, "neutral");
    expect(askOutfit.mock.calls).toEqual([["unknown"], ["red"]]);
    director.clear();
    director.add({ cue: cue("outfit", "blue"), at: 0 });
    director.advance(16, "One", false, "neutral");
    expect(askOutfit).toHaveBeenLastCalledWith("blue");
  });
});

describe("a feeling guessed from the words", () => {
  it("is light, and gives way to a reply that names its own", () => {
    const { director } = rig();
    expect(director.advance(16, "One", false, "sad")).toEqual({ emotion: "sad", strength: GUESS_STRENGTH });
    director.add({ cue: cue("emotion", "calm"), at: SECOND_AT });
    expect(director.advance(16, "One", false, "sad")).toEqual(NO_FEELING);
    director.clear();
    expect(director.advance(16, "One", false, "sad").emotion).toBe("sad");
  });

  it("is off when the person turned it off", () => {
    const { director } = rig();
    director.guessesFromWords = false;
    expect(director.advance(16, "One", false, "happy")).toEqual(NO_FEELING);
  });
});

describe("gestures", () => {
  it("wait a moment for the body and are then dropped", () => {
    const { director, playGesture, state } = rig(false);
    director.add({ cue: cue("gesture", "nod"), at: 0 });
    director.advance(16, "One", false, "neutral");
    state.canPlay = true;
    director.advance(16, "One", false, "neutral");
    director.advance(16, "One", false, "neutral");
    expect(playGesture).toHaveBeenCalledTimes(2);

    state.canPlay = false;
    director.add({ cue: cue("gesture", "tilt"), at: 0 });
    director.advance(16, "One", false, "neutral");
    director.advance(GESTURE_PATIENCE_MS, "One", false, "neutral");
    state.canPlay = true;
    playGesture.mockClear();
    director.advance(16, "One", false, "neutral");
    expect(playGesture).not.toHaveBeenCalled();
  });

  it("keep apart and never repeat the last one", () => {
    const gate = new GestureGate();
    expect(gate.allows("nod", 0)).toBe(true);
    gate.noteCued("nod", 0);
    expect(gate.allows("tilt", GESTURE_GAP_S - 0.1)).toBe(false);
    expect(gate.allows("tilt", GESTURE_GAP_S)).toBe(true);
    expect(gate.allows("nod", 1000)).toBe(false);
    gate.noteCued("tilt", 1000 - GESTURE_GAP_S);
    expect(gate.allows("nod", 1000)).toBe(true);
  });
});
