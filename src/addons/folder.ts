import { ADDON_LIMITS, MANIFEST_FILE, stripHiddenFormatting } from "./format";
import type { AddonFile } from "./files";

export interface FileHandleLike {
  kind: "file";
  name: string;
  getFile(): Promise<File>;
}

export interface DirectoryHandleLike {
  kind: "directory";
  name: string;
  values(): AsyncIterable<FileHandleLike | DirectoryHandleLike>;
  queryPermission?(options: { mode: "read" }): Promise<"granted" | "denied" | "prompt">;
  requestPermission?(options: { mode: "read" }): Promise<"granted" | "denied" | "prompt">;
}

export interface PickerWindow {
  showDirectoryPicker?: (options?: { id?: string; mode?: "read" }) => Promise<DirectoryHandleLike>;
}

export interface HandleStore {
  put(key: string, value: unknown): Promise<void>;
  get(key: string): Promise<unknown>;
  remove(key: string): Promise<void>;
}

export const REMEMBERED_FOLDER_KEY = "folder";
const PICKER_ID = "artybox-addons";
const DATABASE_NAME = "artybox-addons";
const STORE_NAME = "handles";
const PATH_SEPARATOR = "/";
const MAX_UNREADABLE_SHOWN = 5;
const MAX_REASON_LENGTH = 200;

const ANDROID_PATTERN = /Android/i;
export const NO_FOLDER_CHOICE_REASON = "This Android browser cannot choose a folder, so add-on folders are not available here. Use a desktop browser.";

export function folderChoiceProblem(target: PickerWindow, userAgent: string): string | null {
  return !supportsDirectoryPicker(target) && ANDROID_PATTERN.test(userAgent) ? NO_FOLDER_CHOICE_REASON : null;
}

export function supportsDirectoryPicker(target: PickerWindow): boolean {
  return typeof target.showDirectoryPicker === "function";
}

function fromFile(path: string, file: File): AddonFile {
  return { path, size: file.size, blob: async () => file };
}

function isHiddenName(name: string): boolean {
  return name.startsWith(".");
}

function isRootManifest(inside: string[]): boolean {
  return inside.length === 1 && inside[0]!.toLowerCase() === MANIFEST_FILE;
}

function insideFolder(file: File): string[] {
  const segments = (file.webkitRelativePath || file.name).split(PATH_SEPARATOR);
  return segments.length > 1 ? segments.slice(1) : segments;
}

export function filesFromInput(list: ArrayLike<File>): AddonFile[] {
  const all = Array.from({ length: list.length }, (_, position) => ({ position, inside: insideFolder(list[position]!) }));
  const manifestFirst = [...all.filter((entry) => isRootManifest(entry.inside)), ...all.filter((entry) => !isRootManifest(entry.inside))];
  const kept = manifestFirst.filter((entry) => entry.inside.length <= ADDON_LIMITS.maxFolderDepth && !entry.inside.some(isHiddenName)).slice(0, ADDON_LIMITS.maxFilesScanned);
  return kept.sort((a, b) => a.position - b.position).map((entry) => fromFile(entry.inside.join(PATH_SEPARATOR), list[entry.position]!));
}

export interface UnreadableFile {
  path: string;
  reason: string;
}

export interface FolderWalk {
  files: AddonFile[];
  unreadable: UnreadableFile[];
}

const CONTROL_CHARACTERS = /\p{Cc}/gu;

export function plainText(text: string): string {
  return stripHiddenFormatting(text).replace(CONTROL_CHARACTERS, "");
}

function shortReason(reason: string): string {
  const clean = plainText(reason);
  return clean.length > MAX_REASON_LENGTH ? `${clean.slice(0, MAX_REASON_LENGTH)}...` : clean;
}

export function unreadableNotice(unreadable: UnreadableFile[]): string {
  const shown = unreadable.slice(0, MAX_UNREADABLE_SHOWN).map((entry) => `Couldn't read ${plainText(entry.path)}: ${shortReason(entry.reason)}`);
  const hidden = unreadable.length - shown.length;
  return hidden > 0 ? `${shown.join(" ")} And ${hidden} more could not be read.` : shown.join(" ");
}

