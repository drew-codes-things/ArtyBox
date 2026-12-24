import { MAX_VRM_BYTES } from "../vrmfile";

export const ADDON_FORMAT = "artybox-addons";
export const ADDON_FORMAT_VERSION = 2;
export const DEFAULT_OUTFIT_VERSION = 2;
export const NODE_NAME_MATCH_VERSION = 2;
export const CHANGE_VERSION = 2;
export const MANIFEST_FILE = "artybox-addons.json";

const BYTES_PER_MB = 1024 * 1024;

export const ADDON_LIMITS = {
  maxAvatarBytes: MAX_VRM_BYTES,
  maxAnimationBytes: 8 * BYTES_PER_MB,
  maxItemBytes: 32 * BYTES_PER_MB,
  maxThumbnailBytes: 2 * BYTES_PER_MB,
  maxManifestBytes: BYTES_PER_MB,
  maxEntriesPerKind: 200,
  maxFilesScanned: 2000,
  maxFolderDepth: 5,
  maxNameLength: 80,
  maxPathLength: 240,
  maxMeshNames: 200,
  maxSkippedNotes: 200,
  maxEntriesRead: 400,
} as const;

export const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const CHANGE_ANIMATION_PATTERN = /^(?:starter:)?[a-z0-9][a-z0-9._-]{0,63}$/;
export const BONE_NAME_PATTERN = /^[A-Za-z]{1,32}$/;

export type EntryKind = "avatar" | "animation" | "item" | "outfit" | "thumbnail" | "manifest" | "file" | "more";
export type FileKind = "avatar" | "animation" | "item" | "thumbnail";

export const FILE_TYPES: Record<FileKind, { extensions: readonly string[]; maxBytes: number; label: string }> = {
  avatar: { extensions: [".vrm"], maxBytes: ADDON_LIMITS.maxAvatarBytes, label: ".vrm" },
  animation: { extensions: [".vrma"], maxBytes: ADDON_LIMITS.maxAnimationBytes, label: ".vrma" },
  item: { extensions: [".glb"], maxBytes: ADDON_LIMITS.maxItemBytes, label: ".glb" },
  thumbnail: { extensions: [".png", ".jpg", ".jpeg"], maxBytes: ADDON_LIMITS.maxThumbnailBytes, label: ".png or .jpg" },
};

const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const DRIVE_LETTER = /^[a-z]:/i;
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;
const HIDDEN_FORMATTING = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/;
const TAG_BLOCK_START = 0xe0000;
const EMOJI_FLAGS_WITH_TAGS = ["gbeng", "gbsct", "gbwls"].map((region) => `\u{1f3f4}${tagCharacters(region)}\u{e007f}`);
const FLAG_OR_HIDDEN = new RegExp(`(${EMOJI_FLAGS_WITH_TAGS.join("|")})|[\\u061c\\u{e0000}-\\u{e007f}]|${HIDDEN_FORMATTING.source}`, "gu");

function tagCharacters(text: string): string {
  return [...text].map((letter) => String.fromCodePoint(TAG_BLOCK_START + letter.charCodeAt(0))).join("");
}

export function codePointLength(text: string): number {
  return [...text].length;
}

export function hasHiddenFormatting(text: string): boolean {
  return HIDDEN_FORMATTING.test(text);
}

export function stripHiddenFormatting(text: string): string {
  return text.replace(FLAG_OR_HIDDEN, (_match, flag: string | undefined) => flag ?? "");
}

export function pathKey(path: string): string {
  return path.normalize("NFC").toLowerCase();
}

export function unsafePathReason(path: unknown): string | null {
  if (typeof path !== "string") return "The file path must be text.";
  if (path === "") return "The file path is empty.";
  if (codePointLength(path) > ADDON_LIMITS.maxPathLength) return `The file path is longer than ${ADDON_LIMITS.maxPathLength} characters.`;
  if (CONTROL_CHARACTER.test(path)) return "The file path holds a control character.";
  if (hasHiddenFormatting(path)) return "The file path holds a hidden direction or zero width character.";
  if (path.startsWith("\\\\")) return "The file path is a UNC network path.";
  if (path.includes("\\")) return "The file path uses a backslash. Use / between folders.";
  if (path.startsWith("/")) return "The file path is absolute.";
  if (DRIVE_LETTER.test(path)) return "The file path starts with a drive letter.";
  if (URL_SCHEME.test(path)) return "The file path is a URL. Only files inside the folder are read.";
  for (const segment of path.split("/")) {
    if (segment === "") return "The file path has an empty folder name.";
    if (segment === "..") return "The file path goes to a parent folder.";
    if (segment === ".") return "The file path has a dot folder name.";
  }
  return null;
}

export function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot).toLowerCase();
}

export function fileKindProblem(kind: FileKind, path: string): string | null {
  const type = FILE_TYPES[kind];
  if (type.extensions.includes(extensionOf(path))) return null;
  return `${path} is not an allowed ${kind} file. Expected ${type.label}.`;
}

export function fileSizeProblem(kind: FileKind, path: string, size: number): string | null {
  const type = FILE_TYPES[kind];
  if (size <= type.maxBytes) return null;
  return `${path} is larger than ${type.maxBytes / BYTES_PER_MB} MB, so it was not loaded.`;
}
