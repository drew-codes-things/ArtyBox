import {
  ADDON_LIMITS,
  FILE_TYPES,
  MANIFEST_FILE,
  extensionOf,
  fileKindProblem,
  fileSizeProblem,
  pathKey,
  unsafePathReason,
  type EntryKind,
  type FileKind,
} from "./format";
import type { AddonFile } from "./files";
import { emptyLibrary, type AddonAnimation, type AddonAvatar, type AddonItem, type AddonLibrary } from "./library";
import { withKnownAnimation } from "./change";
import { isStarterId } from "../starterpack";
import { DEFAULT_ATTACH, AddonFormatError, keepOutfitsWithKnownTargets, noteSkipped, parseManifest, type ManifestOutfit, type SkippedEntry } from "./manifest";

const GLB_MAGIC = "glTF";
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47];
const JPEG_MAGIC = [0xff, 0xd8, 0xff];
const MAGIC_BYTES = 4;
const CONVENTION_FOLDERS = new Map<string, FileKind>([
  ["avatars", "avatar"],
  ["animations", "animation"],
  ["items", "item"],
]);
const IGNORED_NAMES = new Set(["thumbs.db", "desktop.ini"]);
const MAX_ID_LENGTH = 64;

type FileIndex = Map<string, AddonFile>;

function indexFiles(files: AddonFile[]): FileIndex {
  const index: FileIndex = new Map();
  for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    if (unsafePathReason(file.path) !== null) continue;
    const key = pathKey(file.path);
    if (!index.has(key)) index.set(key, file);
  }
  return index;
}

async function leadingBytes(file: AddonFile): Promise<{ bytes: Uint8Array; size: number }> {
  const blob = await file.blob();
  const bytes = new Uint8Array(await blob.slice(0, MAGIC_BYTES).arrayBuffer());
  return { bytes, size: blob.size };
}

function startsWith(bytes: Uint8Array, magic: number[]): boolean {
  return magic.every((value, position) => bytes[position] === value);
}

function contentProblem(kind: FileKind, path: string, bytes: Uint8Array): string | null {
  if (kind === "thumbnail") {
    return startsWith(bytes, PNG_MAGIC) || startsWith(bytes, JPEG_MAGIC) ? null : `${path} is not a PNG or JPEG image.`;
  }
  const magic = Array.from(new TextEncoder().encode(GLB_MAGIC));
  return startsWith(bytes, magic) ? null : `${path} is not a glTF binary file.`;
}

async function checkFile(kind: FileKind, file: AddonFile): Promise<string | null> {
  const tooBig = fileSizeProblem(kind, file.path, file.size);
  if (tooBig) return tooBig;
  try {
    const { bytes, size } = await leadingBytes(file);
    return fileSizeProblem(kind, file.path, size) ?? contentProblem(kind, file.path, bytes);
  } catch (error) {
    return `${file.path} could not be read: ${(error as Error).message}`;
  }
}

async function resolveFile(kind: FileKind, path: string, index: FileIndex): Promise<{ file: AddonFile } | { problem: string }> {
  const file = index.get(pathKey(path));
  if (!file) return { problem: `${path} is not in the folder.` };
  const problem = await checkFile(kind, file);
  return problem ? { problem } : { file };
}

async function resolveThumbnail(path: string | null, index: FileIndex, label: string, kind: EntryKind, skipped: SkippedEntry[]): Promise<AddonFile | null> {
  if (path === null) return null;
  const resolved = await resolveFile("thumbnail", path, index);
  if ("problem" in resolved) {
    noteSkipped(skipped, { kind: "thumbnail", label: `${kind} ${label}`, reason: resolved.problem });
    return null;
  }
  return resolved.file;
}

async function resolveEntries<Entry extends { id: string; file: string }, Result>(
  entries: Entry[],
  kind: FileKind,
  index: FileIndex,
  skipped: SkippedEntry[],
  build: (entry: Entry, file: AddonFile) => Promise<Result>,
): Promise<Result[]> {
  const results: Result[] = [];
  for (const entry of entries) {
    const resolved = await resolveFile(kind, entry.file, index);
    if ("problem" in resolved) {
      noteSkipped(skipped, { kind, label: entry.id, reason: resolved.problem });
      continue;
    }
    results.push(await build(entry, resolved.file));
  }
  return results;
}

