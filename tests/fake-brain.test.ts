import type { AddressInfo } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const BRAIN_MODULE = pathToFileURL(resolve(dirname(fileURLToPath(import.meta.url)), "../scripts/fake-brain.mjs")).href;

interface FakeBrain {
  server: import("node:http").Server;
  requests: unknown[];
  stats: { aborted: number };
  speeches: string[];
  stops: { turnId: string; heard: string }[];
}

let running: FakeBrain | null = null;

async function start(options: object = {}): Promise<string> {
  const module = (await import(BRAIN_MODULE)) as { createFakeBrain(options: object): FakeBrain };
  running = module.createFakeBrain({ delayMs: 0, reply: "ok", ...options });
  await new Promise<void>((resolveListen) => running!.server.listen(0, "127.0.0.1", resolveListen));
  return `http://127.0.0.1:${(running.server.address() as AddressInfo).port}`;
}

afterEach(async () => {
  if (running) await new Promise((resolveClose) => running!.server.close(resolveClose));
  running = null;
});

describe("fake brain CORS", () => {
  it("allows the local dev origin", async () => {
    const base = await start();
    const response = await fetch(`${base}/v1/chat/completions`, { method: "OPTIONS", headers: { Origin: "http://127.0.0.1:5173" } });
    expect(response.headers.get("access-control-allow-origin")).toBe("http://127.0.0.1:5173");
  });

  it("does not allow a foreign origin", async () => {
    const base = await start();
    const response = await fetch(`${base}/v1/chat/completions`, { method: "OPTIONS", headers: { Origin: "https://evil.example" } });
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("fake brain request size", () => {
  it("rejects a body over the limit", async () => {
    const base = await start();
    const huge = JSON.stringify({ messages: [{ role: "user", content: "x".repeat(2 * 1024 * 1024) }] });
    const outcome = await fetch(`${base}/v1/chat/completions`, { method: "POST", body: huge }).then(
      (response) => response.status,
      () => "closed",
    );
    expect([400, "closed"]).toContain(outcome);
    expect(running?.requests).toHaveLength(0);
  });
});

describe("fake brain voice", () => {
  const speak = (base: string, text: string) =>
    fetch(`${base}/v1/speech`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });

  it("answers a sentence with a WAV as long as the text asks for", async () => {
    const base = await start({ speakMsPerChar: 10 });
    const response = await speak(base, "Hello there.");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/wav");
    expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe("RIFF");
    expect(new DataView(bytes.buffer).getUint32(40, true)).toBe(Math.round(8000 * 0.12) * 2);
    expect(running?.speeches).toEqual(["Hello there."]);
  });

  it("has no voice unless asked, like an Arty without one", async () => {
    const base = await start();
    expect((await speak(base, "Hello.")).status).toBe(404);
  });
});

describe("fake brain turn stop", () => {
  it("keeps what a talk-over says was heard", async () => {
    const base = await start();
    const response = await fetch(`${base}/v1/chat/turns/turn-7/stop`, { method: "POST", body: JSON.stringify({ heard: "Hello" }) });
    expect(response.status).toBe(200);
    expect(running?.stops).toEqual([{ turnId: "turn-7", heard: "Hello" }]);
  });
});

describe("fake brain job list", () => {
  const list = async (base: string) => ((await (await fetch(`${base}/v1/artybox/jobs`)).json()) as { jobs: { state: string; title: string }[] }).jobs;
  const say = (base: string, content: string) => fetch(`${base}/v1/chat/completions`, { method: "POST", body: JSON.stringify({ messages: [{ role: "user", content }] }) }).then((r) => r.text());

  it("is empty until a message starts a job, then lists it in the documented shape", async () => {
    const base = await start({ jobStepMs: 60000 });
    await say(base, "hello");
    expect(await list(base)).toEqual([]);
    await say(base, "start a background job");
    expect(await list(base)).toEqual([{ id: "job_1", title: "Example background job", state: "running" }]);
  });

  it("shows both the question and the approval when asked for both", async () => {
    const base = await start({ jobStepMs: 400 });
    await say(base, "start a background job with a question and approve it");
    const seen = new Set<string>();
    while (!seen.has("done")) {
      for (const job of await list(base)) seen.add(job.state);
      await new Promise((wait) => setTimeout(wait, 15));
    }
    expect([...seen]).toEqual(["running", "question", "approval", "done"]);
  });

  it("needs the key like the chat route", async () => {
    const base = await start({ apiKey: "made-up" });
    expect((await fetch(`${base}/v1/artybox/jobs`)).status).toBe(401);
  });
});

describe("fake brain memory", () => {
  const MEMORY = "/v1/artybox/memory";
  const json = async (url: string, init?: RequestInit) => (await fetch(url, init)).json() as Promise<Record<string, unknown>>;

  it("says whose session it is, changes a fact and takes the change back", async () => {
    const base = await start({ facts: [{ id: "f1", version: "a", text: "Likes tea" }] });
    expect(await json(base + MEMORY)).toEqual({ session: "owner", can: ["edit", "forget"] });
    const { undo } = await json(`${base}${MEMORY}/facts/f1`, { method: "PATCH", headers: { "If-Match": '"a"' }, body: JSON.stringify({ text: "Likes cocoa" }) });
    expect(await json(`${base}${MEMORY}/facts`)).toEqual({ facts: [{ id: "f1", version: "v1", text: "Likes cocoa" }] });
    await json(`${base}${MEMORY}/undo`, { method: "POST", body: JSON.stringify({ undo }) });
    expect(await json(`${base}${MEMORY}/facts`)).toEqual({ facts: [{ id: "f1", version: "v2", text: "Likes tea" }] });
    const forget = () => fetch(`${base}${MEMORY}/facts/f1`, { method: "DELETE", headers: { "If-Match": '"v2"' } });
    expect((await forget()).status).toBe(200);
    expect((await forget()).status).toBe(404);
  });

  it("refuses an old version, a missing one and a text that is empty or too long, and marks every answer as not to be stored", async () => {
    const base = await start({ facts: [{ id: "f1", version: "a", text: "Likes tea" }] });
    const change = async (method: string, version: string | null, text = "Likes cocoa") => {
      const answer = await fetch(`${base}${MEMORY}/facts/f1`, { method, headers: version ? { "If-Match": version } : {}, body: JSON.stringify({ text }) });
      expect(answer.headers.get("cache-control")).toContain("no-store");
      return answer.status;
    };
    expect([await change("PATCH", '"old"'), await change("DELETE", '"old"'), await change("PATCH", null), await change("DELETE", null)]).toEqual([412, 412, 428, 428]);
    expect([await change("PATCH", '"a"', "\u200B "), await change("PATCH", '"a"', "x".repeat(2001)), await change("PUT", '"a"')]).toEqual([400, 400, 405]);
    expect(await json(`${base}${MEMORY}/facts`)).toEqual({ facts: [{ id: "f1", version: "a", text: "Likes tea" }] });
    expect(await change("PATCH", '"a"', "x".repeat(2000))).toBe(200);
  });

  it("undoes the latest change once, for ten minutes, and not over a newer text", async () => {
    const { createFakeMemory } = (await import(BRAIN_MODULE)) as { createFakeMemory(facts: object[], session: string, now: () => number): { facts(): { version: string }[]; answer(...asked: unknown[]): [number, { undo?: string }] } };
    let now = 0;
    const memory = createFakeMemory([{ id: "f1", text: "one" }], "owner", () => now);
    const edit = (text: string) => memory.answer("PATCH", `${MEMORY}/facts/f1`, { text }, `"${memory.facts()[0].version}"`)[1].undo;
    const undo = (token?: string) => memory.answer("POST", `${MEMORY}/undo`, { undo: token })[0];
    const first = edit("two");
    const second = edit("three");
    expect([undo(first), undo(second), undo(second)]).toEqual([404, 200, 404]);
    const late = edit("four");
    now += 10 * 60 * 1000 + 1;
    expect(undo(late)).toBe(404);
  });

  it("keeps facts from a guest, from a wrong key and from a brain set up without memory", async () => {
    const guest = await start({ session: "guest" });
    expect((await fetch(`${guest}${MEMORY}/facts`)).status).toBe(403);
    await new Promise((closed) => running!.server.close(closed));
    const keyed = await start({ apiKey: "made-up" });
    expect((await fetch(keyed + MEMORY)).status).toBe(401);
    await new Promise((closed) => running!.server.close(closed));
    const without = await start({ hasMemory: false });
    expect((await fetch(without + MEMORY)).status).toBe(404);
  });

  it("takes the shared key for the owner's only from an app that names itself", async () => {
    const base = await start({ apiKey: "made-up" });
    const ask = (path: string, via?: string) => fetch(base + path, { headers: { Authorization: "Bearer made-up", ...(via && { "X-Arty-Via": via }) } });
    for (const via of ["iphone", "android", "desktop", "web"]) expect(await (await ask(MEMORY, via)).json()).toEqual({ session: "owner", can: ["edit", "forget"] });
    for (const via of [undefined, "telegram"]) {
      expect(await (await ask(MEMORY, via)).json()).toEqual({ session: "other", can: [] });
      expect((await ask(`${MEMORY}/facts`, via)).status).toBe(403);
    }
  });

  it("keeps a fact on one line, says no undo for the same words and refuses words it has under that name", async () => {
    const facts = [{ id: "f1", entity: "Sam", version: "a", text: "Likes tea" }, { id: "f2", entity: "Sam", version: "b", text: "Has a cat" }, { id: "f3", entity: "Jo", version: "c", text: "Likes tea" }];
    const base = await start({ facts });
    const change = (id: string, version: string, text: string) => fetch(`${base}${MEMORY}/facts/${id}`, { method: "PATCH", headers: { "If-Match": `"${version}"` }, body: JSON.stringify({ text }) });
    expect((await change("f2", "b", "Likes\ntea")).status).toBe(409);
    expect(await (await change("f1", "a", "Likes\ntea")).json()).toEqual({});
    expect(await json(`${base}${MEMORY}/facts`)).toEqual({ facts });
    expect((await change("f3", "c", "Has\r\n\ta cat")).status).toBe(400);
    expect(await (await change("f3", "c", "Has\n\ta cat")).json()).toEqual({ undo: "undo_1" });
    expect((await json(`${base}${MEMORY}/facts`)).facts).toContainEqual({ id: "f3", entity: "Jo", version: "v1", text: "Has a cat" });
  });

  it("lets the local page send its changes across origins", async () => {
    const base = await start();
    const answer = await fetch(`${base}${MEMORY}/facts/f1`, { method: "OPTIONS", headers: { Origin: "http://127.0.0.1:5173" } });
    expect(answer.headers.get("access-control-allow-methods")).toMatch(/PATCH.*DELETE/);
    expect(answer.headers.get("access-control-allow-headers")).toContain("if-match");
    expect(answer.headers.get("access-control-allow-headers")).toContain("x-arty-via");
  });
});
