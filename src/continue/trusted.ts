import type { KeyValueStore } from "../config";
import { isWebOrigin } from "./handover";

export const TRUSTED_KEY = "artybox.continue-origins";
export const MAX_TRUSTED_ORIGINS = 20;

function parseList(text: string | null): unknown[] {
  try {
    const parsed: unknown = JSON.parse(text ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function trustedOrigins(store: KeyValueStore): string[] {
  return parseList(store.getItem(TRUSTED_KEY)).filter((entry): entry is string => typeof entry === "string" && isWebOrigin(entry));
}

function save(store: KeyValueStore, origins: string[]): void {
  if (origins.length === 0) store.removeItem(TRUSTED_KEY);
  else store.setItem(TRUSTED_KEY, JSON.stringify(origins.slice(-MAX_TRUSTED_ORIGINS)));
}

export function trustOrigin(store: KeyValueStore, origin: string): void {
  save(store, [...trustedOrigins(store).filter((entry) => entry !== origin), origin]);
}

export function forgetOrigin(store: KeyValueStore, origin: string): void {
  save(store, trustedOrigins(store).filter((entry) => entry !== origin));
}