function findManifest(files: AddonFile[]): AddonFile | null {
  return files.find((file) => file.path.toLowerCase() === MANIFEST_FILE) ?? null;
}

async function readManifestJson(file: AddonFile): Promise<unknown> {
  if (file.size > ADDON_LIMITS.maxManifestBytes) throw new AddonFormatError(`${MANIFEST_FILE} is larger than ${ADDON_LIMITS.maxManifestBytes / (1024 * 1024)} MB, so it was not read.`);
  const text = await (await file.blob()).text();
  try {
    return JSON.parse(text);
  } catch {
    throw new AddonFormatError(`${MANIFEST_FILE} is not valid JSON.`);
  }
}

async function loadFromManifest(manifestFile: AddonFile, files: AddonFile[]): Promise<AddonLibrary> {
  const parsed = parseManifest(await readManifestJson(manifestFile));
  const index = indexFiles(files);
  const skipped = [...parsed.skipped];
  const avatars: AddonAvatar[] = await resolveEntries(parsed.avatars, "avatar", index, skipped, async (entry, file) => ({
    id: entry.id,
    name: entry.name,
    file,
    thumbnail: await resolveThumbnail(entry.thumbnail, index, entry.id, "avatar", skipped),
    defaultOutfitId: entry.defaultOutfitId,
  }));
  const animations: AddonAnimation[] = await resolveEntries(parsed.animations, "animation", index, skipped, async (entry, file) => ({ id: entry.id, name: entry.name, file }));
  const items: AddonItem[] = await resolveEntries(parsed.items, "item", index, skipped, async (entry, file) => ({
    id: entry.id,
    name: entry.name,
    file,
    thumbnail: await resolveThumbnail(entry.thumbnail, index, entry.id, "item", skipped),
    attach: entry.attach,
    change: entry.change,
  }));
  const library: AddonLibrary = { source: "manifest", version: parsed.version, avatars, animations, items, outfits: [], outfitsWithoutItems: [], skipped };
  await addConventionFiles(library, files, parsed.referencedPaths);
  library.outfits = keepOutfitsWithKnownTargets(parsed.outfits, library.avatars, library.items, library.skipped, library.outfitsWithoutItems);
  dropUnusableDefaultOutfits(library, parsed.outfits);
  dropMissingChangeAnimations(library);
  return library;
}

function defaultOutfitProblem(avatar: AddonAvatar, library: AddonLibrary, declared: ManifestOutfit[]): string | null {
  const id = avatar.defaultOutfitId;
  if (library.outfits.some((outfit) => outfit.id === id && outfit.avatarId === avatar.id)) return null;
  const wasDeclared = declared.some((outfit) => outfit.id === id && outfit.avatarId === avatar.id);
  if (wasDeclared) return `The default outfit ${id} was ignored because an item it needs is missing.`;
  return `The default outfit ${id} is not an outfit of this character, so it was ignored.`;
}

function dropUnusableDefaultOutfits(library: AddonLibrary, declared: ManifestOutfit[]): void {
  for (const avatar of library.avatars) {
    if (avatar.defaultOutfitId === null) continue;
    const problem = defaultOutfitProblem(avatar, library, declared);
    if (problem === null) continue;
    noteSkipped(library.skipped, { kind: "avatar", label: avatar.id, reason: problem });
    avatar.defaultOutfitId = null;
  }
}

function dropMissingChangeAnimations(library: AddonLibrary): void {
  const isKnown = (id: string): boolean => isStarterId(id) || library.animations.some((animation) => animation.id === id);
  const dropFrom = (kind: "outfit" | "item", entry: AddonItem | ManifestOutfit): void => {
    if (!entry.change) return;
    const usable = withKnownAnimation(entry.change, isKnown);
    if (usable === entry.change) return;
    noteSkipped(library.skipped, { kind: "animation", label: `${kind} ${entry.id}`, reason: `The change animation ${entry.change.animationId} is not available, so the change plays without it.` });
    entry.change = usable;
  };
  for (const outfit of [...library.outfits, ...library.outfitsWithoutItems.map((entry) => entry.outfit)]) dropFrom("outfit", outfit);
  for (const item of library.items) dropFrom("item", item);
}

