import type { KeyValueStore } from "../config";

export const STREAM_SETTINGS_KEY = "artybox.stream";

export const VIEWS = ["close", "full"] as const;
export const CAPTION_PLACES = ["bottom", "top"] as const;

export interface Range {
  min: number;
  max: number;
}

export const RANGES = {
  size: { min: 25, max: 150 },
  x: { min: -50, max: 50 },
  y: { min: -50, max: 50 },
  captionSize: { min: 50, max: 200 },
} as const satisfies Record<string, Range>;

export interface OutputSettings {
  view: (typeof VIEWS)[number];
  size: number;
  x: number;
  y: number;
  captions: boolean;
  captionPlace: (typeof CAPTION_PLACES)[number];
  captionSize: number;
}

export const DEFAULT_SETTINGS: Readonly<OutputSettings> = Object.freeze({
  view: "close",
  size: 100,
  x: 0,
  y: 0,
  captions: true,
  captionPlace: "bottom",
  captionSize: 100,
});

function within(value: unknown, range: Range, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(range.max, Math.max(range.min, value)) : fallback;
}

function oneOf<Choice extends string>(value: unknown, choices: readonly Choice[], fallback: Choice): Choice {
  return choices.find((choice) => choice === value) ?? fallback;
}

export function cleanSettings(raw: unknown): OutputSettings {
  const fields = (raw !== null && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    view: oneOf(fields.view, VIEWS, DEFAULT_SETTINGS.view),
    size: within(fields.size, RANGES.size, DEFAULT_SETTINGS.size),
    x: within(fields.x, RANGES.x, DEFAULT_SETTINGS.x),
    y: within(fields.y, RANGES.y, DEFAULT_SETTINGS.y),
    captions: typeof fields.captions === "boolean" ? fields.captions : DEFAULT_SETTINGS.captions,
    captionPlace: oneOf(fields.captionPlace, CAPTION_PLACES, DEFAULT_SETTINGS.captionPlace),
    captionSize: within(fields.captionSize, RANGES.captionSize, DEFAULT_SETTINGS.captionSize),
  };
}

export function readSettings(store: KeyValueStore): OutputSettings {
  try {
    return cleanSettings(JSON.parse(store.getItem(STREAM_SETTINGS_KEY) ?? "null"));
  } catch {
    return cleanSettings(null);
  }
}

export function saveSettings(store: KeyValueStore, settings: OutputSettings): void {
  store.setItem(STREAM_SETTINGS_KEY, JSON.stringify(settings));
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function characterBox(settings: OutputSettings, screenWidth: number, screenHeight: number): Box {
  const scale = settings.size / 100;
  const width = Math.round(screenWidth * scale);
  const height = Math.round(screenHeight * scale);
  return {
    left: Math.round((screenWidth - width) / 2 + (screenWidth * settings.x) / 100),
    top: Math.round(screenHeight - height - (screenHeight * settings.y) / 100),
    width,
    height,
  };
}
