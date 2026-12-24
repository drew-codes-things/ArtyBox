import type { RoomConfig } from "../config";
import { HELD_BODY_HEADER, keyedInit } from "../hosted";

export const MEMORY_PATH = "/v1/artybox/memory";
export const FACTS_PATH = `${MEMORY_PATH}/facts`;
export const UNDO_PATH = `${MEMORY_PATH}/undo`;
export const MEMORY_TIMEOUT_MS = 10000;
export const MAX_FACTS = 1000;
export const MAX_FACT_ID_LENGTH = 128;
export const MAX_UNDO_LENGTH = 200;

const OWNER_SESSION = "owner";
const REFUSED_STATUSES: readonly number[] = [401, 403];
const ABSENT_STATUSES: readonly number[] = [404, 405, 501];
const FACT_ID = /^[A-Za-z0-9_-]+$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_AND_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const LINE_ENDS = /\r\n?|[\u2028\u2029]/g;
const MISLEADING = /[\p{Cs}\u0000-\u0008\u000B-\u001F\u007F-\u009F\u061C\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/gu;
const UNSEEN = /[\s\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]+/gu;

export interface MemoryOffer {
  isOwners: boolean;
  canEdit: boolean;
  canForget: boolean;
}

export interface Fact {
  id: string;
  text: string;
  learnedAt: string | null;
  source: string | null;
}

export interface FactList {
  facts: Fact[];
  unreadable: number;
  isCut: boolean;
}

export type Trouble = { kind: "refused" } | { kind: "absent" } | { kind: "failed"; status: number } | { kind: "silent" };
export type OfferAnswer = { kind: "offer"; offer: MemoryOffer } | Trouble;
export type FactsAnswer = { kind: "facts"; list: FactList } | Trouble;
export type ChangeAnswer = { kind: "changed"; undo: string | null } | Trouble;

export type MemoryChange = { kind: "edit"; id: string; text: string } | { kind: "forget"; id: string } | { kind: "undo"; undo: string };

export type MemoryFetch = (url: string, init: RequestInit) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

interface Question {
  method: string;
  path: string;
  body?: object;
}

type Raw = Record<string, unknown>;

const browserFetch: MemoryFetch = (url, init) => fetch(url, init);

function fieldsOf(raw: unknown): Raw {
  return raw !== null && typeof raw === "object" && !Array.isArray(raw) ? (raw as Raw) : {};
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function readableText(value: unknown): string {
  if (typeof value !== "string") return "";
  const text = value.replace(LINE_ENDS, "\n").replace(MISLEADING, "").trim();
  return text.replace(UNSEEN, "") ? text : "";
}

function readableDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const isDate = DATE_ONLY.test(value) || DATE_AND_TIME.test(value);
  return isDate && !Number.isNaN(Date.parse(value)) ? value : null;
}

export function describeDate(learnedAt: string): string {
  const timeZone = DATE_ONLY.test(learnedAt) ? "UTC" : undefined;
  return new Date(learnedAt).toLocaleDateString(undefined, { dateStyle: "long", timeZone });
}

export function parseOffer(raw: unknown): MemoryOffer | null {
  const { session, can } = fieldsOf(raw);
  if (typeof session !== "string" || !Array.isArray(can)) return null;
  return { isOwners: session === OWNER_SESSION, canEdit: can.includes("edit"), canForget: can.includes("forget") };
}

export function parseFacts(raw: unknown): FactList | null {
  const { facts: entries } = fieldsOf(raw);
  if (!Array.isArray(entries)) return null;
  const facts = new Map<string, Fact>();
  const read = entries.slice(0, MAX_FACTS);
  for (const entry of read) {
    const { id, text: rawText, learned_at: learnedAt, source } = fieldsOf(entry);
    const text = readableText(rawText);
    if (typeof id !== "string" || id.length > MAX_FACT_ID_LENGTH || !FACT_ID.test(id) || facts.has(id) || !text) continue;
    facts.set(id, { id, text, learnedAt: readableDate(learnedAt), source: readableText(source) || null });
  }
  return { facts: [...facts.values()], unreadable: read.length - facts.size, isCut: entries.length > MAX_FACTS };
}

function parseUndo(raw: unknown): string | null {
  const { undo } = fieldsOf(raw);
  return typeof undo === "string" && undo !== "" && undo.length <= MAX_UNDO_LENGTH ? undo : null;
}

function bodyOf(config: RoomConfig, body?: object): RequestInit {
  if (!body) return {};
  const sent = JSON.stringify(body);
  const headers: Record<string, string> = { ...keyedInit(config).headers, "Content-Type": "application/json" };
  const heldId = config.holdBody?.(sent);
  if (heldId) headers[HELD_BODY_HEADER] = heldId;
  return { headers, body: sent };
}

async function ask(config: RoomConfig, { method, path, body }: Question, fetchImpl: MemoryFetch, stop?: AbortSignal): Promise<{ kind: "answer"; body: unknown } | Trouble> {
  const request = new AbortController();
  const abandon = (): void => request.abort();
  const timeout = setTimeout(abandon, MEMORY_TIMEOUT_MS);
  stop?.addEventListener("abort", abandon);
  try {
    const response = await fetchImpl(config.baseUrl + path, { ...keyedInit(config), ...bodyOf(config, body), method, signal: request.signal });
    if (response.ok) return { kind: "answer", body: parsed(await response.text()) };
    abandon();
    if (REFUSED_STATUSES.includes(response.status)) return { kind: "refused" };
    if (ABSENT_STATUSES.includes(response.status)) return { kind: "absent" };
    return { kind: "failed", status: response.status };
  } catch {
    return { kind: "silent" };
  } finally {
    clearTimeout(timeout);
    stop?.removeEventListener("abort", abandon);
  }
}

export async function fetchOffer(config: RoomConfig, stop?: AbortSignal, fetchImpl = browserFetch): Promise<OfferAnswer> {
  const answer = await ask(config, { method: "GET", path: MEMORY_PATH }, fetchImpl, stop);
  if (answer.kind !== "answer") return answer;
  const offer = parseOffer(answer.body);
  return offer ? { kind: "offer", offer } : { kind: "absent" };
}

export async function fetchFacts(config: RoomConfig, stop?: AbortSignal, fetchImpl = browserFetch): Promise<FactsAnswer> {
  const answer = await ask(config, { method: "GET", path: FACTS_PATH }, fetchImpl, stop);
  if (answer.kind !== "answer") return answer;
  const list = parseFacts(answer.body);
  return list ? { kind: "facts", list } : { kind: "absent" };
}

function questionFor(change: MemoryChange): Question {
  if (change.kind === "undo") return { method: "POST", path: UNDO_PATH, body: { undo: change.undo } };
  const path = `${FACTS_PATH}/${change.id}`;
  return change.kind === "edit" ? { method: "PATCH", path, body: { text: change.text } } : { method: "DELETE", path };
}

export async function sendChange(config: RoomConfig, change: MemoryChange, fetchImpl = browserFetch): Promise<ChangeAnswer> {
  const answer = await ask(config, questionFor(change), fetchImpl);
  return answer.kind === "answer" ? { kind: "changed", undo: parseUndo(answer.body) } : answer;
}
