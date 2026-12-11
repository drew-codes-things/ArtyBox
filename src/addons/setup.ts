import { isBackgroundId, type BackgroundId } from "../backgrounds";
import { ID_PATTERN } from "./format";
import { CLOSE_ZOOM, FULL_ZOOM, PITCH_LIMIT, clamp, type OrbitState } from "../orbit";

export const SETUP_FORMAT = "artybox-setup";
export const SETUP_VERSION = 1;
export const MAX_SETUP_BYTES = 16 * 1024;
export const MAX_SETUP_ITEMS = 50;

export class SetupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SetupError";
  }
}

export interface SavedSetup {
  avatar: string | null;
  outfit: string | null;
  items: string[];
  background: BackgroundId | null;
  camera: OrbitState | null;
}

export interface ParsedSetup {
  setup: SavedSetup;
  ignored: string[];
}

type Raw = Record<string, unknown>;

function isRecord(value: unknown): value is Raw {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function serializeSetup(setup: SavedSetup): string {
  const document = {
    format: SETUP_FORMAT,
    version: SETUP_VERSION,
    character: { avatar: setup.avatar, outfit: setup.outfit, items: setup.items },
    background: setup.background,
    camera: setup.camera,
  };
  return `${JSON.stringify(document, null, 2)}\n`;
}

function readId(value: unknown, label: string, ignored: string[]): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && ID_PATTERN.test(value)) return value;
  ignored.push(`${label} is not a valid id and was ignored.`);
  return null;
}

function readItems(value: unknown, ignored: string[]): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    ignored.push("character.items must be a list and was ignored.");
    return [];
  }
  const ids: string[] = [];
  for (const entry of value.slice(0, MAX_SETUP_ITEMS)) {
    const id = readId(entry, "An item id", ignored);
    if (id !== null && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

function readCamera(value: unknown, ignored: string[]): OrbitState | null {
  if (value === null || value === undefined) return null;
  const numbers = isRecord(value) && ["zoom", "yaw", "pitch"].every((key) => typeof value[key] === "number" && Number.isFinite(value[key]));
  if (!numbers) {
    ignored.push("camera must hold the numbers zoom, yaw and pitch and was ignored.");
    return null;
  }
  const camera = value as Raw;
  return {
    zoom: clamp(camera.zoom as number, CLOSE_ZOOM, FULL_ZOOM),
    yaw: camera.yaw as number,
    pitch: clamp(camera.pitch as number, -PITCH_LIMIT, PITCH_LIMIT),
  };
}

function readBackground(value: unknown, ignored: string[]): BackgroundId | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && isBackgroundId(value)) return value;
  ignored.push("The background is not one this ArtyBox has and was ignored.");
  return null;
}

export function parseSetup(text: string): ParsedSetup {
  if (text.length > MAX_SETUP_BYTES) throw new SetupError(`The setup file is larger than ${MAX_SETUP_BYTES / 1024} KB, so it was not read.`);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SetupError("The setup file is not valid JSON.");
  }
  if (!isRecord(raw) || raw.format !== SETUP_FORMAT) throw new SetupError("This is not an ArtyBox setup file.");
  const version = raw.version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) throw new SetupError("The setup version must be a whole number, 1 or more.");
  if (version > SETUP_VERSION) {
    throw new SetupError(`This setup uses format version ${version}, which is newer than this ArtyBox understands (version ${SETUP_VERSION}). Update ArtyBox to use it.`);
  }
  const ignored: string[] = [];
  const character = isRecord(raw.character) ? raw.character : {};
  return {
    setup: {
      avatar: readId(character.avatar, "The character id", ignored),
      outfit: readId(character.outfit, "The outfit id", ignored),
      items: readItems(character.items, ignored),
      background: readBackground(raw.background, ignored),
      camera: readCamera(raw.camera, ignored),
    },
    ignored,
  };
}
