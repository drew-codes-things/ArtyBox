import type { RoomConfig } from "../config";
import { keyedInit } from "../hosted";

export const JOBS_PATH = "/v1/artybox/jobs";
export const JOB_STATES = ["running", "question", "approval", "done", "failed"] as const;
export const MAX_JOBS = 50;
export const MAX_ID_LENGTH = 64;
export const MAX_TITLE_LENGTH = 40;
export const UNTITLED = "Untitled job";
export const JOBS_TIMEOUT_MS = 5000;

export type JobState = (typeof JOB_STATES)[number];

export interface Job {
  id: string;
  title: string;
  state: JobState;
}

export type Feed = { kind: "jobs"; jobs: Job[] } | { kind: "absent" } | { kind: "failed" };

export type JobsFetch = (url: string, init: RequestInit) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const UNSUPPORTED_STATUSES: readonly number[] = [401, 403, 404, 405, 501];
const UNPRINTABLE = /[\p{Cc}\p{Cs}\u2028\u2029]+/gu;
const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]+/gu;

export function cleanTitle(value: unknown): string {
  if (typeof value !== "string") return UNTITLED;
  const plain = value.replace(UNPRINTABLE, " ").replace(INVISIBLE, "").replace(/\s+/g, " ").trim();
  if (!plain) return UNTITLED;
  const points = [...plain];
  return points.length > MAX_TITLE_LENGTH ? `${points.slice(0, MAX_TITLE_LENGTH - 1).join("").trimEnd()}\u2026` : plain;
}

function isState(value: unknown): value is JobState {
  return JOB_STATES.includes(value as JobState);
}

export function parseJobs(raw: unknown): Job[] | null {
  const list = (raw as { jobs?: unknown } | null)?.jobs;
  if (!Array.isArray(list)) return null;
  const jobs = new Map<string, Job>();
  for (const entry of list) {
    if (jobs.size >= MAX_JOBS) break;
    const { id, title, state } = (entry ?? {}) as { id?: unknown; title?: unknown; state?: unknown };
    if (typeof id !== "string" || !id || id.length > MAX_ID_LENGTH || jobs.has(id) || !isState(state)) continue;
    jobs.set(id, { id, title: cleanTitle(title), state });
  }
  return [...jobs.values()];
}

export async function fetchJobs(config: RoomConfig, fetchImpl: JobsFetch = (url, init) => fetch(url, init), stop?: AbortSignal): Promise<Feed> {
  const request = new AbortController();
  const abandon = (): void => request.abort();
  const timeout = setTimeout(abandon, JOBS_TIMEOUT_MS);
  stop?.addEventListener("abort", abandon);
  try {
    const response = await fetchImpl(config.baseUrl + JOBS_PATH, { ...keyedInit(config), signal: request.signal });
    if (!response.ok) return UNSUPPORTED_STATUSES.includes(response.status) ? { kind: "absent" } : { kind: "failed" };
    const jobs = parseJobs(await response.json());
    return jobs ? { kind: "jobs", jobs } : { kind: "failed" };
  } catch {
    return { kind: "failed" };
  } finally {
    clearTimeout(timeout);
    stop?.removeEventListener("abort", abandon);
  }
}
