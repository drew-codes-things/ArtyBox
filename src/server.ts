import { BrainError } from "./brain";
import { DEFAULT_MODEL, type KeyValueStore, type RoomConfig } from "./config";
import { HOSTED_CHARACTERS_PATH, keyedInit } from "./hosted";
import { fetchModelListing, isArtyListing, parseModels, type ModelFetch } from "./models";

export const STORED_MODEL_KEY = "artybox.model";
export const STORED_SERVER_KEY = "artybox.server";

const ABSENT_STATUSES: readonly number[] = [404, 405, 501];
const REFUSED = [401, 403];

export type ServerSetting = "auto" | "arty" | "plain";
export type ServerKind = "arty" | "plain";
export type Detected = ServerKind | "unknown";

export type ModelList = { kind: "list"; ids: string[]; arty: boolean } | { kind: "missing" } | { kind: "refused" } | { kind: "failed" };

export function parseServerSetting(value: string | null): ServerSetting {
  return value === "arty" || value === "plain" ? value : "auto";
}

export interface ServerChoice {
  server: ServerSetting;
  model: string;
}

export function readServerChoice(store: KeyValueStore): ServerChoice {
  return { server: parseServerSetting(store.getItem(STORED_SERVER_KEY)), model: store.getItem(STORED_MODEL_KEY) ?? "" };
}

export function saveServerChoice(store: KeyValueStore, choice: ServerChoice): void {
  store.setItem(STORED_SERVER_KEY, choice.server);
  if (choice.model) store.setItem(STORED_MODEL_KEY, choice.model);
  else store.removeItem(STORED_MODEL_KEY);
}

function listFailure(error: unknown): ModelList {
  const status = error instanceof BrainError ? error.status : 0;
  if (ABSENT_STATUSES.includes(status)) return { kind: "missing" };
  if (REFUSED.includes(status)) return { kind: "refused" };
  return { kind: "failed" };
}

export async function fetchModelList(config: RoomConfig, fetchImpl: ModelFetch): Promise<ModelList> {
  try {
    const raw = await fetchModelListing(config, fetchImpl);
    const models = parseModels(raw);
    return { kind: "list", ids: models.filter((model) => model.available).map((model) => model.id), arty: isArtyListing(raw, models) };
  } catch (error) {
    return listFailure(error);
  }
}

type CharacterProbe = "present" | "absent" | "unknown";

async function probeCharacterRoute(config: RoomConfig, fetchImpl: ModelFetch): Promise<CharacterProbe> {
  try {
    const response = await fetchImpl(config.baseUrl + HOSTED_CHARACTERS_PATH, keyedInit(config));
    await response.body?.cancel();
    if (response.ok) return "present";
    return ABSENT_STATUSES.includes(response.status) ? "absent" : "unknown";
  } catch {
    return "unknown";
  }
}

export async function detectServer(config: RoomConfig, fetchImpl: ModelFetch): Promise<Detected> {
  const listed = await fetchModelList(config, fetchImpl);
  if (listed.kind === "list" && listed.arty) return "arty";
  const route = await probeCharacterRoute(config, fetchImpl);
  if (route === "present") return "arty";
  if (listed.kind === "list" || listed.kind === "missing" || route === "absent") return "plain";
  return "unknown";
}

export function chooseServer(setting: ServerSetting, detected: Detected): ServerKind {
  if (setting !== "auto") return setting;
  return detected === "plain" ? "plain" : "arty";
}

export interface ModelInputs {
  configured: string;
  stored: string;
  ids: string[];
}

export function chooseModel({ configured, stored, ids }: ModelInputs): string | null {
  if (stored) return stored;
  if (configured !== DEFAULT_MODEL || ids.includes(configured)) return configured;
  return ids[0] ?? null;
}
