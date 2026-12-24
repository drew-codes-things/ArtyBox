import {
  ADDON_FORMAT,
  ADDON_FORMAT_VERSION,
  ADDON_LIMITS,
  BONE_NAME_PATTERN,
  CHANGE_VERSION,
  DEFAULT_OUTFIT_VERSION,
  ID_PATTERN,
  codePointLength,
  fileKindProblem,
  hasHiddenFormatting,
  pathKey,
  unsafePathReason,
  type EntryKind,
  type FileKind,
} from "./format";
import { readChange, type OutfitChange } from "./change";

export class AddonFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AddonFormatError";
  }
}

export interface SkippedEntry {
  kind: EntryKind;
  label: string;
  reason: string;
  omitted?: number;
}

export function noteSkipped(skipped: SkippedEntry[], entry: SkippedEntry): void {
  if (skipped.length < ADDON_LIMITS.maxSkippedNotes) {
    skipped.push(entry);
    return;
  }
  const more = skipped[ADDON_LIMITS.maxSkippedNotes] ?? { kind: "more" as const, label: "more", reason: "", omitted: 0 };
  more.omitted = (more.omitted ?? 0) + 1;
  more.reason = `and ${more.omitted} more were skipped.`;
  skipped[ADDON_LIMITS.maxSkippedNotes] = more;
}

export type Vector3Tuple = [number, number, number];

export interface ItemAttach {
  bone: string;
  position: Vector3Tuple;
  rotation: Vector3Tuple;
  scale: number;
}

export interface ManifestAvatar {
  id: string;
  name: string;
  file: string;
  thumbnail: string | null;
  defaultOutfitId: string | null;
}

export interface ManifestAnimation {
  id: string;
  name: string;
  file: string;
}

export interface ManifestItem {
  id: string;
  name: string;
  file: string;
  thumbnail: string | null;
  attach: ItemAttach;
  change: OutfitChange | null;
}

export interface ManifestOutfit {
  id: string;
  name: string;
  avatarId: string;
  showMeshes: string[];
  hideMeshes: string[];
  showMaterials: string[];
  hideMaterials: string[];
  itemIds: string[];
  change: OutfitChange | null;
}

export interface ParsedManifest {
  version: number;
  avatars: ManifestAvatar[];
  animations: ManifestAnimation[];
  items: ManifestItem[];
  outfits: ManifestOutfit[];
  skipped: SkippedEntry[];
  referencedPaths: Set<string>;
}

type Raw = Record<string, unknown>;

export const DEFAULT_ATTACH: ItemAttach = { bone: "head", position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 };
const MAX_OFFSET = 5;
const MAX_ROTATION = 2 * Math.PI;
const MIN_SCALE = 0.01;
const MAX_SCALE = 10;
const MAX_REFERENCED_NAME_LENGTH = 128;