function fileStem(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? name : name.slice(0, dot);
}

function idFromStem(stem: string): string {
  const cleaned = stem
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "")
    .slice(0, MAX_ID_LENGTH - 4);
  return cleaned === "" ? "file" : cleaned;
}

function uniqueId(base: string, taken: Set<string>): string {
  let candidate = base;
  for (let suffix = 2; taken.has(candidate); suffix += 1) candidate = `${base}-${suffix}`;
  taken.add(candidate);
  return candidate;
}

function conventionKind(path: string): FileKind | null {
  const segments = path.split("/");
  if (segments.length < 2 || segments.length > ADDON_LIMITS.maxFolderDepth) return null;
  return CONVENTION_FOLDERS.get(segments[0].toLowerCase()) ?? null;
}

function isQuietlyIgnored(path: string): boolean {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  return name.startsWith(".") || IGNORED_NAMES.has(name) || FILE_TYPES.thumbnail.extensions.includes(extensionOf(path));
}

async function addConventionFiles(library: AddonLibrary, files: AddonFile[], claimedPaths: Set<string>): Promise<void> {
  const taken: Record<FileKind, Set<string>> = {
    avatar: new Set(library.avatars.map((entry) => entry.id)),
    animation: new Set(library.animations.map((entry) => entry.id)),
    item: new Set(library.items.map((entry) => entry.id)),
    thumbnail: new Set(),
  };
  const counts: Record<FileKind, number> = { avatar: taken.avatar.size, animation: taken.animation.size, item: taken.item.size, thumbnail: 0 };
  const sorted = files.filter((file) => unsafePathReason(file.path) === null).sort((a, b) => a.path.localeCompare(b.path));
  const overflowReported = new Set<FileKind>();
  for (const file of sorted) {
    const kind = conventionKind(file.path);
    if (kind === null || isQuietlyIgnored(file.path) || claimedPaths.has(pathKey(file.path))) continue;
    const wrongType = fileKindProblem(kind, file.path);
    if (wrongType) {
      noteSkipped(library.skipped, { kind: "file", label: file.path, reason: wrongType });
      continue;
    }
    if (counts[kind] >= ADDON_LIMITS.maxEntriesPerKind) {
      if (!overflowReported.has(kind)) noteSkipped(library.skipped, { kind, label: file.path, reason: `More than ${ADDON_LIMITS.maxEntriesPerKind} ${kind} files, the rest were ignored.` });
      overflowReported.add(kind);
      continue;
    }
    const problem = await checkFile(kind, file);
    if (problem) {
      noteSkipped(library.skipped, { kind, label: file.path, reason: problem });
      continue;
    }
    counts[kind] += 1;
    const stem = fileStem(file.path);
    const id = uniqueId(idFromStem(stem), taken[kind]);
    const name = [...stem.trim()].slice(0, ADDON_LIMITS.maxNameLength).join("") || id;
    if (kind === "avatar") library.avatars.push({ id, name, file, thumbnail: null, defaultOutfitId: null });
    if (kind === "animation") library.animations.push({ id, name, file });
    if (kind === "item") library.items.push({ id, name, file, thumbnail: null, attach: { ...DEFAULT_ATTACH, position: [0, 0, 0], rotation: [0, 0, 0] }, change: null });
  }
}

async function loadFromFolders(files: AddonFile[]): Promise<AddonLibrary> {
  const library = emptyLibrary();
  await addConventionFiles(library, files, new Set());
  return library;
}

export async function loadAddonLibrary(files: AddonFile[]): Promise<AddonLibrary> {
  const manifestFile = findManifest(files);
  return manifestFile ? loadFromManifest(manifestFile, files) : loadFromFolders(files);
}
