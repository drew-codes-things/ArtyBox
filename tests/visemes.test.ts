import { describe, expect, it } from "vitest";
import { TextTimedSpeech, buildTimeline, timelineDurationMs, visemeFor, weightsAt, SHAPE_STRENGTH } from "../src/visemes";
import { opennessToMouth, rootMeanSquare, smoothOpenness, volumeToOpenness } from "../src/volume";
import { MouthDriver } from "../src/mouth";

describe("visemeFor", () => {
  it("maps vowels to the five VRM mouth shapes", () => {
    expect(["a", "i", "u", "e", "o"].map(visemeFor)).toEqual(["aa", "ih", "ou", "ee", "oh"]);
  });

  it("closes the mouth for consonants, spaces and punctuation", () => {
    expect(["b", "m", " ", ".", "7"].map(visemeFor)).toEqual(["closed", "closed", "closed", "closed", "closed"]);
  });

  it("ignores case", () => {
    expect(visemeFor("A")).toBe("aa");
  });
});

describe("buildTimeline", () => {
  it("gives each character msPerChar", () => {
    const timeline = buildTimeline("ab", 50);
    expect(timeline.map((entry) => [entry.startMs, entry.endMs])).toEqual([[0, 50], [50, 100]]);
  });

  it("adds a pause after a full stop", () => {
    const timeline = buildTimeline("a.b", 50);
    expect(timeline[2].startMs).toBeGreaterThan(timeline[1].endMs);
  });

  it("is empty for empty text", () => {
    expect(buildTimeline("")).toEqual([]);
    expect(timelineDurationMs([])).toBe(0);
  });
});

describe("weightsAt", () => {
  it("opens the shape of the active character", () => {
    expect(weightsAt(buildTimeline("a", 50), 10)).toEqual({ aa: SHAPE_STRENGTH.aa, ih: 0, ou: 0, ee: 0, oh: 0 });
  });

  it("is closed after the end of the speech", () => {
    expect(weightsAt(buildTimeline("a", 50), 500)).toEqual({ aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 });
  });
});

describe("TextTimedSpeech", () => {
  it("reveals characters as time advances", () => {
    const speech = new TextTimedSpeech(10);
    speech.append("Hello");
    speech.advance(25);
    expect(speech.spokenText()).toBe("He");
    expect(speech.isFinished()).toBe(false);
    speech.advance(100);
    expect(speech.spokenText()).toBe("Hello");
    expect(speech.isFinished()).toBe(true);
  });

  it("keeps speaking when text arrives late", () => {
    const speech = new TextTimedSpeech(10);
    speech.append("ab");
    speech.advance(100);
    expect(speech.isFinished()).toBe(true);
    speech.append("cd");
    expect(speech.isFinished()).toBe(false);
    speech.advance(100);
    expect(speech.spokenText()).toBe("abcd");
  });

  it("moves the mouth while speaking and closes it when done", () => {
    const speech = new TextTimedSpeech(10);
    speech.append("a");
    speech.advance(1);
    expect(speech.mouth().aa).toBeGreaterThan(0);
    speech.advance(100);
    expect(speech.mouth().aa).toBe(0);
  });

  it("truncates to the spoken part on stop", () => {
    const speech = new TextTimedSpeech(10);
    speech.append("Hello");
    speech.advance(25);
    speech.stop();
    expect(speech.fullText()).toBe("He");
    expect(speech.isFinished()).toBe(true);
    speech.append("ignored");
    expect(speech.fullText()).toBe("He");
  });

  it("handles empty text", () => {
    const speech = new TextTimedSpeech(10);
    speech.advance(50);
    expect(speech.isFinished()).toBe(true);
    expect(speech.spokenText()).toBe("");
  });
});

describe("volume mapping", () => {
  it("computes root mean square", () => {
    expect(rootMeanSquare([0.5, -0.5, 0.5, -0.5])).toBeCloseTo(0.5);
    expect(rootMeanSquare([])).toBe(0);
  });

  it("treats quiet noise as closed and loud sound as clamped open", () => {
    expect(volumeToOpenness(0.01)).toBe(0);
    expect(volumeToOpenness(0.5)).toBe(1);
  });

  it("opens fast and closes slower", () => {
    expect(smoothOpenness(0, 1)).toBeGreaterThan(1 - smoothOpenness(1, 0));
  });

  it("drives only the aa expression", () => {
    expect(opennessToMouth(1)).toEqual({ aa: SHAPE_STRENGTH.aa, ih: 0, ou: 0, ee: 0, oh: 0 });
  });
});

describe("MouthDriver", () => {
  it("uses the audio volume when audio is playing", () => {
    const speech = new TextTimedSpeech(10);
    speech.append("o");
    speech.advance(1);
    const driver = new MouthDriver({ isPlaying: () => true, volume: () => 0.5 }, speech);
    expect(driver.source()).toBe("audio");
    const weights = driver.frame();
    expect(weights.aa).toBeGreaterThan(0);
    expect(weights.oh).toBe(0);
  });

  it("falls back to text-timed visemes without audio", () => {
    const speech = new TextTimedSpeech(10);
    speech.append("o");
    speech.advance(1);
    const driver = new MouthDriver({ isPlaying: () => false, volume: () => 0 }, speech);
    expect(driver.source()).toBe("text");
    expect(driver.frame().oh).toBeGreaterThan(0);
  });

  it("stays closed once stopped", () => {
    const speech = new TextTimedSpeech(10);
    speech.append("a");
    speech.advance(1);
    const driver = new MouthDriver({ isPlaying: () => true, volume: () => 0.5 }, speech);
    driver.stop();
    expect(driver.frame().aa).toBe(0);
  });
});
