import { describe, expect, it } from "vitest";
import { MOTION_LIMITS, MOTION_SLOTS, SpeechMotion, motionSlot, parseBodyMotion, seededRandom } from "../src/speechmotion";

const FRAME = 1 / 60;

function syllables(frame: number): number {
  return frame % 24 < 9 ? 0.7 : 0;
}

function largest(motion: SpeechMotion): number {
  let found = 0;
  for (const value of motion.offsets) found = Math.max(found, Math.abs(value));
  return found;
}

function talk(motion: SpeechMotion, frames: number, strength = 1, each: (frame: number) => void = () => undefined): void {
  for (let frame = 0; frame < frames; frame += 1) {
    motion.step(FRAME, syllables(frame), "", true, strength);
    each(frame);
  }
}

function peakAfter(text: string, slot: number): number {
  const motion = new SpeechMotion(3);
  let peak = 0;
  for (let frame = 0; frame < 90; frame += 1) {
    motion.step(FRAME, 0, text, true, 1);
    if (Math.abs(motion.offsets[slot]) > Math.abs(peak)) peak = motion.offsets[slot];
  }
  return peak;
}

function cueFor(text: string): string | null {
  const motion = new SpeechMotion(3);
  motion.step(FRAME, 0, text, true, 1);
  return motion.cueName;
}

