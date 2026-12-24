import { stripHiddenFormatting, unsafePathReason } from "./addons/format";
import { DEFAULT_MODEL, STORED_API_KEY_KEY, type KeyValueStore, type RoomConfig } from "./config";
import { FILE_TIMEOUT_MS, readAtMost, withinTime, type PiecedResponse } from "./download";
import { MAX_VRM_BYTES } from "./vrmfile";

export { HELD_BODY_HEADER } from "./brain";

export const HANDOFF_PARAM = "arty";
export const NATIVE_PARAM = "native";
export const NATIVE_FLAG = "1";
export const ARTY_APP_SETTINGS_KEY = "arty.connection";
export const STORED_ACCESS_KEY = "artybox.access";
export const HOSTED_VRM_FILE = "avatar.vrm";
export const HOSTED_CHARACTER_PATH = "/v1/artybox/character";
export const MISSING_VRM_NOTICE = "No character is set up on this Arty. Captions and chat still work.";
export const HOSTED_CHARACTERS_PATH = "/v1/artybox/characters";
const CHARACTER_ID = /^[0-9a-f]{16}$/;
const MAX_LISTED_CHARACTERS = 200;
const MAX_CHARACTER_NAME = 80;
const BYTES_PER_MB = 1024 * 1024;

export interface Credentials {
  apiKey: string;
  accessId: string;
  accessSecret: string;
}

type Raw = Record<string, unknown>;

function field(raw: Raw, key: string): string {
  const value = raw[key];
  return typeof value === "string" ? value.trim() : "";
}

function credentialsFrom(raw: Raw): Credentials | null {
  const apiKey = field(raw, "apiKey");
  if (!apiKey) return null;
  const accessId = field(raw, "accessId");
  const accessSecret = field(raw, "accessSecret");
  if (Boolean(accessId) !== Boolean(accessSecret)) return { apiKey, accessId: "", accessSecret: "" };
  return { apiKey, accessId, accessSecret };
}

function parseObject(text: string | null): Raw | null {
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Raw) : null;
  } catch {
    return null;
  }
}

export function readArtyAppSettings(persistent: KeyValueStore): Credentials | null {
  const raw = parseObject(persistent.getItem(ARTY_APP_SETTINGS_KEY));
  return raw ? credentialsFrom(raw) : null;
}

export function readSessionCredentials(session: KeyValueStore): Credentials | null {
  const apiKey = session.getItem(STORED_API_KEY_KEY) ?? "";
  if (!apiKey) return null;
  const access = parseObject(session.getItem(STORED_ACCESS_KEY)) ?? {};
  return credentialsFrom({ apiKey, accessId: access.accessId, accessSecret: access.accessSecret });
}

export function saveSessionCredentials(session: KeyValueStore, credentials: Credentials): void {
  session.setItem(STORED_API_KEY_KEY, credentials.apiKey);
  if (credentials.accessId) {
    session.setItem(STORED_ACCESS_KEY, JSON.stringify({ accessId: credentials.accessId, accessSecret: credentials.accessSecret }));
  } else {
    session.removeItem(STORED_ACCESS_KEY);
  }
}

export interface HandoffLocation {
  hash: string;
  pathname: string;
  search: string;
}

export type AuthMode = "standalone" | "hosted" | "native";

export function authMode(hostedBuild: boolean, search: string): AuthMode {
  if (!hostedBuild) return "standalone";
  return new URLSearchParams(search).get(NATIVE_PARAM) === NATIVE_FLAG ? "native" : "hosted";
}

export function mayPromptForKey(mode: AuthMode): boolean {
  return mode !== "native";
}

function forgetSessionCredentials(session: KeyValueStore): void {
  session.removeItem(STORED_API_KEY_KEY);
  session.removeItem(STORED_ACCESS_KEY);
}

