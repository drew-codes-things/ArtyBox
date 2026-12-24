import { describe, expect, it } from "vitest";
import { BrainError, chatRequest, describeFailure, streamChat } from "../src/brain";
import type { RoomConfig } from "../src/config";

const config: RoomConfig = { baseUrl: "http://brain:1", apiKey: "secret", model: "arty", vrmUrl: "/x.vrm" };

function bytesResponse(parts: Uint8Array[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });
  return new Response(body, { status: 200 });
}

function sseResponse(parts: string[]): Response {
  const encoder = new TextEncoder();
  return bytesResponse(parts.map((part) => encoder.encode(part)));
}

async function collect(fetchImpl: () => Promise<Response>) {
  const events = [];
  for await (const event of streamChat(config, [], new AbortController().signal, fetchImpl as unknown as typeof fetch)) events.push(event);
  return events;
}

describe("chatRequest", () => {
  it("posts an OpenAI-shaped streaming request with the bearer key", () => {
    const [url, init] = chatRequest(config, [{ role: "user", content: "hi" }], new AbortController().signal);
    expect(url).toBe("http://brain:1/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer secret");
    expect(JSON.parse(init.body as string)).toEqual({ model: "arty", messages: [{ role: "user", content: "hi" }], stream: true, arty_tool_names: true });
  });

  it("adds the tag marker and outfit ids only for an Arty server", () => {
    const body = (extra: object) => JSON.parse(chatRequest({ ...config, ...extra }, [], new AbortController().signal)[1].body as string);
    expect(body({ outfitIds: ["evening"] }).reply_tags).toEqual({ version: 1, outfits: ["evening"] });
    expect(body({ outfitIds: [] }).reply_tags).toEqual({ version: 1, outfits: [] });
    expect(body({ outfitIds: ["evening"], plain: true })).not.toHaveProperty("reply_tags");
    expect(body({})).not.toHaveProperty("reply_tags");
  });

  it("asks only an Arty server to name the tools it runs", () => {
    const body = (extra: object) => JSON.parse(chatRequest({ ...config, ...extra }, [], new AbortController().signal)[1].body as string);
    expect(body({}).arty_tool_names).toBe(true);
    expect(body({ toolsOff: true }).arty_tool_names).toBe(true);
    expect(body({ plain: true })).not.toHaveProperty("arty_tool_names");
  });

  it("says it can show moves only when told so, and leaves the field out otherwise", () => {
    const body = (extra: object) => chatRequest({ ...config, ...extra }, [], new AbortController().signal)[1].body as string;
    expect(JSON.parse(body({ outfitIds: [], moves: true })).reply_tags).toEqual({ version: 1, outfits: [], moves: true });
    expect(body({ outfitIds: [], moves: false })).toBe('{"model":"arty","messages":[],"stream":true,"reply_tags":{"version":1,"outfits":[]},"arty_tool_names":true}');
    expect(body({ moves: true })).not.toContain("moves");
  });

  it("sends a plain server the same bytes whether or not a move could be shown", () => {
    const [, init] = chatRequest({ ...config, plain: true, outfitIds: ["evening"], moves: true }, [], new AbortController().signal);
    expect(init.body).toBe('{"model":"arty","messages":[],"stream":true}');
  });

  it("omits Authorization without a key", () => {
    const [, init] = chatRequest({ ...config, apiKey: "" }, [], new AbortController().signal);
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it("does not follow a redirect, so the key and access token never go to another page", () => {
    const [url, init] = chatRequest({ ...config, accessHeaders: { "CF-Access-Client-Secret": "s-secret" } }, [], new AbortController().signal);
    expect(init.redirect).toBe("error");
    expect(url).not.toContain("secret");
  });
});

describe("streamChat", () => {
  it("yields parsed events across chunk boundaries", async () => {
    const line = `data: ${JSON.stringify({ choices: [{ delta: { content: "Hi" } }] })}\n\n`;
    const fetchImpl = async () => sseResponse([line.slice(0, 10), line.slice(10), "data: [DONE]\n\n"]);
    const events = [];
    for await (const event of streamChat(config, [], new AbortController().signal, fetchImpl as unknown as typeof fetch)) events.push(event);
    expect(events).toEqual([{ type: "text", text: "Hi" }]);
  });

  it("says what to check when the server cannot be reached", async () => {
    const run = async (failure: Error) => {
      const fetchImpl = async () => Promise.reject(failure);
      for await (const event of streamChat(config, [], new AbortController().signal, fetchImpl as unknown as typeof fetch)) void event;
    };
    await expect(run(new TypeError("Failed to fetch"))).rejects.toThrow(/cannot be reached.*address.*CORS/);
    await expect(run(new TypeError("Failed to fetch"))).rejects.toThrow(BrainError);
    await expect(run(new DOMException("stopped", "AbortError"))).rejects.toThrow("stopped");
  });

  it("throws a BrainError with a readable message on HTTP failure", async () => {
    const fetchImpl = async () => new Response("nope", { status: 401 });
    const run = async () => {
      for await (const event of streamChat(config, [], new AbortController().signal, fetchImpl as unknown as typeof fetch)) void event;
    };
    await expect(run()).rejects.toThrow(BrainError);
    await expect(run()).rejects.toThrow(/refused the key/);
  });

  it("describes busy and unreachable servers", () => {
    expect(describeFailure(503)).toMatch(/busy/);
    expect(describeFailure(502)).toMatch(/not answering/);
  });

  it("decodes a multi-byte character split across network reads", async () => {
    const bytes = new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "caf\u00e9 \u{1F600}!" } }] })}\n\n`);
    const eAcute = bytes.indexOf(0xc3);
    const emoji = bytes.indexOf(0xf0);
    const cuts = [eAcute + 1, emoji + 1, emoji + 3];
    const parts = [bytes.slice(0, cuts[0]), bytes.slice(cuts[0], cuts[1]), bytes.slice(cuts[1], cuts[2]), bytes.slice(cuts[2])];
    expect(await collect(async () => bytesResponse(parts))).toEqual([{ type: "text", text: "caf\u00e9 \u{1F600}!" }]);
  });

  it("ignores data after the DONE marker", async () => {
    const after = `data: ${JSON.stringify({ choices: [{ delta: { content: "AFTER" } }] })}\n\n`;
    expect(await collect(async () => sseResponse(["data: [DONE]\n\n", after]))).toEqual([]);
  });

  it("stops reading and cancels the body at the DONE marker even if the server keeps the connection open", async () => {
    let cancelled = false;
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "Hi" } }] })}\n\ndata: [DONE]\n\n`));
      },
      cancel() {
        cancelled = true;
      },
    });
    const finished = collect(async () => new Response(body, { status: 200 }));
    const outcome = await Promise.race([finished, new Promise((resolve) => setTimeout(() => resolve("still reading"), 1000))]);
    expect(outcome).toEqual([{ type: "text", text: "Hi" }]);
    expect(cancelled).toBe(true);
  });

  it("cancels the body of a failed response", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull() {},
      cancel() {
        cancelled = true;
      },
    });
    const fetchImpl = async () => new Response(body, { status: 500 });
    await expect(collect(fetchImpl)).rejects.toThrow(BrainError);
    expect(cancelled).toBe(true);
  });

  it("surfaces an error frame in any shape", async () => {
    const frames = [{ error: "overloaded" }, { error: { code: 500 } }];
    for (const frame of frames) {
      const events = await collect(async () => sseResponse([`data: ${JSON.stringify(frame)}\n\n`]));
      expect(events).toHaveLength(1);
      expect(events[0].type).toBe("error");
    }
  });
});