describe("body motion while speaking", () => {
  it("makes beats on loud parts and never the same one twice running", () => {
    const motion = new SpeechMotion(7);
    const beats: string[] = [];
    let previous: string | null = null;
    talk(motion, 60 * 120, 1, () => {
      const name = motion.beatName;
      if (name && !previous) beats.push(name);
      previous = name;
    });
    expect(beats.length).toBeGreaterThan(40);
    expect(new Set(beats).size).toBeGreaterThanOrEqual(5);
    for (let index = 1; index < beats.length; index += 1) expect(beats[index]).not.toBe(beats[index - 1]);
  });

  it("repeats itself exactly for one seed and differs for another", () => {
    const record = (seed: number): number[] => {
      const motion = new SpeechMotion(seed);
      const seen: number[] = [];
      talk(motion, 600, 1, () => seen.push(...motion.offsets));
      return seen;
    };
    expect(record(11)).toEqual(record(11));
    expect(record(11)).not.toEqual(record(12));
    expect(seededRandom(5)()).toBe(seededRandom(5)());
  });

  it("stays still while nothing is heard", () => {
    const motion = new SpeechMotion(1);
    for (let frame = 0; frame < 600; frame += 1) motion.step(FRAME, 0, "", true, 1);
    expect(largest(motion)).toBe(0);
    expect(motion.moving).toBe(false);
  });

  it("comes back to rest when the voice goes quiet", () => {
    const motion = new SpeechMotion(2);
    talk(motion, 300);
    for (let frame = 0; frame < 120; frame += 1) motion.step(FRAME, 0, "", true, 1);
    expect(largest(motion)).toBe(0);
  });

  it("keeps every joint inside its limits over a long run with odd frame gaps", () => {
    const motion = new SpeechMotion(9);
    const random = seededRandom(4);
    const gaps = [FRAME, 0, -1, Number.NaN, Infinity, 5, 0.001, 0.09];
    let text = "";
    let peak = 0;
    let outside = 0;
    for (let frame = 0; frame < 60000; frame += 1) {
      if (frame % 40 === 0) text += ["No! ", "Yes, really? ", "Sure. ", "and then "][Math.floor(random() * 4)];
      if (text.length > 600) text = "";
      const level = random() < 0.02 ? Number.NaN : random() < 0.5 ? random() : 0;
      motion.step(gaps[Math.floor(random() * gaps.length)], level, text, true, 1.5);
      for (let slot = 0; slot < MOTION_SLOTS; slot += 1) {
        const value = motion.offsets[slot];
        if (!(value >= MOTION_LIMITS[slot][0] - 1e-6 && value <= MOTION_LIMITS[slot][1] + 1e-6)) outside += 1;
      }
      peak = Math.max(peak, largest(motion));
    }
    expect(outside).toBe(0);
    expect(peak).toBeGreaterThan(0.1);
  });

  it("moves less when gentle, more when lively and not at all when off", () => {
    const travel = (strength: number): number => {
      const motion = new SpeechMotion(5);
      let total = 0;
      talk(motion, 900, strength, () => {
        for (const value of motion.offsets) total += Math.abs(value);
      });
      return total;
    };
    expect(travel(0)).toBe(0);
    expect(travel(0.5)).toBeGreaterThan(0);
    expect(travel(1)).toBeGreaterThan(travel(0.5));
    expect(travel(1.5)).toBeGreaterThan(travel(1));
  });

  it("drops everything on an interruption and starts nothing new", () => {
    const motion = new SpeechMotion(6);
    for (let frame = 0; frame < 300 && largest(motion) < 0.08; frame += 1) motion.step(FRAME, syllables(frame), "", true, 1);
    expect(largest(motion)).toBeGreaterThan(0.08);
    motion.interrupt();
    let previous = largest(motion);
    for (let frame = 0; frame < 45; frame += 1) {
      motion.step(FRAME, 0.8, "Stopped here. ", false, 1);
      expect(largest(motion)).toBeLessThanOrEqual(previous);
      previous = largest(motion);
    }
    expect(motion.beatName).toBeNull();
    expect(motion.cueName).toBeNull();
    expect(largest(motion)).toBe(0);
    expect(motion.moving).toBe(false);
  });

  it("starts the next reply's first beat without waiting after an interruption", () => {
    const motion = new SpeechMotion(6);
    for (let frame = 0; frame < 300 && !motion.beatName; frame += 1) motion.step(FRAME, syllables(frame), "", true, 1);
    expect(motion.beatName).not.toBeNull();
    motion.interrupt();
    for (let frame = 0; frame < 600; frame += 1) motion.step(FRAME, 0, "", false, 1);
    for (let frame = 0; frame < 9; frame += 1) motion.step(FRAME, 0.7, "", true, 1);
    expect(motion.beatName).not.toBeNull();
  });

  it("treats a very long frame as a short one", () => {
    const after = (gap: number): number[] => {
      const motion = new SpeechMotion(6);
      for (let frame = 0; frame < 300 && !motion.beatName; frame += 1) motion.step(FRAME, syllables(frame), "", true, 1);
      motion.step(gap, 0.7, "", true, 1);
      return [...motion.offsets];
    };
    expect(after(5)).toEqual(after(0.1));
  });

  it("does not take an inherited object name for a cue word", () => {
    expect(cueFor("constructor ")).toBeNull();
  });

  it("nods at a full stop, tilts at a question and shakes at a no", () => {
    expect(peakAfter("I did. ", motionSlot("head", "x"))).toBeGreaterThan(0.04);
    expect(Math.abs(peakAfter("Did you? ", motionSlot("head", "z")))).toBeGreaterThan(0.04);
    expect(Math.abs(peakAfter("no ", motionSlot("head", "y")))).toBeGreaterThan(0.04);
    expect(cueFor("Wow! ")).toBe("exclaim");
    expect(cueFor("Well, ")).toBe("clause");
    expect(cueFor("yes ")).toBe("yes");
    expect(cueFor("No.")).toBe("no");
  });

  it("does not take a decimal point or a thousands comma for a pause", () => {
    expect(cueFor("It is 3.5 ")).toBeNull();
    expect(cueFor("It is 3.")).toBeNull();
    expect(cueFor("About 1,000 ")).toBeNull();
  });

  it("finishes the closing nod when the reply ends by itself", () => {
    const motion = new SpeechMotion(3);
    motion.step(FRAME, 0.5, "All done", true, 1);
    motion.step(FRAME, 0, "All done.", false, 1);
    expect(motion.cueName).toMatch(/^nod/);
    let peak = 0;
    for (let frame = 0; frame < 120; frame += 1) {
      motion.step(FRAME, 0, "All done.", false, 1);
      peak = Math.max(peak, motion.offsets[motionSlot("head", "x")]);
    }
    expect(peak).toBeGreaterThan(0.04);
    expect(largest(motion)).toBe(0);
  });

  it("reads a stored setting and falls back to normal", () => {
    expect(parseBodyMotion("off")).toBe("off");
    expect(parseBodyMotion("lively")).toBe("lively");
    expect(parseBodyMotion(null)).toBe("normal");
    expect(parseBodyMotion("toString")).toBe("normal");
  });
});
