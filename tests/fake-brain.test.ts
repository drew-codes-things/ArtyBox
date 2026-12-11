import type { AddressInfo } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const BRAIN_MODULE = pathToFileURL(resolve(dirname(fileURLToPath(import.meta.url)), "../scripts/fake-brain.mjs")).href;

interface FakeBrain {
  server: import("node:http").Server;
  requests: unknown[];
  stats: { aborted: number };
}

let running: FakeBrain | null = null;

async function start(): Promise<string> {
  const module = (await import(BRAIN_MODULE)) as { createFakeBrain(options: object): FakeBrain };
  running = module.createFakeBrain({ delayMs: 0, reply: "ok" });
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
