import { BrainError } from "./brain";
import { DEFAULT_MODEL, type KeyValueStore, type RoomConfig } from "./config";
import { HOSTED_CHARACTERS_PATH, keyedInit } from "./hosted";
import { fetchModelListing, isArtyListing, MODEL_LIST_TIMEOUT_MS, parseModels, type BrainModel, type ModelFetch } from "./models";

export const STORED_MODEL_KEY = "artybox.model";
export const STORED_SERVER_KEY = "artybox.server";

const ABSENT_STATUSES: readonly number[] = [404, 405, 501];
const REFUSED = [401, 403];

export type ServerSetting = "auto" | "arty" | "plain";
export type ServerKind = "arty" | "plain";
export type Detected = ServerKind | "unknown";

export type ModelList = { kind: "list"; ids: string[]; arty: boolean; models: BrainModel[] } | { kind: "missing" } | { kind: "refused" } | { kind: "failed" };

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
    return { kind: "list", ids: models.filter((model) => model.available).map((model) => model.id), arty: isArtyListing(raw), models };
  } catch (error) {
    return listFailure(error);
  }
}

export const ROUTE_TIMEOUT_MS = 5000;
export const SERVER_CHECK_WAIT_MS = MODEL_LIST_TIMEOUT_MS + ROUTE_TIMEOUT_MS;

type CharacterProbe = "present" | "absent" | "unknown";

function listsCharacters(body: unknown): boolean {
  return body !== null && typeof body === "object" && Array.isArray((body as { characters?: unknown }).characters);
}

async function probeCharacterRoute(config: RoomConfig, fetchImpl: ModelFetch): Promise<CharacterProbe> {
  try {
    const response = await fetchImpl(config.baseUrl + HOSTED_CHARACTERS_PATH, { ...keyedInit(config), signal: AbortSignal.timeout(ROUTE_TIMEOUT_MS) });
    if (!response.ok) {
      await response.body?.cancel();
      return ABSENT_STATUSES.includes(response.status) ? "absent" : "unknown";
    }
    return listsCharacters(await response.json().catch(() => null)) ? "present" : "absent";
  } catch {
    return "unknown";
  }
}

export async function classifyServer(config: RoomConfig, listed: ModelList, fetchImpl: ModelFetch): Promise<Detected> {
  if (listed.kind === "list") return listed.arty ? "arty" : "plain";
  const route = await probeCharacterRoute(config, fetchImpl);
  if (route === "present") return "arty";
  if (listed.kind === "missing" || route === "absent") return "plain";
  return "unknown";
}

export async function detectServer(config: RoomConfig, fetchImpl: ModelFetch): Promise<Detected> {
  return classifyServer(config, await fetchModelList(config, fetchImpl), fetchImpl);
}

export interface Inspected {
  kind: ServerKind;
  listed: ModelList;
  models: BrainModel[] | null;
}

function listedModels(listed: ModelList): BrainModel[] {
  return listed.kind === "list" ? listed.models : [];
}

export async function inspectServer(config: RoomConfig, setting: ServerSetting, fetchImpl: ModelFetch): Promise<Inspected> {
  if (setting === "arty") return { kind: "arty", listed: { kind: "failed" }, models: null };
  const listed = await fetchModelList(config, fetchImpl);
  if (setting === "plain") return { kind: "plain", listed, models: listedModels(listed) };
  return { kind: chooseServer("auto", await classifyServer(config, listed, fetchImpl)), listed, models: listedModels(listed) };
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

export interface Adapted {
  config: RoomConfig;
  needsName: boolean;
}

export function adaptConfig(base: RoomConfig, choice: ServerChoice, kind: ServerKind, listed: ModelList): Adapted {
  if (kind === "arty") return { config: base, needsName: false };
  const ids = listed.kind === "list" ? listed.ids : [];
  const model = chooseModel({ configured: base.model, stored: choice.model, ids });
  const listsArty = listed.kind === "list" && listed.arty;
  return { config: { ...base, model: model ?? "", plain: true, ...(listsArty && { listsArty }) }, needsName: model === null };
}

export function plainWording(message: string): string {
  return message.replace(/^Arty /, "The server ");
}
