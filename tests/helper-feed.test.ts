import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RoomConfig } from "../src/config";
import { cleanTitle, fetchJobs, JOBS_PATH, JOBS_TIMEOUT_MS, MAX_JOBS, MAX_TITLE_LENGTH, parseJobs, UNTITLED } from "../src/helper/feed";

const CONFIG: RoomConfig = { baseUrl: "https://arty.example", apiKey: "made-up", model: "arty", vrmUrl: "/x.vrm" };
const answering = (status: number, body: unknown = { jobs: [] }) => async () => ({ ok: status < 400, status, json: async () => body });

describe("job title", () => {
  it("removes control and hidden characters and keeps one line", () => {
    expect(cleanTitle("  Tidy\nthe\u0000 \u202ephoto\u200b folder\u0085 ")).toBe("Tidy the photo folder");
    expect(cleanTitle("<img src=x onerror=alert(1)>")).toBe("<img src=x onerror=alert(1)>");
  });

  it("removes every invisible and direction character", () => {
    expect(cleanTitle("Ti\u061cdy th\u00ade ph\u180eoto\u034f fol\u{e0041}der\u2800\u115f\u206a")).toBe("Tidy the photo folder");
  });

  it("caps the length without splitting a character", () => {
    const cut = cleanTitle("\u{1f600}".repeat(200));
    expect([...cut]).toHaveLength(MAX_TITLE_LENGTH);
    expect(cut.endsWith("\u2026")).toBe(true);
    expect(cleanTitle("a".repeat(MAX_TITLE_LENGTH))).toBe("a".repeat(MAX_TITLE_LENGTH));
  });

  it("names a job that has no usable title", () => {
    for (const bad of [undefined, 4, {}, "", " \u200b "]) expect(cleanTitle(bad)).toBe(UNTITLED);
  });
});

describe("job list", () => {
  it("keeps only the three documented fields of well formed, distinct jobs", () => {
    const jobs = parseJobs({
      jobs: [
        { id: "a", title: "One", state: "running", result: "private", output: "secret file" },
        { id: "a", title: "Twice", state: "done" },
        { id: "b", title: "Odd", state: "sleeping" },
        { id: "", title: "No id", state: "done" },
        { id: "x".repeat(65), title: "Long id", state: "done" },
        { id: 7, title: "Number id", state: "done" },
        null,
      ],
    });
    expect(jobs).toEqual([{ id: "a", title: "One", state: "running" }]);
  });

  it("reads a limited number of jobs and rejects anything that is not a list", () => {
    const many = Array.from({ length: 500 }, (_, index) => ({ id: `j${index}`, title: "t", state: "running" }));
    expect(parseJobs({ jobs: many })).toHaveLength(MAX_JOBS);
    const padded = [...Array.from({ length: 60 }, () => ({ id: "", state: "running" })), ...many];
    expect(parseJobs({ jobs: padded })).toHaveLength(MAX_JOBS);
    for (const bad of [null, [], "x", {}, { jobs: {} }]) expect(parseJobs(bad)).toBeNull();
  });

  it("asks the documented route with the key", async () => {
    let asked: { url: string; headers: unknown } | null = null;
    await fetchJobs(CONFIG, async (url, init) => {
      asked = { url, headers: init.headers };
      return answering(200)();
    });
    expect(asked).toEqual({ url: `https://arty.example${JOBS_PATH}`, headers: { Authorization: "Bearer made-up" } });
  });

  it("tells a server without the list apart from a passing failure", async () => {
    for (const status of [401, 403, 404, 405, 501]) expect(await fetchJobs(CONFIG, answering(status))).toEqual({ kind: "absent" });
    expect(await fetchJobs(CONFIG, answering(502))).toEqual({ kind: "failed" });
    expect(await fetchJobs(CONFIG, answering(200, "<!doctype html>"))).toEqual({ kind: "failed" });
    expect(await fetchJobs(CONFIG, async () => Promise.reject(new TypeError("down")))).toEqual({ kind: "failed" });
  });
});

describe("job list request", () => {
  afterEach(() => vi.useRealTimers());

  const silent = (seen: AbortSignal[]) => (_url: string, init: RequestInit) =>
    new Promise<never>((_resolve, reject) => {
      seen.push(init.signal!);
      init.signal!.addEventListener("abort", () => reject(new DOMException("stopped", "AbortError")));
    });

  it("gives up after the timeout and not before", async () => {
    vi.useFakeTimers();
    const seen: AbortSignal[] = [];
    const asked = fetchJobs(CONFIG, silent(seen));
    await vi.advanceTimersByTimeAsync(JOBS_TIMEOUT_MS - 1);
    expect(seen[0].aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(seen[0].aborted).toBe(true);
    expect(await asked).toEqual({ kind: "failed" });
  });

  it("is stopped by the caller", async () => {
    const seen: AbortSignal[] = [];
    const stop = new AbortController();
    const asked = fetchJobs(CONFIG, silent(seen), stop.signal);
    stop.abort();
    expect(await asked).toEqual({ kind: "failed" });
  });

  it("refuses a redirect and never follows it with the key", async () => {
    const paths: string[] = [];
    const server = createServer((request, response) => {
      paths.push(request.url ?? "");
      if (request.url === JOBS_PATH) response.writeHead(302, { Location: "/elsewhere" }).end();
      else response.writeHead(200, { "Content-Type": "application/json" }).end('{"jobs":[]}');
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    expect(await fetchJobs({ ...CONFIG, baseUrl })).toEqual({ kind: "failed" });
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    expect(paths).toEqual([JOBS_PATH]);
  });
});
