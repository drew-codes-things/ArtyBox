import type { RoomConfig } from "../config";
import { fetchHostedVrm, keyedInit, type HostedVrm } from "../hosted";
import { plainText } from "./folder";
import { ADDON_LIMITS, FILE_TYPES, ID_PATTERN, fileKindProblem, pathKey, unsafePathReason } from "./format";
import type { AddonAnimation, AddonItem } from "./library";
import { AddonFormatError, DEFAULT_ATTACH, noteSkipped, parseManifest, type ItemAttach, type ManifestItem, type SkippedEntry } from "./manifest";

export const SERVER_LIBRARY_PATH = "/v1/artybox/addons";
export const OWN_PAGE_HEADER = "X-ArtyBox-Own-Page";
export const SERVER_LIST_TIMEOUT_MS = 10000;

const OWN_PAGE = "1";
const BYTES_PER_MB = 1024 * 1024;
const MAX_CREDIT_LENGTH = 120;
const MAX_REASON_LENGTH = 200;
const REFUSED_STATUSES: readonly number[] = [401, 403];
const UNOFFERED_STATUSES: readonly number[] = [404, 405, 410, 501];
const FIRST_GOOD_STATUS = 200;
const LAST_GOOD_STATUS = 299;
const WHITE_SPACE = /\s+/g;
const UNNAMED = "A file without a name";

export type ServerFetch = (url: string, init: RequestInit) => Promise<Response>;
export type ServedKind = "animation" | "item";
type Raw = Record<string, unknown>;

export interface ServerOffer {
  animations: AddonAnimation[];
  items: AddonItem[];
  skipped: SkippedEntry[];
}

export type ServerAnswer = { kind: "offer"; offer: ServerOffer } | { kind: "unavailable" } | { kind: "refused" } | { kind: "failed"; status: number } | { kind: "silent" };

export class ServerFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ServerFileError";
  }
}

export class DownloadStoppedError extends Error {
  constructor() {
    super("The download was stopped.");
    this.name = "DownloadStoppedError";
  }
}

const browserFetch: ServerFetch = (url, init) => fetch(url, init);

function fieldsOf(raw: unknown): Raw {
  return raw !== null && typeof raw === "object" && !Array.isArray(raw) ? (raw as Raw) : {};
}

function listOf(raw: unknown): unknown[] {
  return Array.isArray(raw) ? raw.slice(0, ADDON_LIMITS.maxFilesScanned) : [];
}

function shownText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  return [...plainText(value.replace(WHITE_SPACE, " ")).trim()].slice(0, maxLength).join("");
}

function creditOf(entry: Raw): string {
  const licence = shownText(entry.licence, MAX_CREDIT_LENGTH) || "not given";
  const author = shownText(entry.author, MAX_CREDIT_LENGTH);
  return author ? `Licence: ${licence}, by ${author}` : `Licence: ${licence}`;
}

function tooBigReason(kind: ServedKind, size: number): string {
  return `It is ${Math.ceil(size / BYTES_PER_MB)} MB, and this page loads at most ${FILE_TYPES[kind].maxBytes / BYTES_PER_MB} MB.`;
}

function isServedKind(kind: unknown): kind is ServedKind {
  return kind === "animation" || kind === "item";
}

interface ListedFile {
  id: string;
  kind: ServedKind;
  path: string;
  size: number;
}

function readListedFile({ id, kind, file, size: rawSize }: Raw, taken: ReadonlySet<string>): ListedFile | string {
  if (typeof id !== "string" || !ID_PATTERN.test(id)) return "The server gave it an id ArtyBox cannot use.";
  if (taken.has(id)) return `Its id ${id} is used twice.`;
  if (!isServedKind(kind)) return "ArtyBox does not know this kind of add-on.";
  const unsafe = unsafePathReason(file);
  if (unsafe !== null) return unsafe;
  const path = file as string;
  const size = typeof rawSize === "number" ? rawSize : 0;
  return fileKindProblem(kind, path) ?? (size > FILE_TYPES[kind].maxBytes ? tooBigReason(kind, size) : { id, kind, path, size });
}

function readPlacements(manifest: unknown, skipped: SkippedEntry[]): ManifestItem[] {
  if (manifest === null || manifest === undefined) return [];
  try {
    return parseManifest(manifest).items;
  } catch (error) {
    if (!(error instanceof AddonFormatError)) throw error;
    noteSkipped(skipped, { kind: "manifest", label: "The manifest on the server", reason: error.message });
    return [];
  }
}

function attachFor(id: string, file: string, placements: ManifestItem[]): ItemAttach {
  const placed = placements.find((item) => pathKey(item.file) === pathKey(file)) ?? placements.find((item) => item.id === id);
  return placed?.attach ?? DEFAULT_ATTACH;
}

export type ServedDownload = (id: string, kind: ServedKind) => Promise<Blob>;