function isRecord(value: unknown): value is Raw {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

class EntryProblem extends Error {}

function reject(reason: string): never {
  throw new EntryProblem(reason);
}

function readId(raw: Raw): string {
  const id = raw.id;
  if (typeof id !== "string" || !ID_PATTERN.test(id)) reject("The id must be 1 to 64 characters: lower case letters, digits, dot, dash or underscore, starting with a letter or digit.");
  return id;
}

function readName(raw: Raw): string {
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (name === "") reject("The display name is missing.");
  if (codePointLength(name) > ADDON_LIMITS.maxNameLength) reject(`The display name is longer than ${ADDON_LIMITS.maxNameLength} characters.`);
  if (hasHiddenFormatting(name)) reject("The display name holds a hidden direction or zero width character.");
  return name;
}

function readFile(raw: Raw, key: string, kind: FileKind): string {
  const path = raw[key];
  const unsafe = unsafePathReason(path);
  if (unsafe) reject(unsafe);
  const wrongType = fileKindProblem(kind, path as string);
  if (wrongType) reject(wrongType);
  return path as string;
}

function readOptionalThumbnail(raw: Raw): string | null {
  if (raw.thumbnail === undefined) return null;
  return readFile(raw, "thumbnail", "thumbnail");
}

function readNumberTriple(value: unknown, label: string, limit: number, fallback: Vector3Tuple): Vector3Tuple {
  if (value === undefined) return fallback;
  const valid = Array.isArray(value) && value.length === 3 && value.every((part) => typeof part === "number" && Number.isFinite(part) && Math.abs(part) <= limit);
  if (!valid) reject(`attach.${label} must be three numbers between -${limit} and ${limit}.`);
  return [...(value as number[])] as Vector3Tuple;
}

function readAttach(raw: Raw): ItemAttach {
  if (raw.attach === undefined) return { ...DEFAULT_ATTACH, position: [0, 0, 0], rotation: [0, 0, 0] };
  if (!isRecord(raw.attach)) return reject("attach must be an object.");
  const attach = raw.attach;
  const bone = attach.bone === undefined ? DEFAULT_ATTACH.bone : attach.bone;
  if (typeof bone !== "string" || !BONE_NAME_PATTERN.test(bone)) reject("attach.bone must be a humanoid bone name such as head.");
  const scale = attach.scale === undefined ? DEFAULT_ATTACH.scale : attach.scale;
  if (typeof scale !== "number" || !Number.isFinite(scale) || scale < MIN_SCALE || scale > MAX_SCALE) reject(`attach.scale must be a number from ${MIN_SCALE} to ${MAX_SCALE}.`);
  return {
    bone,
    position: readNumberTriple(attach.position, "position", MAX_OFFSET, [0, 0, 0]),
    rotation: readNumberTriple(attach.rotation, "rotation", MAX_ROTATION, [0, 0, 0]),
    scale,
  };
}

function readNameList(raw: Raw, key: string): string[] {
  const value = raw[key];
  if (value === undefined) return [];
  const valid =
    Array.isArray(value) &&
    value.length <= ADDON_LIMITS.maxMeshNames &&
    value.every((entry) => typeof entry === "string" && entry !== "" && codePointLength(entry) <= MAX_REFERENCED_NAME_LENGTH);
  if (!valid) reject(`${key} must be a list of at most ${ADDON_LIMITS.maxMeshNames} names.`);
  return [...(value as string[])];
}

function readIdList(raw: Raw, key: string): string[] {
  const value = raw[key];
  if (value === undefined) return [];
  const valid = Array.isArray(value) && value.length <= ADDON_LIMITS.maxEntriesPerKind && value.every((entry) => typeof entry === "string" && ID_PATTERN.test(entry));
  if (!valid) reject(`${key} must be a list of ids.`);
  return [...(value as string[])];
}

function readDefaultOutfit(raw: Raw, version: number): string | null {
  if (version < DEFAULT_OUTFIT_VERSION || raw.defaultOutfit === undefined) return null;
  const outfit = raw.defaultOutfit;
  if (typeof outfit !== "string" || !ID_PATTERN.test(outfit)) reject("defaultOutfit must be the id of an outfit.");
  return outfit;
}

function readOptionalChange(raw: Raw, version: number): OutfitChange | null {
  if (version < CHANGE_VERSION || raw.change === undefined) return null;
  const reading = readChange(raw.change);
  return "problem" in reading ? reject(reading.problem) : reading.change;
}

function readAvatar(raw: Raw, version: number): ManifestAvatar {
  return {
    id: readId(raw),
    name: readName(raw),
    file: readFile(raw, "file", "avatar"),
    thumbnail: readOptionalThumbnail(raw),
    defaultOutfitId: readDefaultOutfit(raw, version),
  };
}

function readAnimation(raw: Raw): ManifestAnimation {
  return { id: readId(raw), name: readName(raw), file: readFile(raw, "file", "animation") };
}

function readItem(raw: Raw, version: number): ManifestItem {
  return {
    id: readId(raw),
    name: readName(raw),
    file: readFile(raw, "file", "item"),
    thumbnail: readOptionalThumbnail(raw),
    attach: readAttach(raw),
    change: readOptionalChange(raw, version),
  };
}

function readOutfit(raw: Raw, version: number): ManifestOutfit {
  const avatarId = raw.avatar;
  if (typeof avatarId !== "string" || !ID_PATTERN.test(avatarId)) reject("avatar must be the id of an avatar.");
  return {
    id: readId(raw),
    name: readName(raw),
    avatarId,
    showMeshes: readNameList(raw, "showMeshes"),
    hideMeshes: readNameList(raw, "hideMeshes"),
    showMaterials: readNameList(raw, "showMaterials"),
    hideMaterials: readNameList(raw, "hideMaterials"),
    itemIds: readIdList(raw, "items"),
    change: readOptionalChange(raw, version),
  };
}

function describeEntry(raw: unknown, index: number): string {
  if (isRecord(raw) && typeof raw.id === "string" && raw.id !== "") return raw.id.slice(0, 64);
  return `entry ${index + 1}`;
}

function readList<T extends { id: string }>(
  raw: Raw,
  key: string,
  kind: EntryKind,
  read: (entry: Raw) => T,
  skipped: SkippedEntry[],
  referenced: Set<string>,
): T[] {
  const list = raw[key];
  if (list === undefined) return [];
  if (!Array.isArray(list)) {
    noteSkipped(skipped, { kind, label: key, reason: `${key} must be a list.` });
    return [];
  }
  const accepted: T[] = [];
  const seen = new Set<string>();
  let overflowReported = false;
  const reportOverflow = (): void => {
    if (!overflowReported) noteSkipped(skipped, { kind, label: key, reason: `More than ${ADDON_LIMITS.maxEntriesPerKind} ${key}, the rest were ignored.` });
    overflowReported = true;
  };
  if (list.length > ADDON_LIMITS.maxEntriesRead) noteSkipped(skipped, { kind, label: key, reason: `Only the first ${ADDON_LIMITS.maxEntriesRead} ${key} were read, the rest were ignored.` });
  list.slice(0, ADDON_LIMITS.maxEntriesRead).forEach((entry, index) => {
    const label = describeEntry(entry, index);
    if (accepted.length >= ADDON_LIMITS.maxEntriesPerKind) {
      reportOverflow();
      return;
    }
    if (isRecord(entry) && typeof entry.file === "string") referenced.add(pathKey(entry.file));
    try {
      if (!isRecord(entry)) reject("The entry must be an object.");
      const parsed = read(entry);
      if (seen.has(parsed.id)) reject(`Duplicate id ${parsed.id}.`);
      seen.add(parsed.id);
      accepted.push(parsed);
    } catch (error) {
      if (!(error instanceof EntryProblem)) throw error;
      noteSkipped(skipped, { kind, label, reason: error.message });
    }
  });
  return accepted;
}

function readVersion(raw: Raw): number {
  if (raw.format !== ADDON_FORMAT) throw new AddonFormatError(`This is not an ${ADDON_FORMAT} manifest.`);
  const version = raw.version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) throw new AddonFormatError("The manifest version must be a whole number, 1 or more.");
  if (version > ADDON_FORMAT_VERSION) {
    throw new AddonFormatError(`This add-on folder uses format version ${version}, which is newer than this ArtyBox understands (version ${ADDON_FORMAT_VERSION}). Update ArtyBox to use it.`);
  }
  return version;
}

