import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MirrorRelay, isLocalRequest, relayMiddleware } from "../build/mirror-relay";
import { PUBLISHER_HEADER } from "../src/mirror/publisher";

let server: Server;
let port = 0;
let clock = 0;
const open: AbortController[] = [];

beforeEach(async () => {
  clock = 0;
  const handle = relayMiddleware(new MirrorRelay(() => clock), "/");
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
