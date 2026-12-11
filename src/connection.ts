import { STORED_API_KEY_KEY, STORED_BASE_URL_KEY, type KeyValueStore, type RoomConfig } from "./config";

export const REFUSED_STATUSES: readonly number[] = [401, 403];

export function needsKeyPrompt(config: RoomConfig, persistent: KeyValueStore, session: KeyValueStore): boolean {
  if (config.apiKey !== "") return false;
  if (session.getItem(STORED_API_KEY_KEY) !== null) return false;
  return persistent.getItem(STORED_BASE_URL_KEY) === config.baseUrl;
}

export function forgetKey(session: KeyValueStore): void {
  session.removeItem(STORED_API_KEY_KEY);
}

export function forgetConnection(persistent: KeyValueStore, session: KeyValueStore): void {
  persistent.removeItem(STORED_BASE_URL_KEY);
  session.removeItem(STORED_API_KEY_KEY);
}

export function saveKey(session: KeyValueStore, apiKey: string): void {
  session.setItem(STORED_API_KEY_KEY, apiKey);
}

export function isKeyRefusal(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && REFUSED_STATUSES.includes(status);
}

function originOf(address: string): string | null {
  try {
    return new URL(address).origin;
  } catch {
    return null;
  }
}

export function keyToKeepWhenAddressChanges(previousBaseUrl: string, nextBaseUrl: string, sessionKey: string | null): string {
  if (sessionKey === null) return "";
  const previousOrigin = originOf(previousBaseUrl);
  if (previousOrigin === null) return "";
  return previousOrigin === originOf(nextBaseUrl) ? sessionKey : "";
}
