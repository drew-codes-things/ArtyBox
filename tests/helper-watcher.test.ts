import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoomConfig } from "../src/config";
import { LINGER_MS, type HelperView } from "../src/helper/board";
import type { Feed, JobState } from "../src/helper/feed";
import { ACTIVE_POLL_MS, IDLE_POLL_MS, JobWatcher, STARTING_POLL_MS } from "../src/helper/watcher";

const CONFIG: RoomConfig = { baseUrl: "https://arty.example", apiKey: "", model: "arty", vrmUrl: "/x.vrm" };
const listing = (...states: JobState[]): Feed => ({ kind: "jobs", jobs: states.map((state, index) => ({ id: `j${index}`, title: "T", state })) });

function rig() {
  const world = { config: CONFIG as RoomConfig | null, watching: true, feed: listing("running") as Feed, shown: null as HelperView | null };
  const fetchJobs = vi.fn(async () => world.feed);
  const watcher = new JobWatcher({
    config: () => world.config,
    settled: async () => {},
    watching: () => world.watching,
    fetchJobs,
    show: (view) => {
      world.shown = view;
    },
    now: () => Date.now(),
  });
  return { world, fetchJobs, watcher };
}

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("job watcher", () => {
  it("asks nothing until switched on, and nothing once switched off", async () => {
    const { world, fetchJobs, watcher } = rig();
    await pass(60000);
    expect(fetchJobs).not.toHaveBeenCalled();
    watcher.setEnabled(true);
    await pass(0);
    expect(world.shown).not.toBeNull();
    watcher.setEnabled(false);
    expect(world.shown).toBeNull();
    await pass(60000);
    expect(fetchJobs).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("asks more often while something is shown", async () => {
    const { world, fetchJobs, watcher } = rig();
    watcher.setEnabled(true);
    await pass(ACTIVE_POLL_MS);
    expect(fetchJobs).toHaveBeenCalledTimes(2);
    world.feed = listing();
    await pass(ACTIVE_POLL_MS);
    expect(world.shown).toBeNull();
    await pass(ACTIVE_POLL_MS);
    expect(fetchJobs).toHaveBeenCalledTimes(3);
  });

  it("does not ask with a plain chat server, a hidden page or no connection", async () => {
    const { world, fetchJobs, watcher } = rig();
    world.config = { ...CONFIG, plain: true };
    watcher.setEnabled(true);
    await pass(IDLE_POLL_MS);
    world.config = null;
    await pass(IDLE_POLL_MS);
    world.config = CONFIG;
    world.watching = false;
    await pass(IDLE_POLL_MS * 3);
    expect(fetchJobs).not.toHaveBeenCalled();
    world.watching = true;
    watcher.wake();
    await pass(0);
    expect(fetchJobs).toHaveBeenCalledTimes(1);
  });

  it("asks soon after the connection is ready", async () => {
    const { world, fetchJobs, watcher } = rig();
    world.config = null;
    watcher.setEnabled(true);
    await pass(0);
    world.config = CONFIG;
    await pass(STARTING_POLL_MS);
    expect(fetchJobs).toHaveBeenCalledTimes(1);
  });

  it("stops asking a server without the list until the connection changes", async () => {
    const { world, fetchJobs, watcher } = rig();
    world.feed = { kind: "absent" };
    watcher.setEnabled(true);
    await pass(IDLE_POLL_MS * 10);
    expect(fetchJobs).toHaveBeenCalledTimes(1);
    expect(world.shown).toBeNull();
    world.config = { ...CONFIG, baseUrl: "https://other.example" };
    world.feed = listing("running");
    await pass(IDLE_POLL_MS);
    expect(world.shown).not.toBeNull();
  });

  it("rides out short failures and clears after three", async () => {
    const { world, watcher } = rig();
    watcher.setEnabled(true);
    await pass(0);
    world.feed = { kind: "failed" };
    await pass(ACTIVE_POLL_MS * 2);
    expect(world.shown).not.toBeNull();
    await pass(ACTIVE_POLL_MS);
    expect(world.shown).toBeNull();
  });

  it("hides a result on time", async () => {
    const { world, watcher } = rig();
    watcher.setEnabled(true);
    await pass(0);
    world.feed = listing("done");
    await pass(ACTIVE_POLL_MS);
    expect(world.shown!.mood).toBe("happy");
    await pass(LINGER_MS);
    expect(world.shown).toBeNull();
  });

  it("drops an answer that arrives after it was switched off", async () => {
    const { world, fetchJobs, watcher } = rig();
    let answer: (feed: Feed) => void = () => {};
    fetchJobs.mockImplementationOnce(() => new Promise<Feed>((resolve) => (answer = resolve)));
    watcher.setEnabled(true);
    await pass(0);
    watcher.setEnabled(false);
    answer(listing("running"));
    await pass(IDLE_POLL_MS);
    expect(world.shown).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});
