import { describe, expect, it, vi } from "vitest";
import { Publisher, type PublisherDeps, type Snapshot } from "../src/mirror/publisher";
import { DEFAULT_SETTINGS } from "../src/mirror/settings";

interface Call {
  url: string;
  method: string;
  body: unknown;
}

function rig(answer: (call: Call) => Response = () => Response.json({ viewers: 1, missing: [] })) {
  const calls: Call[] = [];
  let time = 0;
  const deps: PublisherDeps = {
    fetch: async (url, init) => {
      const call = { url, method: init?.method ?? "GET", body: init?.body };
      calls.push(call);
      return answer(call);
    },
    base: "/",
    id: "pub",
    now: () => time,
    onLost: vi.fn(),
    onViewers: vi.fn(),
  };
  const publisher = new Publisher(deps);
  const frames = () => calls.filter((call) => call.url.endsWith("frame")).map((call) => JSON.parse(call.body as string) as { seq: number; scene: Record<string, unknown> });
  const step = async (snapshot: Snapshot | null, afterMs = 1000): Promise<void> => {
    time += afterMs;
    publisher.publish(snapshot);
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { publisher, deps, calls, frames, step };
}

const pose = vi.fn(() => ({ bones: {}, hips: [0, 0, 0] as [number, number, number], expressions: {}, waving: false }));
const model = new Blob(["model"]);
const snapshot: Snapshot = { look: { model, rules: null, items: [] }, pose, caption: "Hello", settings: DEFAULT_SETTINGS };

describe("Publisher", () => {
  it("sends nothing about the character until an output view is connected", async () => {
    pose.mockClear();
    const { frames, step } = rig(() => Response.json({ viewers: 0, missing: [] }));
    await step(snapshot);
    await step(snapshot);
    expect(frames().map((frame) => frame.scene)).toEqual([{ v: 1, visible: false }, { v: 1, visible: false }]);
    expect(pose).not.toHaveBeenCalled();
  });

  it("sends the scene once a view is there and uploads what the relay lacks", async () => {
    const { calls, frames, step } = rig((call) => Response.json({ viewers: 1, missing: call.url.endsWith("frame") ? ["pub-1"] : [] }));
    await step(snapshot);
    await step(snapshot);
    expect(frames()[1].scene).toMatchObject({ visible: true, model: "pub-1", caption: "Hello" });
    expect(calls.find((call) => call.method === "PUT")).toMatchObject({ url: "/__stream/asset/pub-1", body: model });
  });

  it("hides at once, with a higher sequence than anything already sent", async () => {
    const { publisher, frames, step } = rig();
    await step(snapshot);
    publisher.publish(snapshot);
    await publisher.hideNow();
    const sent = frames();
    expect(sent.at(-1)!.scene).toEqual({ v: 1, visible: false });
    expect(sent.at(-1)!.seq).toBeGreaterThan(sent[0].seq);
  });

  it("limits how often it sends", async () => {
    const { frames, step } = rig();
    await step(snapshot);
    await step(snapshot, 5);
    expect(frames()).toHaveLength(1);
  });

  it("stops for good after closing", async () => {
    const { publisher, calls, step } = rig();
    await publisher.close();
    const sent = calls.length;
    await step(snapshot);
    await publisher.hideNow();
    expect(calls).toHaveLength(sent);
    expect(calls.map((call) => call.url)).toEqual(["/__stream/frame", "/__stream/release"]);
  });

  it("gives up when another window takes over", async () => {
    const { deps, calls, step } = rig(() => new Response("{}", { status: 409 }));
    await step(snapshot);
    await step(snapshot);
    expect(deps.onLost).toHaveBeenCalledExactlyOnceWith("replaced");
    expect(calls).toHaveLength(1);
  });

  it("does not claim a server that answers with a page instead of the relay", async () => {
    const { publisher } = rig(() => new Response("<!doctype html>", { headers: { "content-type": "text/html" } }));
    expect(await publisher.claim()).toBe(false);
  });

  it("claims the relay again when a restarted server has forgotten it", async () => {
    let restarted = true;
    const { deps, calls, step } = rig((call) => {
      if (!call.url.endsWith("frame") || !restarted) return Response.json({ viewers: 1, missing: [] });
      restarted = false;
      return Response.json({ held: false }, { status: 409 });
    });
    await step(snapshot);
    await step(snapshot);
    expect(calls.map((call) => call.url)).toEqual(["/__stream/frame", "/__stream/claim", "/__stream/frame"]);
    expect(deps.onLost).not.toHaveBeenCalled();
  });

  it("does not take the relay back from another window", async () => {
    const { deps, calls, step } = rig(() => Response.json({ held: true }, { status: 409 }));
    await step(snapshot);
    expect(deps.onLost).toHaveBeenCalledExactlyOnceWith("replaced");
    expect(calls.map((call) => call.url)).toEqual(["/__stream/frame"]);
  });

  it("caps the pause between upload attempts", async () => {
    const { calls, step } = rig((call) => {
      if (call.method === "PUT") return new Response("{}", { status: 500 });
      return Response.json({ viewers: 1, missing: call.url.endsWith("frame") ? ["pub-1"] : [] });
    });
    const tries = (): number => calls.filter((call) => call.method === "PUT").length;
    for (let second = 0; second < 90; second += 1) await step(snapshot);
    const before = tries();
    for (let second = 0; second < 90; second += 1) await step(snapshot);
    expect(tries() - before).toBe(3);
  });
});