async function walkInto(directory: DirectoryHandleLike, prefix: string, depth: number, walk: FolderWalk): Promise<void> {
  const files = walk.files;
  const folders: DirectoryHandleLike[] = [];
  for await (const entry of directory.values()) {
    if (files.length + walk.unreadable.length >= ADDON_LIMITS.maxFilesScanned) return;
    if (isHiddenName(entry.name)) continue;
    if (entry.kind === "directory") {
      folders.push(entry);
      continue;
    }
    const path = `${prefix}${entry.name}`;
    try {
      files.push(fromFile(path, await entry.getFile()));
    } catch (error) {
      walk.unreadable.push({ path, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  if (depth >= ADDON_LIMITS.maxFolderDepth) return;
  for (const folder of folders) await walkInto(folder, `${prefix}${folder.name}${PATH_SEPARATOR}`, depth + 1, walk);
}

export async function walkDirectory(root: DirectoryHandleLike): Promise<FolderWalk> {
  const walk: FolderWalk = { files: [], unreadable: [] };
  await walkInto(root, "", 1, walk);
  return walk;
}

export async function chooseWithDirectoryPicker(target: PickerWindow): Promise<DirectoryHandleLike | null> {
  if (!target.showDirectoryPicker) return null;
  try {
    return await target.showDirectoryPicker({ id: PICKER_ID, mode: "read" });
  } catch (error) {
    if ((error as DOMException).name === "AbortError") return null;
    throw error;
  }
}

export function chooseWithInput(documentRef: Document): Promise<AddonFile[] | null> {
  return new Promise((resolve) => {
    const input = documentRef.createElement("input");
    input.type = "file";
    input.setAttribute("webkitdirectory", "");
    input.multiple = true;
    input.addEventListener("change", () => resolve(input.files && input.files.length > 0 ? filesFromInput(input.files) : null), { once: true });
    input.addEventListener("cancel", () => resolve(null), { once: true });
    input.click();
  });
}

export async function rememberFolder(store: HandleStore, handle: DirectoryHandleLike): Promise<void> {
  await store.put(REMEMBERED_FOLDER_KEY, handle);
}

export async function forgetFolder(store: HandleStore): Promise<void> {
  await store.remove(REMEMBERED_FOLDER_KEY);
}

function isDirectoryHandle(value: unknown): value is DirectoryHandleLike {
  return typeof value === "object" && value !== null && (value as { kind?: unknown }).kind === "directory";
}

export async function rememberedHandle(store: HandleStore): Promise<DirectoryHandleLike | null> {
  const stored = await store.get(REMEMBERED_FOLDER_KEY);
  return isDirectoryHandle(stored) ? stored : null;
}

export async function askForFolderAgain(handle: DirectoryHandleLike): Promise<boolean> {
  if (!handle.requestPermission) return false;
  return (await handle.requestPermission({ mode: "read" })) === "granted";
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DATABASE_NAME, 1);
    request.addEventListener("upgradeneeded", () => request.result.createObjectStore(STORE_NAME));
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () => reject(request.error ?? new Error("could not open the add-on folder store")));
  });
}

async function runRequest<T>(factory: IDBFactory, mode: IDBTransactionMode, make: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await openDatabase(factory);
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = make(database.transaction(STORE_NAME, mode).objectStore(STORE_NAME));
      request.addEventListener("success", () => resolve(request.result));
      request.addEventListener("error", () => reject(request.error ?? new Error("add-on folder store request failed")));
    });
  } finally {
    database.close();
  }
}

export function indexedDbHandleStore(factory: IDBFactory): HandleStore {
  return {
    async put(key, value) {
      await runRequest(factory, "readwrite", (store) => store.put(value, key));
    },
    get: (key) => runRequest(factory, "readonly", (store) => store.get(key)),
    async remove(key) {
      await runRequest(factory, "readwrite", (store) => store.delete(key));
    },
  };
}
