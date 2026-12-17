import { afterEach, describe, expect, it, vi } from "vitest";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { AddressInfo } from "node:net";
import { describeFailure, streamChat } from "../src/brain";
import { DEFAULT_MODEL, type KeyValueStore, type RoomConfig } from "../src/config";
import { fetchModels, ModelSelection } from "../src/models";
import { adaptConfig, chooseModel, chooseServer, detectServer, inspectServer, plainWording, fetchModelList, parseServerSetting, readServerChoice, saveServerChoice, STORED_MODEL_KEY, STORED_SERVER_KEY } from "../src/server";
import type { StreamEvent } from "../src/stream";
import { startPlainServer, stopServer, type PlainServer } from "./helpers/plain-server";

const BRAIN_MODULE = pathToFileURL(resolve(dirname(fileURLToPath(import.meta.url)), "../scripts/fake-brain.mjs")).href;

function memoryStore(initial: Record<string, string> = {}): KeyValueStore {
  const entries = new Map(Object.entries(initial));
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => void entries.set(key, value),
    removeItem: (key) => void entries.delete(key),
  };
}

function configFor(baseUrl: string, extra: Partial<RoomConfig> = {}): RoomConfig {
  return { baseUrl, apiKey: "", model: DEFAULT_MODEL, vrmUrl: "/x.vrm", ...extra };
}

const live: PlainServer[] = [];
const liveBrains: import("node:http").Server[] = [];
const realFetch = (url: string, init: RequestInit) => fetch(url, init);

async function plain(options: Parameters<typeof startPlainServer>[0] = {}): Promise<PlainServer> {
  const started = await startPlainServer(options);
  live.push(started);
  return started;
}