export function seedSession(
  where: HandoffLocation,
  persistent: KeyValueStore,
  session: KeyValueStore,
  clearHash: (cleanUrl: string) => void,
): void {
  if (new URLSearchParams(where.hash.replace(/^#/, "")).has(HANDOFF_PARAM)) clearHash(where.pathname + where.search);
  if (authMode(true, where.search) === "native") {
    forgetSessionCredentials(session);
    return;
  }
  const chosen = readSessionCredentials(session) ?? readArtyAppSettings(persistent);
  if (chosen) saveSessionCredentials(session, chosen);
}

export function accessHeaders(credentials: Credentials | null): Record<string, string> {
  if (!credentials?.accessId) return {};
  return { "CF-Access-Client-Id": credentials.accessId, "CF-Access-Client-Secret": credentials.accessSecret };
}

export function hostedConfig(origin: string, session: KeyValueStore, model = ""): RoomConfig {
  const credentials = readSessionCredentials(session);
  return {
    baseUrl: origin.replace(/\/+$/, ""),
    apiKey: credentials?.apiKey ?? "",
    model: model || DEFAULT_MODEL,
    vrmUrl: HOSTED_CHARACTER_PATH,
    accessHeaders: accessHeaders(credentials),
  };
}

export interface NativeBridge {
  holdBody(body: string): string;
}

export function nativeBridge(scope: Record<string, unknown>): NativeBridge | null {
  const candidate = scope.ArtyBoxNative as { holdBody?: unknown } | null | undefined;
  return candidate && typeof candidate.holdBody === "function" ? (candidate as NativeBridge) : null;
}

export function nativeConfig(origin: string, bridge: NativeBridge | null, model = ""): RoomConfig {
  const config: RoomConfig = {
    baseUrl: origin.replace(/\/+$/, ""),
    apiKey: "",
    model: model || DEFAULT_MODEL,
    vrmUrl: HOSTED_CHARACTER_PATH,
    accessHeaders: {},
  };
  if (bridge) config.holdBody = (body) => bridge.holdBody(body);
  return config;
}

export type VrmFetch = (
  url: string,
  init: { headers: Record<string, string>; redirect: RequestRedirect; cache: RequestCache; signal: AbortSignal },
) => Promise<PiecedResponse & { ok: boolean; status: number }>;

export type HostedVrm =
  | { kind: "file"; file: File }
  | { kind: "missing" }
  | { kind: "refused" }
  | { kind: "failed"; status: number }
  | { kind: "tooBig"; size: number | null };

export interface HostedVrmRequest {
  path: string;
  maxBytes: number;
  stops?: readonly AbortSignal[];
}

export function keyedInit(config: RoomConfig): { headers: Record<string, string>; redirect: RequestRedirect; cache: RequestCache } {
  const headers: Record<string, string> = { ...config.accessHeaders };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
  return { headers, redirect: "error", cache: "no-store" };
}

export function tooBigCharacter(size: number | null, maxBytes: number): string {
  const known = size === null ? "" : `${Math.ceil(size / BYTES_PER_MB)} MB, `;
  return `That character is ${known}more than this device loads (${maxBytes / BYTES_PER_MB} MB).`;
}

async function readHostedVrm(response: Awaited<ReturnType<VrmFetch>>, maxBytes: number): Promise<HostedVrm> {
  if (response.status === 404) return { kind: "missing" };
  if (response.status === 401 || response.status === 403) return { kind: "refused" };
  if (!response.ok) return { kind: "failed", status: response.status };
  const answer = await readAtMost(response, maxBytes);
  if (answer.kind === "tooBig") return answer;
  return { kind: "file", file: new File([answer.blob], HOSTED_VRM_FILE, { type: "model/gltf-binary" }) };
}

export async function fetchHostedVrm(
  config: RoomConfig,
  fetchImpl: VrmFetch,
  request: HostedVrmRequest = { path: config.vrmUrl, maxBytes: MAX_VRM_BYTES },
): Promise<HostedVrm> {
  return withinTime(FILE_TIMEOUT_MS, request.stops ?? [], async (signal, giveUp) => {
    const hosted = await readHostedVrm(await fetchImpl(request.path, { ...keyedInit(config), signal }), request.maxBytes);
    if (hosted.kind !== "file") giveUp();
    return hosted;
  });
}

export interface ListedCharacter {
  id: string;
  name: string;
  size: number;
  file: string | null;
}

export interface SkippedCharacter {
  name: string;
  size: number;
}

export interface CharacterList {
  characters: ListedCharacter[];
  skipped: SkippedCharacter[];
  manifest: unknown;
}

export type HostedList = { kind: "list"; list: CharacterList } | { kind: "missing" } | { kind: "refused" } | { kind: "failed"; status: number };

export type ListFetch = (url: string, init: { headers: Record<string, string>; redirect: RequestRedirect; cache: RequestCache }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

function cleanName(value: unknown): string {
  if (typeof value !== "string") return "";
  return [...stripHiddenFormatting(value).trim()].slice(0, MAX_CHARACTER_NAME).join("");
}

function cleanSize(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function cleanFileName(value: unknown): string | null {
  if (typeof value !== "string" || value.includes("/") || unsafePathReason(value) !== null) return null;
  return value;
}

function manifestOf(raw: unknown): unknown {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  return (raw as Raw).manifest ?? null;
}

function entriesOf(raw: unknown, key: string): unknown[] {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return [];
  const value = (raw as Raw)[key];
  return Array.isArray(value) ? value.slice(0, MAX_LISTED_CHARACTERS) : [];
}

export function parseCharacterList(raw: unknown): CharacterList {
  const characters: ListedCharacter[] = [];
  const seen = new Set<string>();
  for (const entry of entriesOf(raw, "characters")) {
    const fields = (entry ?? {}) as Raw;
    const id = typeof fields.id === "string" ? fields.id : "";
    const name = cleanName(fields.name);
    const size = cleanSize(fields.size);
    if (!CHARACTER_ID.test(id) || seen.has(id) || !name || size === null) continue;
    seen.add(id);
    characters.push({ id, name, size, file: cleanFileName(fields.file) });
  }
  const skipped: SkippedCharacter[] = [];
  for (const entry of entriesOf(raw, "skipped")) {
    const fields = (entry ?? {}) as Raw;
    const name = cleanName(fields.name);
    const size = cleanSize(fields.size);
    if (name && size !== null) skipped.push({ name, size });
  }
  return { characters, skipped, manifest: manifestOf(raw) };
}

export async function fetchCharacterList(config: RoomConfig, fetchImpl: ListFetch): Promise<HostedList> {
  const response = await fetchImpl(HOSTED_CHARACTERS_PATH, keyedInit(config));
  if (response.status === 404) return { kind: "missing" };
  if (response.status === 401 || response.status === 403) return { kind: "refused" };
  if (!response.ok) return { kind: "failed", status: response.status };
  return { kind: "list", list: parseCharacterList(await response.json()) };
}

export function characterPath(id: string): string {
  if (!CHARACTER_ID.test(id)) throw new Error("That is not a character id from this Arty.");
  return `${HOSTED_CHARACTERS_PATH}/${id}`;
}
