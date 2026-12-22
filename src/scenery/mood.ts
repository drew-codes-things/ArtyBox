import type { Emotion } from "../speech";

export type Weather = "petals" | "rain" | "snow" | "fireflies";
export type SceneryChoice = "off" | "auto" | Weather;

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

const MOOD_WEATHER: Record<Emotion, Weather | null> = { neutral: null, happy: "petals", sad: "rain", surprised: "fireflies" };

export function parseScenery(stored: string | null): SceneryChoice {
  return SCENERY_CHOICES.find((choice) => choice.id === stored)?.id ?? "off";
}

export function weatherForMood(mood: Emotion): Weather | null {
  return MOOD_WEATHER[mood];
}

export class MoodDirector {
  private mood: Emotion = "neutral";
  private held = Infinity;
  private quiet = 0;

  step(heard: Emotion, deltaSeconds: number): Emotion {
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
