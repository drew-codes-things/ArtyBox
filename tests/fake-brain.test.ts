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
  await new Promise((resolveClose) => running?.server.close(resolveClose));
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
