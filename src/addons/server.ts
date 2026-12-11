import type { RoomConfig } from "../config";
import type { AddonFile } from "./files";
import { MANIFEST_FILE, unsafePathReason } from "./format";
import type { AddonLibrary } from "./library";
import { loadAddonLibrary } from "./loader";

export const SERVER_LIBRARY_ENABLED = false;
export const SERVER_LIBRARY_PATH = "/v1/artybox/addons";
export const SERVER_FILES_PATH = "/v1/artybox/addons/files/";
const MAX_LISTED_FILES = 2000;

export type ServerFetch = (url: string, init: RequestInit) => Promise<Response>;

export class ServerLibraryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ServerLibraryError";
  }
}

export interface ServerLibraryResponse {
  manifest: unknown;
  files: { path: string; size: number }[];
}

export type ServerLibraryResult = { kind: "library"; library: AddonLibrary } | { kind: "unavailable" } | { kind: "refused" } | { kind: "failed"; message: string };

function authHeaders(config: RoomConfig): Record<string, string> {
  const headers: Record<string, string> = { ...config.accessHeaders };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
  return headers;
}

function readListedFiles(raw: unknown): { path: string; size: number }[] {
  if (!Array.isArray(raw)) throw new ServerLibraryError("The server list has no files array.");
  if (raw.length > MAX_LISTED_FILES) throw new ServerLibraryError(`The server listed more than ${MAX_LISTED_FILES} files.`);
  const listed: { path: string; size: number }[] = [];
  for (const entry of raw) {
    const path = (entry as { path?: unknown })?.path;
    const size = (entry as { size?: unknown })?.size;
    if (typeof path !== "string" || typeof size !== "number" || !Number.isFinite(size) || size < 0) continue;
    if (unsafePathReason(path) !== null) continue;
    listed.push({ path, size });
  }
  return listed;
}

function serverFile(config: RoomConfig, fetchImpl: ServerFetch, path: string, size: number): AddonFile {
  let cached: Promise<Blob> | null = null;
  const download = async (): Promise<Blob> => {
    const url = config.baseUrl + SERVER_FILES_PATH + path.split("/").map(encodeURIComponent).join("/");
    const response = await fetchImpl(url, { headers: authHeaders(config), cache: "no-store" });
    if (!response.ok) throw new ServerLibraryError(`The server answered HTTP ${response.status} for ${path}.`);
    return response.blob();
  };
  return {
    path,
    size,
    blob: () => (cached ??= download().catch((error: unknown) => {
      cached = null;
      throw error;
    })),
  };
}

export function serverFiles(config: RoomConfig, fetchImpl: ServerFetch, response: ServerLibraryResponse): AddonFile[] {
  const manifestBlob = new Blob([JSON.stringify(response.manifest)], { type: "application/json" });
  const manifest: AddonFile = { path: MANIFEST_FILE, size: manifestBlob.size, blob: async () => manifestBlob };
  return [manifest, ...readListedFiles(response.files).map((file) => serverFile(config, fetchImpl, file.path, file.size))];
}

export async function fetchServerLibrary(config: RoomConfig, fetchImpl: ServerFetch): Promise<ServerLibraryResult> {
  let response: Response;
  try {
    response = await fetchImpl(config.baseUrl + SERVER_LIBRARY_PATH, { headers: authHeaders(config), cache: "no-store" });
  } catch (error) {
    return { kind: "failed", message: `Could not reach the server: ${(error as Error).message}` };
  }
  if (response.status === 404) return { kind: "unavailable" };
  if (response.status === 401 || response.status === 403) return { kind: "refused" };
  if (!response.ok) return { kind: "failed", message: `The server answered HTTP ${response.status}.` };
  try {
    const body = (await response.json()) as ServerLibraryResponse;
    return { kind: "library", library: await loadAddonLibrary(serverFiles(config, fetchImpl, body)) };
  } catch (error) {
    return { kind: "failed", message: (error as Error).message };
  }
}
