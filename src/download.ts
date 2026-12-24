const CONTENT_LENGTH = "content-length";
const MS_PER_MINUTE = 60000;

export const FILE_TIMEOUT_MS = 10 * MS_PER_MINUTE;

export interface PiecedResponse {
  headers?: { get(name: string): string | null };
  body: ReadableStream<Uint8Array> | null;
}

export type LimitedRead = { kind: "read"; blob: Blob } | { kind: "tooBig"; size: number | null };

export class DownloadLateError extends Error {
  constructor(limitMs: number) {
    super(`It took longer than ${limitMs / MS_PER_MINUTE} minutes`);
    this.name = "DownloadLateError";
  }
}

function announcedSize({ headers }: PiecedResponse): number | null {
  const value = headers?.get(CONTENT_LENGTH);
  if (!value || !/^\d+$/.test(value)) return null;
  return Number(value);
}

export async function readAtMost(response: PiecedResponse, maxBytes: number): Promise<LimitedRead> {
  const announced = announcedSize(response);
  if (announced !== null && announced > maxBytes) return { kind: "tooBig", size: announced };
  const pieces: BlobPart[] = [];
  const reader = response.body?.getReader();
  let size = 0;
  for (let next = await reader?.read(); next && !next.done; next = await reader?.read()) {
    size += next.value.byteLength;
    if (size > maxBytes) return { kind: "tooBig", size: null };
    pieces.push(next.value as BlobPart);
  }
  return { kind: "read", blob: new Blob(pieces) };
}

export async function withinTime<Answer>(limitMs: number, stops: readonly AbortSignal[], work: (signal: AbortSignal, giveUp: () => void) => Promise<Answer>): Promise<Answer> {
  const request = new AbortController();
  const giveUp = (): void => request.abort();
  let isLate = false;
  const timer = setTimeout(() => {
    isLate = true;
    giveUp();
  }, limitMs);
  for (const stop of stops) {
    if (stop.aborted) giveUp();
    stop.addEventListener("abort", giveUp);
  }
  try {
    return await work(request.signal, giveUp);
  } catch (error) {
    throw isLate ? new DownloadLateError(limitMs) : error;
  } finally {
    clearTimeout(timer);
    for (const stop of stops) stop.removeEventListener("abort", giveUp);
  }
}
