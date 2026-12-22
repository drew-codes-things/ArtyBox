import { describe, expect, it } from "vitest";
import {
  FIXED_SHOT,
  IDLE_AFTER_SECONDS,
  MIN_SHOT_BEFORE_WHOLE_BODY_SECONDS,
  MIN_SHOT_SECONDS,
  ShotDirector,
  USER_QUIET_SECONDS,
  type ShotName,
  type ShotSignals,
} from "../src/shots";

const STEP = 0.1;
const QUIET: ShotSignals = { state: "listening", hearing: false, wholeBody: false, grabbed: false, reducedMotion: false };
const SPEAKING: ShotSignals = { ...QUIET, state: "speaking" };

function run(director: ShotDirector, seconds: number, signals: ShotSignals): (ShotName | null)[] {
  return Array.from({ length: Math.round(seconds / STEP) }, () => director.tick(STEP, signals));
}

function cutTimes(shots: (ShotName | null)[]): number[] {
  return shots.flatMap((shot, index) => (index > 0 && shot !== shots[index - 1] ? [index * STEP] : []));
}

describe("shot director", () => {
  it("cuts to the face while speaking and relieves it with a waist shot", () => {
    const shots = run(new ShotDirector(), 30, SPEAKING);
    expect(shots[0]).toBe("face");
    expect(new Set(shots)).toEqual(new Set(["face", "waist"]));
  });

  it("shows the waist while listening and drifts to full length once idle", () => {
    const director = new ShotDirector();
    expect(run(director, 5, QUIET).at(-1)).toBe("waist");
    expect(run(director, IDLE_AFTER_SECONDS, QUIET).at(-1)).toBe("full");
  });

  it("goes full length soon after a gesture that needs the whole body", () => {
    const director = new ShotDirector();
    run(director, 1, SPEAKING);
    const shots = run(director, MIN_SHOT_BEFORE_WHOLE_BODY_SECONDS, { ...SPEAKING, wholeBody: true });
    expect(shots.at(-1)).toBe("full");
  });

  it("holds every shot for the minimum time, however fast the signals flip", () => {
    const director = new ShotDirector();
    const shots: (ShotName | null)[] = [];
    for (let turn = 0; turn < 60; turn += 1) shots.push(...run(director, 1, turn % 2 ? SPEAKING : QUIET));
    const times = cutTimes(shots);
    expect(times.length).toBeGreaterThan(1);
    for (let index = 1; index < times.length; index += 1) expect(times[index] - times[index - 1]).toBeGreaterThanOrEqual(MIN_SHOT_SECONDS - STEP);
  });

  it("stays off while the person holds the camera and for a while after", () => {
    const director = new ShotDirector();
    expect(run(director, USER_QUIET_SECONDS * 2, { ...QUIET, grabbed: true }).every((shot) => shot === null)).toBe(true);
    expect(run(director, USER_QUIET_SECONDS - 1, QUIET).every((shot) => shot === null)).toBe(true);
    expect(run(director, 2, QUIET).at(-1)).not.toBeNull();
  });

  it("gives the camera back and takes it again on one release", () => {
    const director = new ShotDirector();
    director.hold();
    expect(run(director, USER_QUIET_SECONDS * 3, QUIET).every((shot) => shot === null)).toBe(true);
    director.release();
    expect(director.tick(STEP, SPEAKING)).toBe("face");
  });

  it("keeps one fixed framing under reduced motion whatever happens", () => {
    const director = new ShotDirector();
    run(director, 1, SPEAKING);
    const still = { reducedMotion: true };
    const shots = [...run(director, 30, { ...SPEAKING, ...still }), ...run(director, 60, { ...QUIET, ...still, wholeBody: true })];
    expect(new Set(shots)).toEqual(new Set([FIXED_SHOT]));
  });
});
