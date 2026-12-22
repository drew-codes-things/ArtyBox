import { describe, expect, it } from "vitest";
import { END_SILENCE_MS, MAX_UTTERANCE_MS, SpeechDetector, type SpeechEvent } from "../src/speechdetect";
import { FRAME_MS, frame, frames, syllables } from "./helpers/frames";

const SILENCE = 0.002;
const ROOM_NOISE = 0.01;
const FAN = 0.04;
const VOICE = 0.15;
const ECHO = 0.035;

function run(detector: SpeechDetector, input: Float32Array[], guarded = false): SpeechEvent[] {
  return input.map((samples) => detector.push(samples, FRAME_MS, guarded)).filter((event) => event !== null);
}

function settled(level = SILENCE, guarded = false): SpeechDetector {
  const detector = new SpeechDetector();
  run(detector, frames(level, 1000), guarded);
  return detector;
}

describe("speech detection", () => {
  it("hears nothing in silence", () => {
    expect(run(new SpeechDetector(), frames(0, 5000))).toEqual([]);
  });

  it("hears nothing in steady room noise", () => {
    expect(run(new SpeechDetector(), frames(ROOM_NOISE, 8000))).toEqual([]);
  });

  it("hears nothing when a fan was already on as the mic opened", () => {
    expect(run(new SpeechDetector(), frames(FAN, 8000))).toEqual([]);
  });

  it("lets go of a fan that switches on later and hears speech over it", () => {
    const detector = settled();
    const events = run(detector, frames(FAN, 8000));
    expect(events.filter((event) => event === "start").length).toBe(events.filter((event) => event === "end").length);
    expect(detector.isHearing()).toBe(false);
    expect(run(detector, syllables(0.3, FAN, 1000))).toEqual(["start"]);
  });

  it("finds the start and the end of a spoken sentence", () => {
    const detector = settled();
    expect(run(detector, syllables(VOICE, SILENCE, 2000))).toEqual(["start"]);
    expect(detector.isHearing()).toBe(true);
    expect(run(detector, frames(SILENCE, END_SILENCE_MS - 2 * FRAME_MS))).toEqual([]);
    expect(run(detector, frames(SILENCE, 3 * FRAME_MS))).toEqual(["end"]);
  });

  it("keeps one utterance across a short pause", () => {
    const detector = settled();
    const spoken = [...syllables(VOICE, SILENCE, 800), ...frames(SILENCE, 400), ...syllables(VOICE, SILENCE, 800)];
    expect(run(detector, spoken)).toEqual(["start"]);
  });

  it("ignores a click", () => {
    const detector = settled();
    expect(run(detector, [frame(0.5), frame(0.4), ...frames(SILENCE, 600)])).toEqual(["drop"]);
  });

  it("ends an utterance that never stops", () => {
    const detector = settled();
    const events = run(detector, syllables(VOICE, SILENCE, MAX_UTTERANCE_MS + 1000));
    expect(events.slice(0, 2)).toEqual(["start", "end"]);
  });

  it("survives empty and broken frames", () => {
    const detector = settled();
    expect(detector.push([], FRAME_MS, false)).toBeNull();
    expect(detector.push([Number.NaN], FRAME_MS, false)).toBeNull();
    expect(run(detector, syllables(VOICE, SILENCE, 600))).toEqual(["start"]);
  });
});

describe("talking over a reply", () => {
  it("is not triggered by a cough", () => {
    const detector = settled(SILENCE, true);
    expect(run(detector, [...frames(0.3, 360), ...frames(SILENCE, 800)], true)).toEqual(["drop"]);
  });

  it("is not triggered by a short mm-hm", () => {
    const detector = settled(SILENCE, true);
    const agreeing = [...frames(0.1, 200), ...frames(SILENCE, 120), ...frames(0.1, 240), ...frames(SILENCE, 800)];
    expect(run(detector, agreeing, true)).toEqual(["drop"]);
  });

  it("is not triggered by the character's own voice left over after echo cancellation", () => {
    const detector = settled(SILENCE, true);
    expect(run(detector, syllables(ECHO, SILENCE, 6000), true)).toEqual([]);
  });

  it("is triggered by speech over that echo, within a second", () => {
    const detector = settled(SILENCE, true);
    run(detector, syllables(ECHO, SILENCE, 2000), true);
    expect(run(detector, syllables(VOICE, ECHO, 800), true)).toEqual(["start"]);
  });

  it("takes the same quiet voice as speech when nothing is being said", () => {
    expect(run(settled(), syllables(ECHO, SILENCE, 1000))).toEqual(["start"]);
  });
});
