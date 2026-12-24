import type { RoomConfig } from "../config";
import { HELD_BODY_HEADER, keyedInit } from "../hosted";

export const MEMORY_PATH = "/v1/artybox/memory";
export const FACTS_PATH = `${MEMORY_PATH}/facts`;
export const UNDO_PATH = `${MEMORY_PATH}/undo`;
export const MEMORY_TIMEOUT_MS = 10000;
export const MAX_FACTS = 1000;
export const MAX_FACT_ID_LENGTH = 128;
export const MAX_VERSION_LENGTH = 128;
export const MAX_TEXT_LENGTH = 2000;
export const MAX_DRAFT_LENGTH = 10 * MAX_TEXT_LENGTH;
export const MAX_UNDO_LENGTH = 200;
export const VERSION_HEADER = "If-Match";
export const APP_HEADER = "X-Arty-Via";

const OWNER_SESSION = "owner";
const REFUSED_STATUSES: readonly number[] = [401, 403];
const GONE_STATUSES: readonly number[] = [404, 410];
const UNOFFERED_STATUSES: readonly number[] = [405, 501];
const CONFLICT_STATUSES: readonly number[] = [409, 412];
const ALREADY_SAVED = 409;
const FACT_ID = /^[A-Za-z0-9_-]+$/;
const VERSION = /^[A-Za-z0-9._-]+$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_AND_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const LINE_ENDS = /\r\n?|[\u2028\u2029]/g;
const MISLEADING = /[\p{Cs}\u0000-\u0008\u000B-\u001F\u007F-\u009F\u061C\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/gu;
const SPACE_RUNS = /\s+/g;
const LINE_BREAK = /[\n\t]/;
const UNSEEN = /[\s\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]+/gu;

export interface MemoryOffer {
  isOwners: boolean;
  canEdit: boolean;
  canForget: boolean;
}

export interface Fact {
  id: string;
  version: string | null;
  text: string;
  entity: string | null;
  learnedAt: string | null;
  source: string | null;
}

export interface FactList {
  facts: Fact[];
  listedIds: ReadonlySet<string>;
  unreadable: number;
  isCut: boolean;
}

export type Trouble = { kind: "refused" } | { kind: "absent" } | { kind: "failed"; status: number } | { kind: "silent" };
export type OfferAnswer = { kind: "offer"; offer: MemoryOffer } | Trouble;
export type FactsAnswer = { kind: "facts"; list: FactList } | Trouble;
export type ChangeAnswer =
  | { kind: "changed"; undo: string | null }
  | { kind: "refused" }
  | { kind: "gone" }
  | { kind: "unoffered" }
  | { kind: "conflict" }
  | { kind: "doubled" }
  | { kind: "failed"; status: number }
  | { kind: "silent" };

export type MemoryChange = { kind: "edit"; id: string; version: string; text: string } | { kind: "forget"; id: string; version: string } | { kind: "undo"; undo: string };

export type MemoryFetch = (url: string, init: RequestInit) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

interface Question {
  method: string;
  path: string;
  body?: object;
  version?: string;
}

type Reply = { kind: "answer"; body: unknown } | { kind: "failed"; status: number } | { kind: "silent" };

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

export function readableText(value: unknown): string {
  if (typeof value !== "string") return "";
  const text = value.replace(LINE_ENDS, "\n").replace(MISLEADING, "").trim();
  return text.replace(UNSEEN, "") ? text : "";
}

export function onOneLine(text: string): string {
  return text.replace(SPACE_RUNS, (run) => (LINE_BREAK.test(run) ? " " : run));
}

export function hasSameWords(one: string, other: string): boolean {
  const [first, second] = [one, other].map((text) => onOneLine(text).normalize());
  return first === second;
}

function readableVersion(value: unknown): string | null {
  return typeof value === "string" && value.length <= MAX_VERSION_LENGTH && VERSION.test(value) ? value : null;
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
  const listedIds = new Set<string>();
  const read = entries.slice(0, MAX_FACTS);
  for (const entry of read) {
    const { id, version, text: rawText, entity, learned_at: learnedAt, source } = fieldsOf(entry);
    const text = readableText(rawText);
    if (typeof id === "string") listedIds.add(id);
    if (typeof id !== "string" || id.length > MAX_FACT_ID_LENGTH || !FACT_ID.test(id) || facts.has(id) || !text) continue;
    facts.set(id, { id, version: readableVersion(version), text, entity: onOneLine(readableText(entity)) || null, learnedAt: readableDate(learnedAt), source: readableText(source) || null });
  }
  return { facts: [...facts.values()], listedIds, unreadable: read.length - facts.size, isCut: entries.length > MAX_FACTS };
}

function parseUndo(raw: unknown): string | null {
  const { undo } = fieldsOf(raw);
  return typeof undo === "string" && undo !== "" && undo.length <= MAX_UNDO_LENGTH ? undo : null;
}

function initFor(config: RoomConfig, { method, body, version }: Question, signal: AbortSignal): RequestInit {
  const init = keyedInit(config);
  const headers = { ...init.headers };
  if (config.via) headers[APP_HEADER] = config.via;
  if (version) headers[VERSION_HEADER] = `"${version}"`;
  if (!body) return { ...init, headers, method, signal };
  const sent = JSON.stringify(body);
  headers["Content-Type"] = "application/json";
  const heldId = config.holdBody?.(sent);
  if (heldId) headers[HELD_BODY_HEADER] = heldId;
  return { ...init, headers, method, body: sent, signal };
}

async function ask(config: RoomConfig, question: Question, fetchImpl: MemoryFetch, stop?: AbortSignal): Promise<Reply> {
  const request = new AbortController();
  const abandon = (): void => request.abort();
  const timeout = setTimeout(abandon, MEMORY_TIMEOUT_MS);
  stop?.addEventListener("abort", abandon);
  try {
    const response = await fetchImpl(config.baseUrl + question.path, initFor(config, question, request.signal));
    if (response.ok) return { kind: "answer", body: parsed(await response.text()) };
    abandon();
    return { kind: "failed", status: response.status };
  } catch {
    return { kind: "silent" };
  } finally {
    clearTimeout(timeout);
    stop?.removeEventListener("abort", abandon);
  }
}

function readTrouble(reply: Exclude<Reply, { kind: "answer" }>): Trouble {
  if (reply.kind === "silent") return reply;
  if (REFUSED_STATUSES.includes(reply.status)) return { kind: "refused" };
  return GONE_STATUSES.includes(reply.status) || UNOFFERED_STATUSES.includes(reply.status) ? { kind: "absent" } : reply;
}

export async function fetchOffer(config: RoomConfig, stop?: AbortSignal, fetchImpl = browserFetch): Promise<OfferAnswer> {
  const reply = await ask(config, { method: "GET", path: MEMORY_PATH }, fetchImpl, stop);
  if (reply.kind !== "answer") return readTrouble(reply);
  const offer = parseOffer(reply.body);
  return offer ? { kind: "offer", offer } : { kind: "absent" };
}

export async function fetchFacts(config: RoomConfig, stop?: AbortSignal, fetchImpl = browserFetch): Promise<FactsAnswer> {
  const reply = await ask(config, { method: "GET", path: FACTS_PATH }, fetchImpl, stop);
  if (reply.kind !== "answer") return readTrouble(reply);
  const list = parseFacts(reply.body);
  return list ? { kind: "facts", list } : { kind: "absent" };
}

function questionFor(change: MemoryChange): Question {
  if (change.kind === "undo") return { method: "POST", path: UNDO_PATH, body: { undo: change.undo } };
  const { id, version } = change;
  const path = `${FACTS_PATH}/${id}`;
  return change.kind === "edit" ? { method: "PATCH", path, version, body: { text: change.text } } : { method: "DELETE", path, version };
}

export async function sendChange(config: RoomConfig, change: MemoryChange, fetchImpl = browserFetch): Promise<ChangeAnswer> {
  const reply = await ask(config, questionFor(change), fetchImpl);
  if (reply.kind === "answer") return { kind: "changed", undo: parseUndo(reply.body) };
  if (reply.kind === "silent") return reply;
  if (REFUSED_STATUSES.includes(reply.status)) return { kind: "refused" };
  if (GONE_STATUSES.includes(reply.status)) return { kind: "gone" };
  if (UNOFFERED_STATUSES.includes(reply.status)) return { kind: "unoffered" };
  if (change.kind === "edit" && reply.status === ALREADY_SAVED) return { kind: "doubled" };
  return CONFLICT_STATUSES.includes(reply.status) ? { kind: "conflict" } : reply;
}
