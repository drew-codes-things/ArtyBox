import { BrainError } from "./brain";
import type { RoomConfig } from "./config";

export interface BrainModel {
  id: string;
  name: string;
  available: boolean;
}

export function parseModels(raw: unknown): BrainModel[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const body = raw as Record<string, unknown>;
  const entries = [body.auto, ...(Array.isArray(body.data) ? body.data : [])];
  const models: BrainModel[] = [];
  const seen = new Set<string>();
  for (const entry of entries.slice(0, 1000)) {
    if (!entry || typeof entry !== "object") continue;
    const fields = entry as Record<string, unknown>;
    const id = typeof fields.id === "string" ? fields.id.trim() : "";
    if (!id || id.length > 256 || seen.has(id)) continue;
    const name = typeof fields.name === "string" ? fields.name.trim().slice(0, 120) : "";
    models.push({ id, name: name || id, available: fields.available !== false });
    seen.add(id);
  }
  return models;
}

export type ModelFetch = (url: string, init: RequestInit) => Promise<Pick<Response, "ok" | "status" | "json"> & { body?: Response["body"] }>;

export const MODEL_LIST_TIMEOUT_MS = 15000;

export function isArtyListing(raw: unknown): boolean {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return false;
  const auto = (raw as Record<string, unknown>).auto;
  return auto !== null && typeof auto === "object" && !Array.isArray(auto);
}

export const MODELS_PATH = "/v1/models";

export async function fetchModelListing(config: RoomConfig, fetchImpl: ModelFetch = (url, init) => fetch(url, init), path: string = MODELS_PATH): Promise<unknown> {
  const headers: Record<string, string> = { Accept: "application/json", ...config.accessHeaders };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
  const response = await fetchImpl(`${config.baseUrl}${path}`, {
    headers, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(MODEL_LIST_TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new BrainError(response.status, `Could not load the model list (HTTP ${response.status}).`);
  }
  return response.json();
}

export async function fetchModels(config: RoomConfig, fetchImpl: ModelFetch = (url, init) => fetch(url, init)): Promise<BrainModel[]> {
  return parseModels(await fetchModelListing(config, fetchImpl));
}

export class ModelSelection {
  constructor(private readonly config: RoomConfig, private readonly models: BrainModel[], private readonly reset: () => void) {}

  choose(id: string): boolean {
    if (id === this.config.model || !this.models.some((model) => model.id === id && model.available)) return false;
    this.reset();
    this.config.model = id;
    return true;
  }
}
