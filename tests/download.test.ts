import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DownloadLateError, withinTime } from "../src/download";

const LIMIT_MS = 1000;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("work within a time", () => {
  it("starts out stopped when it was stopped before it began", async () => {
    const stop = AbortSignal.abort();
    expect(await withinTime(LIMIT_MS, [new AbortController().signal, stop], async (signal) => signal.aborted)).toBe(true);
  });

  it("is stopped by any of its stops while it runs", async () => {
    const stops = [new AbortController(), new AbortController()];
    const work = withinTime(LIMIT_MS, stops.map(({ signal }) => signal), (signal) => new Promise((resolve) => signal.addEventListener("abort", () => resolve("stopped"))));
    stops[1]!.abort();
    expect(await work).toBe("stopped");
  });

  it.each([
    ["is done", async () => undefined],
    ["fails", async () => Promise.reject(new Error("broken"))],
  ])("leaves no timer and no listener behind when it %s", async (_how, work) => {
    const stop = new AbortController();
    const listening = new Set<unknown>();
    const { signal } = stop;
    vi.spyOn(signal, "addEventListener").mockImplementation((_type, listener) => void listening.add(listener));
    vi.spyOn(signal, "removeEventListener").mockImplementation((_type, listener) => void listening.delete(listener));
    const seenDuring: number[] = [];
    await withinTime(LIMIT_MS, [signal], () => {
      seenDuring.push(vi.getTimerCount(), listening.size);
      return work();
    }).catch(() => undefined);
    expect(seenDuring).toEqual([1, 1]);
    expect([vi.getTimerCount(), listening.size]).toEqual([0, 0]);
  });

  it("says that it was late only when the time ran out", async () => {
    const untilStopped = (signal: AbortSignal): Promise<never> => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("stopped"))));
    const late = expect(withinTime(LIMIT_MS, [], untilStopped)).rejects.toThrow(DownloadLateError);
    await vi.advanceTimersByTimeAsync(LIMIT_MS);
    await late;
    const stop = new AbortController();
    const stopped = expect(withinTime(LIMIT_MS, [stop.signal], untilStopped)).rejects.toThrow("stopped");
    stop.abort();
    await stopped;
  });
});
