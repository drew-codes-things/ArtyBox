import { describe, expect, it } from "vitest";
import type { RoomConfig } from "../src/config";
import { cleanTitle, fetchJobs, JOBS_PATH, MAX_JOBS, MAX_TITLE_LENGTH, parseJobs, UNTITLED } from "../src/helper/feed";

const CONFIG: RoomConfig = { baseUrl: "https://arty.example", apiKey: "made-up", model: "arty", vrmUrl: "/x.vrm" };
const answering = (status: number, body: unknown = { jobs: [] }) => async () => ({ ok: status < 400, status, json: async () => body });

describe("job title", () => {
  it("removes control and hidden characters and keeps one line", () => {
    expect(cleanTitle("  Tidy\nthe\u0000 \u202ephoto\u200b folder\u0085 ")).toBe("Tidy the photo folder");
    expect(cleanTitle("<img src=x onerror=alert(1)>")).toBe("<img src=x onerror=alert(1)>");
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