export interface OutfitWithoutItems {
  outfit: ManifestOutfit;
  note: SkippedEntry;
}

export function keepOutfitsWithKnownTargets(
  outfits: ManifestOutfit[],
  avatars: { id: string }[],
  items: { id: string }[],
  skipped: SkippedEntry[],
  withoutItems: OutfitWithoutItems[] = [],
): ManifestOutfit[] {
  const avatarIds = new Set(avatars.map((entry) => entry.id));
  const itemIds = new Set(items.map((entry) => entry.id));
  return outfits.filter((outfit) => {
    const unknownItem = outfit.itemIds.find((id) => !itemIds.has(id));
    const reason = !avatarIds.has(outfit.avatarId) ? `No avatar with id ${outfit.avatarId} is available.` : unknownItem ? `No item with id ${unknownItem} is available.` : null;
    if (reason === null) return true;
    const note: SkippedEntry = { kind: "outfit", label: outfit.id, reason };
    noteSkipped(skipped, note);
    if (avatarIds.has(outfit.avatarId)) withoutItems.push({ outfit, note });
    return false;
  });
}

export function parseManifest(raw: unknown): ParsedManifest {
  if (!isRecord(raw)) throw new AddonFormatError("The manifest must hold a JSON object.");
  const version = readVersion(raw);
  const skipped: SkippedEntry[] = [];
  const referencedPaths = new Set<string>();
  const avatars = readList(raw, "avatars", "avatar", (entry) => readAvatar(entry, version), skipped, referencedPaths);
  const animations = readList(raw, "animations", "animation", readAnimation, skipped, referencedPaths);
  const items = readList(raw, "items", "item", (entry) => readItem(entry, version), skipped, referencedPaths);
  const outfits = readList(raw, "outfits", "outfit", (entry) => readOutfit(entry, version), skipped, referencedPaths);
  return { version, avatars, animations, items, outfits, skipped, referencedPaths };
}