async function fakeBrainUrl(): Promise<string> {
  const module = (await import(BRAIN_MODULE)) as { createFakeBrain(options: object): { server: import("node:http").Server } };
  const { server } = module.createFakeBrain({ delayMs: 0, reply: "ok" });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  liveBrains.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(async () => {
  await Promise.all(live.splice(0).map(stopServer));
  await Promise.all(liveBrains.splice(0).map((server) => new Promise((done) => server.close(done))));
});

async function collect(config: RoomConfig): Promise<StreamEvent[]> {
  const events: StreamEvent[] = [];
  for await (const event of streamChat(config, [{ role: "user", content: "hi" }], new AbortController().signal)) events.push(event);
  return events;
}

describe("chatting with a plain OpenAI-style server", () => {
  it("streams text and ends the turn with no Arty report", async () => {
    const server = await plain();
    const events = await collect(configFor(server.url, { model: "plain-7b" }));
    expect(events.filter((event) => event.type === "text").map((event) => (event as { text: string }).text).join("")).toBe("Hello from a plain server");
    expect(events.at(-1)).toEqual({ type: "done", steps: 0 });
    expect(server.requests[0]?.body).toMatchObject({ model: "plain-7b", stream: true });
  });

  it("sends the key as a bearer token and reports a refusal in neutral words", async () => {
    const server = await plain({ apiKey: "secret" });
    await expect(collect(configFor(server.url, { apiKey: "wrong", plain: true }))).rejects.toThrow(/The server refused the key/);
    const events = await collect(configFor(server.url, { apiKey: "secret" }));
    expect(events.some((event) => event.type === "text")).toBe(true);
  });
});

describe("describeFailure for a plain server", () => {
  it("does not name Arty", () => {
    for (const status of [401, 503, 502, 418]) expect(describeFailure(status, true)).not.toMatch(/Arty/);
    expect(describeFailure(503, true)).toMatch(/busy/);
  });

  it("keeps the Arty wording by default", () => {
    expect(describeFailure(401)).toMatch(/Arty refused the key/);
  });
});

describe("model list", () => {
  it("lists the model ids a plain server offers", async () => {
    const server = await plain();
    expect(await fetchModelList(configFor(server.url), realFetch)).toEqual({ kind: "list", ids: ["plain-7b", "plain-13b"], arty: false });
  });

  it("reports a missing list when the server has no /v1/models", async () => {
    const server = await plain({ models: null });
    expect(await fetchModelList(configFor(server.url), realFetch)).toEqual({ kind: "missing" });
  });

  it("reports a refusal and a network failure", async () => {
    const server = await plain({ apiKey: "secret" });
    expect(await fetchModelList(configFor(server.url), realFetch)).toEqual({ kind: "refused" });
    expect(await fetchModelList(configFor("http://127.0.0.1:1"), realFetch)).toEqual({ kind: "failed" });
  });

  it("ignores junk entries and offline ones", async () => {
    const stub = async () => ({ ok: true, status: 200, json: async () => ({ data: [{ id: "a" }, { id: 3 }, null, { id: "" }, { id: "a" }, { id: "off", available: false }] }) });
    expect(await fetchModelList(configFor("http://x"), stub)).toEqual({ kind: "list", ids: ["a"], arty: false });
  });
});

describe("chooseModel", () => {
  it("uses the typed model first", () => {
    expect(chooseModel({ configured: DEFAULT_MODEL, stored: "mine", ids: ["a"] })).toBe("mine");
  });

  it("keeps a model set in the config", () => {
    expect(chooseModel({ configured: "set-by-hand", stored: "", ids: ["a"] })).toBe("set-by-hand");
  });

  it("takes the first listed model when only the default is configured", () => {
    expect(chooseModel({ configured: DEFAULT_MODEL, stored: "", ids: ["a", "b"] })).toBe("a");
  });

  it("asks for a typed name when nothing is known", () => {
    expect(chooseModel({ configured: DEFAULT_MODEL, stored: "", ids: [] })).toBeNull();
  });
});

describe("feature probe", () => {
  it("finds a plain server plain, with or without a model list", async () => {
    const withList = await plain();
    const without = await plain({ models: null });
    expect(await detectServer(configFor(withList.url), realFetch)).toBe("plain");
    expect(await detectServer(configFor(without.url), realFetch)).toBe("plain");
  });

  it("finds the Arty brain by its model list", async () => {
    expect(await detectServer(configFor(await fakeBrainUrl()), realFetch)).toBe("arty");
  });

  it("finds Arty by its character route when the model list says nothing", async () => {
    const stub = async (url: string) =>
      url.endsWith("/v1/models") ? { ok: false, status: 404, json: async () => ({}) } : { ok: true, status: 200, json: async () => ({ characters: [] }) };
    expect(await detectServer(configFor("http://x"), stub)).toBe("arty");
  });

  it("finds Arty by the auto entry in its list", async () => {
    const stub = async () => ({ ok: true, status: 200, json: async () => ({ auto: { id: "auto" }, data: [{ id: "Other" }] }) });
    expect(await detectServer(configFor("http://x"), stub)).toBe("arty");
  });

  it("stays unknown when the server cannot be reached", async () => {
    expect(await detectServer(configFor("http://127.0.0.1:1"), realFetch)).toBe("unknown");
  });

  it("stays unknown when the key is refused", async () => {
    const server = await plain({ apiKey: "secret" });
    expect(await detectServer(configFor(server.url), realFetch)).toBe("unknown");
  });
});

describe("server setting", () => {
  it("parses the three settings and treats anything else as auto", () => {
    expect(parseServerSetting("plain")).toBe("plain");
    expect(parseServerSetting("arty")).toBe("arty");
    expect(parseServerSetting("auto")).toBe("auto");
    expect(parseServerSetting("nonsense")).toBe("auto");
    expect(parseServerSetting(null)).toBe("auto");
  });

  it("lets a manual setting win and treats an unknown probe as Arty", () => {
    expect(chooseServer("plain", "arty")).toBe("plain");
    expect(chooseServer("arty", "plain")).toBe("arty");
    expect(chooseServer("auto", "plain")).toBe("plain");
    expect(chooseServer("auto", "unknown")).toBe("arty");
  });

  it("saves and reads the choice, and forgets an empty model", () => {
    const store = memoryStore();
    saveServerChoice(store, { server: "plain", model: "m" });
    expect(readServerChoice(store)).toEqual({ server: "plain", model: "m" });
    expect(store.getItem(STORED_SERVER_KEY)).toBe("plain");
    saveServerChoice(store, { server: "auto", model: "" });
    expect(store.getItem(STORED_MODEL_KEY)).toBeNull();
    expect(readServerChoice(store)).toEqual({ server: "auto", model: "" });
  });
});

describe("model picker against a plain server", () => {
  it("lists plain entries as available with their ids as names and lets one be chosen", async () => {
    const server = await plain();
    const listed = await fetchModels(configFor(server.url), realFetch);
    expect(listed).toEqual([
      { id: "plain-7b", name: "plain-7b", available: true },
      { id: "plain-13b", name: "plain-13b", available: true },
    ]);
    const config = configFor(server.url, { model: "plain-7b", plain: true });
    const reset = vi.fn();
    expect(new ModelSelection(config, listed, reset).choose("plain-13b")).toBe(true);
    expect(config.model).toBe("plain-13b");
    expect(reset).toHaveBeenCalledOnce();
  });

  it("rejects when the server has no model list", async () => {
    const server = await plain({ models: null });
    await expect(fetchModels(configFor(server.url), realFetch)).rejects.toThrow(/model list/);
  });
});

describe("detection fixes", () => {
  it("treats a server that answers every path with an HTML page as plain", async () => {
    const server = await plain({ spaFallback: true });
    expect(await detectServer(configFor(server.url), realFetch)).toBe("plain");
  });

  it("trusts a plain model list over a character route that answers", async () => {
    const stub = async (url: string) =>
      url.endsWith("/v1/models")
        ? { ok: true, status: 200, json: async () => ({ data: [{ id: "m" }] }) }
        : { ok: true, status: 200, json: async () => ({ characters: [] }) };
    expect(await detectServer(configFor("http://x"), stub)).toBe("plain");
  });

  it("does not take a route answer without a characters array for Arty", async () => {
    const stub = async (url: string) =>
      url.endsWith("/v1/models") ? { ok: false, status: 404, json: async () => ({}) } : { ok: true, status: 200, json: async () => ({ hello: 1 }) };
    expect(await detectServer(configFor("http://x"), stub)).toBe("plain");
  });

  it("does not take an arty model id alone for the Arty brain", async () => {
    const stub = async () => ({ ok: true, status: 200, json: async () => ({ data: [{ id: "arty" }, { id: "arty/x" }] }) });
    expect(await detectServer(configFor("http://x"), stub)).toBe("plain");
  });

  it("gives the route probe a timeout", async () => {
    const signals: unknown[] = [];
    const stub = async (url: string, init: RequestInit) => {
      if (!url.endsWith("/v1/models")) signals.push(init.signal);
      return { ok: false, status: 404, json: async () => ({}) };
    };
    await detectServer(configFor("http://x"), stub);
    expect(signals[0]).toBeInstanceOf(AbortSignal);
  });

  it("asks a plain server for its model list once", async () => {
    const server = await plain();
    const inspected = await inspectServer(configFor(server.url), "auto", realFetch);
    expect(inspected.kind).toBe("plain");
    expect(server.paths.filter((path) => path === "GET /v1/models")).toHaveLength(1);
  });

  it("does not probe at all when the setting is arty", async () => {
    const server = await plain();
    expect((await inspectServer(configFor(server.url), "arty", realFetch)).kind).toBe("arty");
    expect(server.paths).toEqual([]);
  });
});

describe("adaptConfig", () => {
  const base = configFor("http://x");

  it("picks the first listed model for a plain server", () => {
    const adapted = adaptConfig(base, { server: "auto", model: "" }, "plain", { kind: "list", ids: ["a", "b"], arty: false });
    expect(adapted).toEqual({ config: { ...base, model: "a", plain: true }, needsName: false });
  });

  it("asks for a name and leaves the model empty when a plain server names nothing", () => {
    const adapted = adaptConfig(base, { server: "auto", model: "" }, "plain", { kind: "missing" });
    expect(adapted).toEqual({ config: { ...base, model: "", plain: true }, needsName: true });
  });

  it("honours a typed model name with the Arty brain", () => {
    expect(adaptConfig(base, { server: "auto", model: "Heretica" }, "arty", { kind: "failed" })).toEqual({ config: { ...base, model: "Heretica" }, needsName: false });
    expect(adaptConfig(base, { server: "auto", model: "" }, "arty", { kind: "failed" })).toEqual({ config: base, needsName: false });
  });
});

describe("plainWording", () => {
  it("swaps the Arty name for the server", () => {
    expect(plainWording("Arty sent no reply. Try again.")).toBe("The server sent no reply. Try again.");
    expect(plainWording("Arty reported an error")).toBe("The server reported an error");
    expect(plainWording("Something else")).toBe("Something else");
  });
});
