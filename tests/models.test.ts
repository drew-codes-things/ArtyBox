import { describe, expect, it, vi } from "vitest";
import { fetchModels, ModelSelection, parseModels } from "../src/models";
import { chatRequest } from "../src/brain";

const config = { baseUrl: "https://arty.example", apiKey: "private-key", model: "arty", vrmUrl: "", accessHeaders: { "CF-Access-Client-Id": "access-id" } };
const listing = { data: [{ id: "Arty", name: "Arty" }, { id: "own/Heretica", name: "Heretica (private)" }, { id: "arty/offline", available: false }] };

describe("brain model choices", () => {
  it("includes private personas, auto and offline models", () => {
    expect(parseModels({ ...listing, auto: { id: "auto", name: "Arty Auto" } })).toEqual([
      { id: "auto", name: "Arty Auto", available: true },
      { id: "Arty", name: "Arty", available: true },
      { id: "own/Heretica", name: "Heretica (private)", available: true },
      { id: "arty/offline", name: "arty/offline", available: false },
    ]);
  });

  it("rejects malformed entries and duplicate ids", () => {
    expect(parseModels({ data: [null, {}, { id: 1 }, { id: "" }, { id: "Arty" }, { id: "Arty", name: "Duplicate" }] })).toEqual([{ id: "Arty", name: "Arty", available: true }]);
    for (const raw of [null, [], "x", { data: {} }]) expect(parseModels(raw)).toEqual([]);
  });

  it("lists models using the connection credentials without following redirects", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify(listing)));
    expect(await fetchModels(config, fetcher as typeof fetch)).toHaveLength(3);
    expect(fetcher).toHaveBeenCalledWith("https://arty.example/v1/models", expect.objectContaining({
      headers: { Accept: "application/json", Authorization: "Bearer private-key", "CF-Access-Client-Id": "access-id" },
      redirect: "error", cache: "no-store",
    }));
  });

  it("reports refused credentials and server errors", async () => {
    for (const status of [401, 503]) {
      await expect(fetchModels(config, (async () => new Response("no", { status })) as typeof fetch)).rejects.toThrow(/model list/);
    }
  });
});

describe("switching the AI model", () => {
  it("stops the old reply and clears its messages before using Heretica", () => {
    const history = [{ role: "user", content: "Arty private conversation" }];
    const stop = vi.fn(() => history.push({ role: "assistant", content: "partial reply" }));
    const selection = new ModelSelection(config, parseModels(listing), () => { stop(); history.length = 0; });
    expect(selection.choose("own/Heretica")).toBe(true);
    expect(stop).toHaveBeenCalledOnce();
    expect(history).toEqual([]);
    const [, request] = chatRequest(config, [], new AbortController().signal);
    expect(JSON.parse(request.body as string).model).toBe("own/Heretica");
  });

  it("refuses missing and offline models without changing the current conversation", () => {
    const reset = vi.fn();
    const current = { ...config, model: "Arty" };
    const selection = new ModelSelection(current, parseModels(listing), reset);
    for (const id of ["unknown", "arty/offline", "Arty"]) expect(selection.choose(id)).toBe(false);
    expect(reset).not.toHaveBeenCalled();
    expect(current.model).toBe("Arty");
  });
});
