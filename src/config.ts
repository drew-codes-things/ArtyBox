import type { AppName } from "./appname";

export interface RoomConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  vrmUrl: string;
  plain?: boolean;
  listsArty?: boolean;
  accessHeaders?: Record<string, string>;
  holdBody?: (body: string) => string;
  via?: AppName;
  turnId?: string;
  toolsOff?: boolean;
  unremembered?: boolean;
  outfitIds?: readonly string[];
  moves?: boolean;
}

export const DEFAULT_VRM_URL = `${import.meta.env.BASE_URL}avatars/default.vrm`;
export const PLACEHOLDER_VRM_URL = `${import.meta.env.BASE_URL}avatars/placeholder.vrm`;
export const DEFAULT_MODEL = "arty";
export const LOCAL_CONFIG_PATH = "/config.local.json";

export function fallbackVrmUrls(vrmUrl: string): string[] {
  return vrmUrl === DEFAULT_VRM_URL ? [PLACEHOLDER_VRM_URL] : [];
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export class MissingBaseUrlError extends ConfigError {
  constructor() {
    super("No brain address yet. Use the Connection button to enter one.");
    this.name = "MissingBaseUrlError";
  }
}

export const STORED_BASE_URL_KEY = "artybox.base-url";
export const STORED_API_KEY_KEY = "artybox.api-key";
const LOOPBACK_HOST = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/;

type RawConfig = Record<string, unknown>;

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function text(raw: RawConfig, key: string): string {
  const value = raw[key];
  return typeof value === "string" ? value.trim() : "";
}

export function cleanBaseUrl(typed: string): string {
  return typed.trim().replace(/\/+$/, "").replace(/\/v1$/, "").replace(/\/+$/, "");
}

export function parseConfig(raw: RawConfig): RoomConfig {
  const baseUrl = cleanBaseUrl(text(raw, "baseUrl"));
  if (!baseUrl) throw new MissingBaseUrlError();
  if (!/^https?:\/\//.test(baseUrl)) throw new ConfigError(`baseUrl must start with http:// or https://, got "${baseUrl}"`);
  return {
    baseUrl,
    apiKey: text(raw, "apiKey"),
    model: text(raw, "model") || DEFAULT_MODEL,
    vrmUrl: text(raw, "vrmUrl") || DEFAULT_VRM_URL,
  };
}

export function configFromEnv(env: Record<string, unknown>): RawConfig {
  return {
    baseUrl: env.VITE_ARTY_BASE_URL,
    model: env.VITE_ARTY_MODEL,
    vrmUrl: env.VITE_ARTY_VRM_URL,
  };
}

export interface StoredConnection {
  baseUrl: string;
  apiKey: string;
}

export function readStoredConnection(persistent: KeyValueStore, session: KeyValueStore): RawConfig {
  return { baseUrl: persistent.getItem(STORED_BASE_URL_KEY) ?? "", apiKey: session.getItem(STORED_API_KEY_KEY) ?? "" };
}

export function saveConnection(persistent: KeyValueStore, session: KeyValueStore, connection: StoredConnection): void {
  persistent.setItem(STORED_BASE_URL_KEY, cleanBaseUrl(connection.baseUrl));
  session.setItem(STORED_API_KEY_KEY, connection.apiKey);
}

export function insecureKeyWarning(config: RoomConfig): string | null {
  if (!config.apiKey || !config.baseUrl.startsWith("http://")) return null;
  const host = new URL(config.baseUrl).hostname;
  if (LOOPBACK_HOST.test(host)) return null;
  return `The key is sent over plain http to ${host}. Use https unless this is a trusted network.`;
}

export type FetchLike = (input: string) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  headers?: { get(name: string): string | null };
}>;

async function readLocalFile(fetchImpl: FetchLike): Promise<RawConfig> {
  let response;
  try {
    response = await fetchImpl(LOCAL_CONFIG_PATH);
  } catch (error) {
    throw new ConfigError(`could not read ${LOCAL_CONFIG_PATH}: ${(error as Error).message}`);
  }
  if (response.status === 404) return {};
  if (!response.ok) throw new ConfigError(`${LOCAL_CONFIG_PATH} answered HTTP ${response.status}`);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    if ((response.headers?.get("content-type") ?? "").includes("json")) throw new ConfigError(`${LOCAL_CONFIG_PATH} is not valid JSON`);
    return {};
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) throw new ConfigError(`${LOCAL_CONFIG_PATH} must hold a JSON object`);
  return body as RawConfig;
}

export async function loadConfig(env: Record<string, unknown>, fetchImpl: FetchLike, stored: RawConfig = {}): Promise<RoomConfig> {
  const fromFile = await readLocalFile(fetchImpl);
  const fromEnv = configFromEnv(env);
  const merged: RawConfig = {};
  for (const key of ["baseUrl", "apiKey", "model", "vrmUrl"]) {
    merged[key] = text(fromFile, key) || text(stored, key) || text(fromEnv, key);
  }
  return parseConfig(merged);
}
