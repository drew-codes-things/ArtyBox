import { describe, expect, it } from "vitest";
import { EMOTIONS } from "../src/cues/protocol";
import {
  CALM_AFTER_SECONDS,
  FADE_SECONDS,
  MIN_HOLD_SECONDS,
  MoodDirector,
  SCENERY_CHOICES,
  WeatherFader,
  parseScenery,
  sceneryMoodFor,
  weatherForMood,
  type Weather,
} from "../src/scenery/mood";

const STEP = 0.05;

function run<T>(seconds: number, step: () => T): T {
  let last = step();
  for (let elapsed = STEP; elapsed < seconds - 1e-9; elapsed += STEP) last = step();
  return last;
}

describe("scenery choices", () => {
  it("offers off, automatic and each weather, and starts off", () => {
    expect(SCENERY_CHOICES.map((choice) => choice.id)).toEqual(["off", "auto", "petals", "rain", "snow", "fireflies"]);
    expect(parseScenery(null)).toBe("off");
    expect(parseScenery("hail")).toBe("off");
    for (const choice of SCENERY_CHOICES) expect(parseScenery(choice.id)).toBe(choice.id);
  });

  it("maps each mood to its scenery and leaves neutral clear", () => {
    expect(weatherForMood("neutral")).toBeNull();
    expect(weatherForMood("happy")).toBe("petals");
    expect(weatherForMood("sad")).toBe("rain");
    expect(weatherForMood("surprised")).toBe("fireflies");
  });
});

describe("feelings as scenery moods", () => {
  const expected = {
    neutral: "neutral",
    happy: "happy",
    laughing: "happy",
    sad: "sad",
    worried: "sad",
    surprised: "surprised",
    curious: "surprised",
    thinking: "neutral",
    proud: "happy",
    shy: "neutral",
    annoyed: "neutral",
    calm: "neutral",
  };

  it("names every feeling a reply can have", () => {
    expect(Object.keys(expected)).toEqual([...EMOTIONS]);
  });

  it.each(Object.entries(expected))("shows %s as %s", (emotion, mood) => {
    expect(sceneryMoodFor(emotion)).toBe(mood);
  });

  it.each(["sleepy", "", "toString", "__proto__"])("takes the unknown %j as neutral", (emotion) => {
    expect(sceneryMoodFor(emotion)).toBe("neutral");
  });
});

describe("mood timing", () => {
  it("shows the first mood at once", () => {
    expect(new MoodDirector().step("happy", STEP)).toBe("happy");
  });

  it("holds a mood for the minimum time before another takes over", () => {
    const director = new MoodDirector();
    director.step("happy", STEP);
    expect(run(MIN_HOLD_SECONDS - 0.2, () => director.step("sad", STEP))).toBe("happy");
    expect(run(0.4, () => director.step("sad", STEP))).toBe("sad");
  });

  it("never changes more than once per minimum time when the mood flips every frame", () => {
    const director = new MoodDirector();
    let previous = director.step("happy", STEP);
    let changes = 0;
    for (let frame = 0; frame < 1200; frame += 1) {
      const next = director.step(frame % 2 === 0 ? "sad" : "surprised", STEP);
      if (next !== previous) changes += 1;
      previous = next;
    }
    expect(changes).toBeLessThanOrEqual(Math.floor((1200 * STEP) / MIN_HOLD_SECONDS) + 1);
  });

  it("rides out the pauses between sentences and only calms after a quiet spell", () => {
    const director = new MoodDirector();
    run(MIN_HOLD_SECONDS * 2, () => director.step("sad", STEP));
    expect(run(CALM_AFTER_SECONDS - 0.2, () => director.step("neutral", STEP))).toBe("sad");
    director.step("sad", STEP);
    expect(run(CALM_AFTER_SECONDS - 0.2, () => director.step("neutral", STEP))).toBe("sad");
    expect(run(0.4, () => director.step("neutral", STEP))).toBe("neutral");
  });

  it("forgets the old mood on reset", () => {
    const director = new MoodDirector();
    director.step("sad", STEP);
    director.reset();
    expect(director.step("happy", STEP)).toBe("happy");
  });
});

describe("weather fading", () => {
  it("ramps in without jumping", () => {
    const fader = new WeatherFader();
    let previous = 0;
    for (let frame = 0; frame < 60; frame += 1) {
      fader.step("rain", STEP);
      expect(fader.amount - previous).toBeGreaterThanOrEqual(0);
      expect(fader.amount - previous).toBeLessThanOrEqual(STEP / FADE_SECONDS + 1e-9);
      previous = fader.amount;
    }
    expect(fader.shown).toBe("rain");
    expect(fader.amount).toBe(1);
  });

  it("fades the old weather right out before the next one appears", () => {
    const fader = new WeatherFader();
    run(FADE_SECONDS * 2, () => fader.step("rain", STEP));
    const seen: (Weather | null)[] = [];
    let previous = fader.amount;
    for (let frame = 0; frame < 80; frame += 1) {
      const before = fader.shown;
      fader.step("snow", STEP);
      if (fader.shown !== before) expect(previous).toBeLessThanOrEqual(STEP / FADE_SECONDS + 1e-9);
      expect(Math.abs(fader.amount - previous)).toBeLessThanOrEqual(STEP / FADE_SECONDS + 1e-9);
      previous = fader.amount;
      seen.push(fader.shown);
    }
    expect(seen[0]).toBe("rain");
    expect(fader.shown).toBe("snow");
    expect(fader.amount).toBe(1);
  });

  it("ends with nothing shown after fading to clear", () => {
    const fader = new WeatherFader();
    run(FADE_SECONDS * 2, () => fader.step("petals", STEP));
    run(FADE_SECONDS * 2, () => fader.step(null, STEP));
    expect(fader.shown).toBeNull();
    expect(fader.amount).toBe(0);
  });
});
