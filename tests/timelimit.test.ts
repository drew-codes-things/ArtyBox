import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runInTime } from "../scripts/timelimit.mjs";

const never = (): Promise<void> => new Promise(() => undefined);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function rig() {
  const done: string[] = [];
  const restart = vi.fn(async () => undefined);
  const quick = (label: string) => ({ label, run: async () => void done.push(label) });
  const limits = { jobSeconds: 10, totalSeconds: 25, now: () => Date.now(), restart };
  return { done, restart, quick, limits };
}

describe("a check with a time limit", () => {
  it("names a scenario that never answers, starts afresh and goes on", async () => {
    const { done, restart, quick, limits } = rig();
    const problems = runInTime([quick("first"), { label: "stuck", run: never }, quick("last")], limits);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await problems).toEqual([{ label: "stuck", reason: "no reading within 10 s" }]);
    expect(restart).toHaveBeenCalledTimes(1);
    expect(done).toEqual(["first", "last"]);
  });

  it("ends at the limit for the whole check and names what was not measured", async () => {
    const { done, quick, limits } = rig();
    const stuck = ["a", "b", "c"].map((label) => ({ label, run: never }));
    const problems = runInTime([...stuck, quick("last")], limits);
    await vi.advanceTimersByTimeAsync(25_000);
    expect((await problems).map(({ label, reason }) => `${label}: ${reason}`)).toEqual([
      "a: no reading within 10 s",
      "b: no reading within 10 s",
      "c: no reading within 5 s",
      "last: not measured, the whole check had 25 s",
    ]);
    expect(done).toEqual([]);
  });

  it("does not hide an error from the scenario itself", async () => {
    const { limits } = rig();
    await expect(runInTime([{ label: "broken", run: async () => Promise.reject(new Error("page threw")) }], limits)).rejects.toThrow("page threw");
  });
});