export function parseServerOffer(raw: unknown, download: ServedDownload): ServerOffer | null {
  const { addons, skipped: left, manifest } = fieldsOf(raw);
  if (!Array.isArray(addons)) return null;
  const offer: ServerOffer = { animations: [], items: [], skipped: [] };
  const placements = readPlacements(manifest, offer.skipped);
  const taken = new Set<string>();
  const overflowing = new Set<ServedKind>();
  for (const entry of listOf(addons).map(fieldsOf)) {
    const label = shownText(entry.name, ADDON_LIMITS.maxNameLength) || shownText(entry.id, ADDON_LIMITS.maxNameLength) || UNNAMED;
    const listed = readListedFile(entry, taken);
    if (typeof listed === "string") {
      noteSkipped(offer.skipped, { kind: isServedKind(entry.kind) ? entry.kind : "file", label, reason: listed });
      continue;
    }
    const { id, kind, path, size } = listed;
    const sameKind = kind === "item" ? offer.items : offer.animations;
    if (sameKind.length >= ADDON_LIMITS.maxEntriesPerKind) {
      if (!overflowing.has(kind)) noteSkipped(offer.skipped, { kind, label, reason: `More than ${ADDON_LIMITS.maxEntriesPerKind} ${kind} files, the rest were ignored.` });
      overflowing.add(kind);
      continue;
    }
    taken.add(id);
    const served = { id, name: label, credit: creditOf(entry), file: { path, size, blob: () => download(id, kind) } };
    if (kind === "item") offer.items.push({ ...served, thumbnail: null, attach: attachFor(id, path, placements) });
    else offer.animations.push(served);
  }
  for (const entry of listOf(left).map(fieldsOf)) {
    noteSkipped(offer.skipped, {
      kind: "file",
      label: shownText(entry.name, ADDON_LIMITS.maxPathLength) || UNNAMED,
      reason: shownText(entry.reason, MAX_REASON_LENGTH) || "The server gave no reason.",
    });
  }
  return offer;
}

async function whileWanted<Answer>(stops: readonly AbortSignal[], work: (signal: AbortSignal, giveUp: () => void) => Promise<Answer>): Promise<Answer> {
  const request = new AbortController();
  const giveUp = (): void => request.abort();
  for (const stop of stops) {
    if (stop.aborted) giveUp();
    stop.addEventListener("abort", giveUp);
  }
  try {
    return await work(request.signal, giveUp);
  } finally {
    for (const stop of stops) stop.removeEventListener("abort", giveUp);
  }
}

function initFor(config: RoomConfig, signal: AbortSignal): RequestInit {
  const init = keyedInit(config);
  return { ...init, headers: { ...init.headers, [OWN_PAGE_HEADER]: OWN_PAGE }, signal };
}

function fileProblem(kind: ServedKind, answer: Exclude<HostedVrm, { kind: "file" }>): string {
  if (answer.kind === "missing") return "The server no longer has this file.";
  if (answer.kind === "refused") return "The server did not accept the key.";
  return answer.kind === "tooBig" ? tooBigReason(kind, answer.size) : `The server answered HTTP ${answer.status}.`;
}

async function downloadFile(config: RoomConfig, id: string, kind: ServedKind, stop: AbortSignal, fetchImpl: ServerFetch): Promise<Blob> {
  return whileWanted([stop], async (signal, giveUp) => {
    let answer: HostedVrm;
    try {
      const path = `${config.baseUrl}${SERVER_LIBRARY_PATH}/${id}`;
      answer = await fetchHostedVrm(config, (url) => fetchImpl(url, initFor(config, signal)), { path, maxBytes: FILE_TYPES[kind].maxBytes });
    } catch {
      throw stop.aborted ? new DownloadStoppedError() : new ServerFileError("The connection to the server was lost.");
    }
    if (answer.kind === "file") return answer.file;
    giveUp();
    throw new ServerFileError(fileProblem(kind, answer));
  });
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

type ListReply = { status: number; text: string } | null;

async function askForList(config: RoomConfig, stop: AbortSignal, fetchImpl: ServerFetch): Promise<ListReply> {
  const late = new AbortController();
  const timeout = setTimeout(() => late.abort(), SERVER_LIST_TIMEOUT_MS);
  try {
    return await whileWanted([late.signal, stop], async (signal, giveUp) => {
      const response = await fetchImpl(config.baseUrl + SERVER_LIBRARY_PATH, initFor(config, signal));
      if (response.ok) return { status: response.status, text: await response.text() };
      giveUp();
      return { status: response.status, text: "" };
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchServerOffer(config: RoomConfig, stopDownload: () => AbortSignal, stopList: AbortSignal, fetchImpl = browserFetch): Promise<ServerAnswer> {
  const reply = await askForList(config, stopList, fetchImpl);
  if (reply === null) return { kind: "silent" };
  const { status, text } = reply;
  if (UNOFFERED_STATUSES.includes(status)) return { kind: "unavailable" };
  if (REFUSED_STATUSES.includes(status)) return { kind: "refused" };
  if (status < FIRST_GOOD_STATUS || status > LAST_GOOD_STATUS) return { kind: "failed", status };
  const offer = parseServerOffer(parseJson(text), (id, kind) => downloadFile(config, id, kind, stopDownload(), fetchImpl));
  return offer ? { kind: "offer", offer } : { kind: "unavailable" };
}
