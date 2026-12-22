import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoomConfig } from "../src/config";
import { LINGER_MS, PHRASES, type HelperView } from "../src/helper/board";
import type { Feed, JobState } from "../src/helper/feed";
import { ACTIVE_POLL_MS, IDLE_POLL_MS, JobWatcher, MAX_RETRY_MS, STARTING_POLL_MS } from "../src/helper/watcher";

const CONFIG: RoomConfig = { baseUrl: "https://arty.example", apiKey: "", model: "arty", vrmUrl: "/x.vrm" };
const listing = (...states: JobState[]): Feed => ({ kind: "jobs", jobs: states.map((state, index) => ({ id: `j${index}`, title: "T", state })) });

function rig() {
  const world = { config: CONFIG as RoomConfig | null, watching: true, feed: listing("running") as Feed, shown: null as HelperView | null, spoken: [] as string[] };
  const fetchJobs = vi.fn(async (_config: RoomConfig, _stop: AbortSignal) => world.feed);
  const watcher = new JobWatcher({
    config: () => world.config,
    settled: async () => {},
    watching: () => world.watching,
    fetchJobs,
    show: (view) => {
      world.shown = view;
    },
    announce: (news) => world.spoken.push(news),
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

type Rig = ReturnType<typeof rig>;

function hang({ fetchJobs }: Rig) {
  const requests: { stop: AbortSignal; answer(feed: Feed): void }[] = [];
  fetchJobs.mockImplementation((_config, stop) => new Promise<Feed>((answer) => requests.push({ stop, answer })));
  const open = () => requests.filter((request) => !request.stop.aborted).length;
  return { requests, open };
}

const asksDuring = async ({ fetchJobs }: Rig, ms: number) => {
  const before = fetchJobs.mock.calls.length;
  await pass(ms);
  return fetchJobs.mock.calls.length - before;
};

describe("job watcher with a server that does not answer the list", () => {
  it("asks at growing pauses up to five minutes", async () => {
    const { world, fetchJobs, watcher } = rig();
    world.feed = { kind: "failed" };
    const asked: number[] = [];
    fetchJobs.mockImplementation(async () => {
      asked.push(Date.now());
      return world.feed;
    });
    watcher.setEnabled(true);
    await pass(MAX_RETRY_MS * 4);
    const pauses = asked.slice(1).map((time, index) => time - asked[index]);
    expect(pauses.slice(0, 8)).toEqual([5000, 10000, 20000, 40000, 80000, 160000, 300000, 300000]);
    expect(Math.max(...pauses)).toBe(MAX_RETRY_MS);
  });

  it("asks at once when the switch or the connection changes, and normally again after an answer", async () => {
    const run = rig();
    const { world, watcher } = run;
    world.feed = { kind: "failed" };
    watcher.setEnabled(true);
    await pass(MAX_RETRY_MS * 3);
    watcher.setEnabled(false);
    watcher.setEnabled(true);
    expect(await asksDuring(run, 0)).toBe(1);
    await pass(MAX_RETRY_MS * 3);
    watcher.reconnect();
    expect(await asksDuring(run, 0)).toBe(1);
    world.feed = listing();
    expect(await asksDuring(run, IDLE_POLL_MS)).toBe(1);
    expect(await asksDuring(run, IDLE_POLL_MS)).toBe(1);
  });
});

describe("job watcher requests", () => {
  it("never has more than one open, however often the switch flips", async () => {
    const run = rig();
    const server = hang(run);
    for (let round = 0; round < 50; round += 1) {
      run.watcher.setEnabled(true);
      await pass(0);
      run.watcher.setEnabled(false);
    }
    run.watcher.setEnabled(true);
    await pass(0);
    run.watcher.wake();
    await pass(0);
    expect(server.requests.length).toBeGreaterThan(50);
    expect(server.open()).toBe(1);
  });

  it("stops the open request on switching off, leaving and changing the connection", async () => {
    for (const stop of ["off", "pause", "reconnect"] as const) {
      const run = rig();
      const server = hang(run);
      run.watcher.setEnabled(true);
      await pass(0);
      const [first] = server.requests;
      if (stop === "off") run.watcher.setEnabled(false);
      else run.watcher[stop]();
      expect(first.stop.aborted).toBe(true);
    }
  });

  it("throws away an answer for a connection that has been forgotten or replaced", async () => {
    for (const next of [null, { ...CONFIG, apiKey: "made-up" }, { ...CONFIG, accessHeaders: { "X-Who": "other" } }]) {
      const run = rig();
      const server = hang(run);
      run.watcher.setEnabled(true);
      await pass(0);
      run.world.config = next;
      server.requests[0].answer(listing("approval"));
      await pass(0);
      expect(run.world.shown).toBeNull();
      expect(run.world.spoken).toEqual([]);
    }
  });

  it("throws away an answer from an earlier switch position", async () => {
    const run = rig();
    const server = hang(run);
    run.watcher.setEnabled(true);
    await pass(0);
    run.watcher.setEnabled(false);
    run.watcher.setEnabled(true);
    await pass(0);
    server.requests[0].answer(listing("approval"));
    await pass(0);
    expect(run.world.shown).toBeNull();
  });

  it("forgets what it showed the moment the connection is forgotten", async () => {
    const { world, watcher } = rig();
    watcher.setEnabled(true);
    await pass(0);
    world.config = null;
    watcher.reconnect();
    expect(world.shown).toBeNull();
  });
});

describe("job watcher leaving and coming back", () => {
  it("shows nothing old until the server has answered again", async () => {
    const run = rig();
    const { world, watcher } = run;
    watcher.setEnabled(true);
    await pass(0);
    watcher.pause();
    expect(world.shown).toBeNull();
    expect(await asksDuring(run, MAX_RETRY_MS)).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    world.feed = { kind: "failed" };
    watcher.wake();
    await pass(0);
    expect(world.shown).toBeNull();
    world.feed = listing("question");
    await pass(MAX_RETRY_MS);
    expect(world.shown!.mood).toBe("surprised");
  });

  it("still says carrying on and speaks a finish that happened while away", async () => {
    const { world, watcher } = rig();
    world.feed = listing("approval", "running");
    watcher.setEnabled(true);
    await pass(0);
    watcher.pause();
    world.feed = listing("running", "done");
    watcher.wake();
    await pass(0);
    expect(world.shown!.jobs).toContain(`T: ${PHRASES.resumed}`);
    expect(world.spoken).toEqual([`T: ${PHRASES.approval}.`, `T: ${PHRASES.done}.`]);
  });

  it("does not announce a finish again after failures and recovery", async () => {
    const { world, watcher } = rig();
    watcher.setEnabled(true);
    await pass(0);
    world.feed = listing("done");
    await pass(ACTIVE_POLL_MS);
    world.feed = { kind: "failed" };
    await pass(MAX_RETRY_MS);
    world.feed = listing("done");
    await pass(MAX_RETRY_MS);
    expect(world.spoken).toEqual([`T: ${PHRASES.done}.`]);
  });
});
