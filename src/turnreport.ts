import { HELD_BODY_HEADER } from "./brain";
import type { RoomConfig } from "./config";
import { keyedInit } from "./hosted";

export const MAX_HEARD_CHARS = 8000;

export function turnStopPath(turnId: string): string {
  return `/v1/chat/turns/${encodeURIComponent(turnId)}/stop`;
}

const UUID_BYTES = 16;
const VERSION_BYTE = 6;
const VARIANT_BYTE = 8;
const UUID_GROUPS = /^(.{8})(.{4})(.{4})(.{4})(.{12})$/;

export interface IdSource {
  randomUUID?: () => string;
  getRandomValues?: (bytes: Uint8Array) => unknown;
}

export function newTurnId(source: IdSource | undefined = globalThis.crypto as IdSource | undefined): string | null {
  if (source?.randomUUID) return source.randomUUID();
  if (!source?.getRandomValues) return null;
  const bytes = new Uint8Array(UUID_BYTES);
  source.getRandomValues(bytes);
  bytes[VERSION_BYTE] = (bytes[VERSION_BYTE] & 0x0f) | 0x40;
  bytes[VARIANT_BYTE] = (bytes[VARIANT_BYTE] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return hex.replace(UUID_GROUPS, "$1-$2-$3-$4-$5");
}

interface Turn {
  id: string;
  config: RoomConfig;
}

export class TurnReporter {
  private turn: Turn | null = null;

  constructor(
    private readonly newId: () => string | null = () => newTurnId(),
    private readonly fetchImpl: typeof fetch = (...args) => fetch(...args),
  ) {}

  tag(config: RoomConfig | null, wanted: boolean): RoomConfig | null {
    this.turn = null;
    if (!config || config.plain || !wanted) return config;
    const id = this.newId();
    if (!id) return config;
    this.turn = { id, config };
    return { ...config, turnId: id };
  }

  forget(): void {
    this.turn = null;
  }

  async reportTalkOver(heard: string): Promise<void> {
    const turn = this.turn;
    if (!turn) return;
    this.turn = null;
    const body = JSON.stringify({ heard: Array.from(heard).slice(0, MAX_HEARD_CHARS).join("") });
    const keyed = keyedInit(turn.config);
    const headers: Record<string, string> = { ...keyed.headers, "Content-Type": "application/json" };
    const heldId = turn.config.holdBody?.(body);
    if (heldId) headers[HELD_BODY_HEADER] = heldId;
    try {
      const response = await this.fetchImpl(turn.config.baseUrl + turnStopPath(turn.id), { ...keyed, method: "POST", headers, body });
      await response.body?.cancel();
    } catch {
      return;
    }
  }
}
