import type { Emotion } from "../cues/protocol";

export type Weather = "petals" | "rain" | "snow" | "fireflies";
export type SceneryChoice = "off" | "auto" | Weather;
export type SceneryMood = "neutral" | "happy" | "sad" | "surprised";

export const SCENERY_CHOICES: readonly { id: SceneryChoice; label: string }[] = [
  { id: "off", label: "Off" },
  { id: "auto", label: "Automatic" },
  { id: "petals", label: "Petals" },
  { id: "rain", label: "Rain" },
  { id: "snow", label: "Snow" },
  { id: "fireflies", label: "Fireflies" },
];

export const MIN_HOLD_SECONDS = 5;
export const CALM_AFTER_SECONDS = 4;
export const FADE_SECONDS = 1.2;

const MOOD_WEATHER: Record<SceneryMood, Weather | null> = { neutral: null, happy: "petals", sad: "rain", surprised: "fireflies" };

const SCENERY_MOODS: ReadonlyMap<string, SceneryMood> = new Map(Object.entries({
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
} satisfies Record<Emotion, SceneryMood>));

export function sceneryMoodFor(emotion: string): SceneryMood {
  return SCENERY_MOODS.get(emotion) ?? "neutral";
}

export function parseScenery(stored: string | null): SceneryChoice {
  return SCENERY_CHOICES.find((choice) => choice.id === stored)?.id ?? "off";
}

export function weatherForMood(mood: SceneryMood): Weather | null {
  return MOOD_WEATHER[mood];
}

export class MoodDirector {
  private mood: SceneryMood = "neutral";
  private held = Infinity;
  private quiet = 0;

  step(heard: SceneryMood, deltaSeconds: number): SceneryMood {
    this.held += deltaSeconds;
    this.quiet = heard === "neutral" && this.mood !== "neutral" ? this.quiet + deltaSeconds : 0;
    const settled = heard !== "neutral" || this.quiet >= CALM_AFTER_SECONDS;
    if (heard !== this.mood && settled && this.held >= MIN_HOLD_SECONDS) {
      this.mood = heard;
      this.held = 0;
      this.quiet = 0;
    }
    return this.mood;
  }

  reset(): void {
    this.mood = "neutral";
    this.held = Infinity;
    this.quiet = 0;
  }
}

export class WeatherFader {
  shown: Weather | null = null;
  amount = 0;

  step(wanted: Weather | null, deltaSeconds: number): void {
    const change = deltaSeconds / FADE_SECONDS;
    if (this.shown === wanted) {
      if (wanted !== null) this.amount = Math.min(1, this.amount + change);
      return;
    }
    this.amount = Math.max(0, this.amount - change);
    if (this.amount === 0) this.shown = wanted;
  }
}
