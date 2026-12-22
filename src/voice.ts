import { HELD_BODY_HEADER } from "./brain";
import type { RoomConfig } from "./config";
import { keyedInit } from "./hosted";

export const SPEECH_PATH = "/v1/speech";
export const VOICE_TIMEOUT_MS = 15000;
export const MAX_SENTENCE_AUDIO_BYTES = 4 * 1024 * 1024;

const ABSENT_STATUSES: readonly number[] = [404, 405, 501];
const OTHER_LANGUAGE_STATUS = 422;
const CONTENT_LENGTH = "Content-Length";

export type VoiceAnswer = { kind: "audio"; audio: ArrayBuffer } | { kind: "language" } | { kind: "absent" } | { kind: "failed" };
export type VoiceFetch = (text: string, signal: AbortSignal) => Promise<VoiceAnswer>;

export function speechRequest(config: RoomConfig, text: string, signal: AbortSignal): [string, RequestInit] {
  const keyed = keyedInit(config);
  const headers: Record<string, string> = { ...keyed.headers, "Content-Type": "application/json", Accept: "audio/wav" };
  const body = JSON.stringify({ text });
  const heldId = config.holdBody?.(body);
  if (heldId) headers[HELD_BODY_HEADER] = heldId;
  return [config.baseUrl + SPEECH_PATH, { ...keyed, method: "POST", headers, body, signal }];
}

function withTimeout(signal: AbortSignal, timeoutMs: number): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController();
  const abort = (): void => controller.abort();
  if (signal.aborted) abort();
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, timeoutMs);
  return {
    signal: controller.signal,
    done: () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    },
  };
}

function announcedTooBig(response: Response): boolean {
  const announced = response.headers.get(CONTENT_LENGTH);
  return announced !== null && /^\d+$/.test(announced) && Number(announced) > MAX_SENTENCE_AUDIO_BYTES;
}

async function discard(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    return;
  }
}

async function answerFrom(response: Response): Promise<VoiceAnswer> {
  if (!response.ok || announcedTooBig(response)) {
    await discard(response);
    if (ABSENT_STATUSES.includes(response.status)) return { kind: "absent" };
    if (response.status === OTHER_LANGUAGE_STATUS) return { kind: "language" };
    return { kind: "failed" };
  }
  const audio = await response.arrayBuffer();
  if (audio.byteLength === 0 || audio.byteLength > MAX_SENTENCE_AUDIO_BYTES) return { kind: "failed" };
  return { kind: "audio", audio };
}

export async function fetchSentenceAudio(
  config: RoomConfig,
  text: string,
  signal: AbortSignal,
  fetchImpl: typeof fetch = (...args) => fetch(...args),
  timeoutMs: number = VOICE_TIMEOUT_MS,
): Promise<VoiceAnswer> {
  const limited = withTimeout(signal, timeoutMs);
  try {
    const [url, init] = speechRequest(config, text, limited.signal);
    return await answerFrom(await fetchImpl(url, init));
  } catch {
    return { kind: "failed" };
  } finally {
    limited.done();
  }
}
