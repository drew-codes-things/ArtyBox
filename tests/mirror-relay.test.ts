import { EventEmitter } from "node:events";
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MirrorRelay, isLocalRequest, relayMiddleware } from "../build/mirror-relay";
import { PUBLISHER_HEADER } from "../src/mirror/publisher";

let server: Server;
let port = 0;
let clock = 0;
let relay: MirrorRelay;
const IDLE_MS = 400;
const open: AbortController[] = [];

beforeEach(async () => {
  clock = 0;
  relay = new MirrorRelay(() => clock, IDLE_MS);
  const handle = relayMiddleware(relay, "/");
  server = createServer((incoming, outgoing) => handle(incoming, outgoing, () => outgoing.writeHead(418).end()));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  for (const controller of open.splice(0)) controller.abort();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const origin = (): string => `http://127.0.0.1:${port}`;

function call(path: string, method: string, publisher = "one", body?: BodyInit, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${origin()}/__stream/${path}`, { method, body, headers: { origin: origin(), [PUBLISHER_HEADER]: publisher, ...headers } });
}

function frame(seq: number, scene: unknown, publisher = "one"): Promise<Response> {
  return call("frame", "POST", publisher, JSON.stringify({ seq, scene }));
}

const scene = (caption: string) => ({ v: 1, visible: true, model: "m-1", rules: null, items: [], bones: {}, hips: [0, 0, 0], expressions: {}, waving: false, caption, settings: {} });
const hidden = { v: 1, visible: false };

async function watch(): Promise<() => Promise<Record<string, unknown>>> {
  const controller = new AbortController();
  open.push(controller);
  const response = await fetch(`${origin()}/__stream/events`, { signal: controller.signal });
  const reader = response.body!.getReader();
  let buffered = "";
  return async () => {
    while (!buffered.includes("\n\n")) buffered += new TextDecoder().decode((await reader.read()).value);
    const end = buffered.indexOf("\n\n");
    const event = buffered.slice("data: ".length, end);
    buffered = buffered.slice(end + 2);
    return JSON.parse(event) as Record<string, unknown>;
  };
}

describe("who may use the relay", () => {
  const good = { host: "127.0.0.1:5173", origin: "http://127.0.0.1:5173" };

  it("accepts this computer's own page", () => {
    expect(isLocalRequest("POST", "127.0.0.1", good)).toBe(true);
    expect(isLocalRequest("GET", "::1", { host: "localhost:5173" })).toBe(true);
    expect(isLocalRequest("GET", "::ffff:127.0.0.1", { host: "[::1]:5173" })).toBe(true);
  });

  it.each([
    ["another computer", "POST", "192.168.1.20", good],
    ["a missing address", "GET", undefined, good],
    ["a rebound host name", "GET", "127.0.0.1", { host: "evil.example:5173" }],
    ["a host that only starts like loopback", "GET", "127.0.0.1", { host: "127.0.0.1.evil.example" }],
    ["a tunnel or proxy", "GET", "127.0.0.1", { ...good, "x-forwarded-for": "203.0.113.5" }],
    ["another web page", "POST", "127.0.0.1", { ...good, origin: "https://evil.example" }],
    ["another local app", "POST", "127.0.0.1", { ...good, origin: "http://127.0.0.1:3000" }],
    ["a write with no origin", "POST", "127.0.0.1", { host: good.host }],
    ["a cross-site fetch", "GET", "127.0.0.1", { ...good, "sec-fetch-site": "cross-site" }],
  ])("refuses %s", (_label, method, address, headers) => {
    expect(isLocalRequest(method, address, headers)).toBe(false);
  });

  it("answers a refused request with nothing", async () => {
    const status = await new Promise<number>((resolve) => {
      request({ port, host: "127.0.0.1", path: "/__stream/events", headers: { host: "evil.example" } }, (response) => resolve(response.statusCode ?? 0)).end();
    });
    expect(status).toBe(403);
  });

  it("leaves every other path alone", async () => {
    expect((await fetch(`${origin()}/index.html`)).status).toBe(418);
  });
});

describe("the relay", () => {
  it("sends each accepted scene to the output view and reports viewers and missing files", async () => {
    await call("claim", "POST");
    const next = await watch();
    expect(await next()).toEqual(hidden);
    const answer = await (await frame(1, scene("Hello"))).json();
    expect(answer).toEqual({ viewers: 1, missing: ["m-1"] });
    expect(await next()).toEqual(hidden);
    expect((await call("asset/m-1", "PUT", "one", "bytes")).status).toBe(200);
    expect(await (await fetch(`${origin()}/__stream/asset/m-1`)).text()).toBe("bytes");
    expect(await (await frame(2, scene("Hi"))).json()).toEqual({ viewers: 1, missing: [] });
    expect((await next()).caption).toBe("Hi");
  });

  it("ignores a late frame so a pause cannot be undone", async () => {
    await call("claim", "POST");
    await call("asset/m-1", "PUT", "one", "bytes");
    const next = await watch();
    await next();
    await frame(2, hidden);
    expect(await next()).toEqual(hidden);
    await frame(1, scene("late"));
    await frame(3, hidden);
    expect(await next()).toEqual(hidden);
  });

  it("refuses damaged, oversized and unclaimed frames", async () => {
    expect((await frame(1, scene("x"))).status).toBe(409);
    await call("claim", "POST");
    expect((await call("frame", "POST", "one", "{")).status).toBe(400);
    expect((await call("frame", "POST", "one", "null")).status).toBe(400);
    expect((await frame(1, { v: 1, visible: true })).status).toBe(400);
    expect((await call("frame", "POST", "one", "x".repeat(300 * 1024))).status).toBe(413);
    expect((await call("asset/..", "PUT", "one", "bytes")).status).not.toBe(200);
  });

  it("lets the newest window take over and drops the older one's files", async () => {
    await call("claim", "POST", "one");
    await call("asset/m-1", "PUT", "one", "bytes");
    await call("claim", "POST", "two");
    expect((await frame(9, scene("old"), "one")).status).toBe(409);
    expect((await call("release", "POST", "one")).status).toBe(409);
    expect((await fetch(`${origin()}/__stream/asset/m-1`)).status).toBe(404);
  });

  it("does not replay a scene that has gone stale", async () => {
    await call("claim", "POST");
    await call("asset/m-1", "PUT", "one", "bytes");
    await frame(1, scene("old words"));
    clock = 60_000;
    const next = await watch();
    expect(await next()).toEqual(hidden);
  });
});

const pause = (milliseconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, milliseconds));
const stored = async (): Promise<number> => (await fetch(`${origin()}/__stream/asset/m-1`)).status;

async function stream(agent: string): Promise<{ text(): Promise<string>; leave(): void }> {
  const controller = new AbortController();
  open.push(controller);
  const response = await fetch(`${origin()}/__stream/events`, { signal: controller.signal, headers: { "user-agent": agent } });
  const reader = response.body!.getReader();
  return { text: async () => new TextDecoder().decode((await reader.read()).value), leave: () => controller.abort() };
}

async function viewerCount(seq: number): Promise<number> {
  return ((await (await frame(seq, hidden)).json()) as { viewers: number }).viewers;
}

function stalledViewer() {
  const written: string[] = [];
  const response = Object.assign(new EventEmitter(), {
    writableNeedDrain: false,
    writeHead: () => undefined,
    write: (event: string) => written.push(event),
    end: () => undefined,
  });
  const incoming = { method: "GET", socket: { remoteAddress: "127.0.0.1" }, headers: { host: "127.0.0.1:5173" } };
  return { written, response, join: () => relay.handle("events", incoming as unknown as IncomingMessage, response as unknown as ServerResponse) };
}

describe("what the relay keeps and for whom", () => {
  it("drops the character file when nothing is published for a while, and asks for it again", async () => {
    await call("claim", "POST");
    await call("asset/m-1", "PUT", "one", "bytes");
    for (let seq = 1; seq <= 4; seq += 1) {
      await pause(IDLE_MS / 2);
      await frame(seq, scene("still here"));
    }
    expect(await stored()).toBe(200);
    await pause(IDLE_MS * 2);
    expect(await stored()).toBe(404);
    expect(await (await frame(5, scene("back"))).json()).toEqual({ viewers: 0, missing: ["m-1"] });
  });

  it("keeps only the newest picture for a viewer that has stopped reading", async () => {
    await call("claim", "POST");
    const viewer = stalledViewer();
    await viewer.join();
    viewer.response.writableNeedDrain = true;
    for (let seq = 1; seq <= 50; seq += 1) await frame(seq, hidden);
    await call("asset/m-1", "PUT", "one", "bytes");
    await frame(51, scene("older"));
    await frame(52, scene("newest"));
    expect(viewer.written).toHaveLength(1);
    viewer.response.writableNeedDrain = false;
    viewer.response.emit("drain");
    viewer.response.emit("drain");
    expect(viewer.written).toHaveLength(2);
    expect(viewer.written[1]).toContain("newest");
  });

  it("forgets a viewer that goes away", async () => {
    await call("claim", "POST");
    const viewer = await stream("obs");
    await viewer.text();
    expect(await viewerCount(1)).toBe(1);
    viewer.leave();
    await pause(50);
    expect(await viewerCount(2)).toBe(0);
  });

  it("limits one browser to four views and everyone to eight, telling the rest why", async () => {
    await call("claim", "POST");
    for (let index = 0; index < 4; index += 1) expect(await (await stream("browser")).text()).toContain("data: ");
    expect(await (await stream("browser")).text()).toBe("event: full\ndata: {}\n\n");
    for (let index = 0; index < 4; index += 1) expect(await (await stream("obs")).text()).toContain("data: ");
    expect(await (await stream("another")).text()).toBe("event: full\ndata: {}\n\n");
    expect(await viewerCount(1)).toBe(8);
  });

  it("says whether anyone holds the relay when it turns a window away", async () => {
    expect(await (await frame(1, hidden)).json()).toEqual({ held: false });
    await call("claim", "POST", "two");
    expect(await (await frame(2, hidden)).json()).toEqual({ held: true });
  });
});
