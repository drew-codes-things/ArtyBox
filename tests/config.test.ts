import { describe, expect, it } from "vitest";
import {
  ConfigError,
  DEFAULT_MODEL,
  DEFAULT_VRM_URL,
  MissingBaseUrlError,
  PLACEHOLDER_VRM_URL,
  configFromEnv,
  fallbackVrmUrls,
  insecureKeyWarning,
  loadConfig,
  parseConfig,
  readStoredConnection,
  saveConnection,
  type FetchLike,
  type KeyValueStore,
} from "../src/config";
import { needsKeyPrompt } from "../src/connection";

function memoryStore(): KeyValueStore & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    entries,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => void entries.set(key, value),
    removeItem: (key) => void entries.delete(key),
  };
}

const answering = (status: number, body: unknown): FetchLike => async () => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

describe("parseConfig", () => {
  it("requires a base URL", () => {
    expect(() => parseConfig({})).toThrow(ConfigError);
  });

  it("rejects a base URL without a scheme", () => {
    expect(() => parseConfig({ baseUrl: "arty.local:8787" })).toThrow(/http/);
  });

  it("trims, strips trailing slashes and applies defaults", () => {
    expect(parseConfig({ baseUrl: " http://host:1/// ", apiKey: " k " })).toEqual({
      baseUrl: "http://host:1",
      apiKey: "k",
      model: DEFAULT_MODEL,
      vrmUrl: DEFAULT_VRM_URL,
    });
  });

  it.each(["http://host:1/v1", "http://host:1/v1/", " http://host:1//v1// "])("takes the address with /v1 at the end: %s", (baseUrl) => {
    expect(parseConfig({ baseUrl }).baseUrl).toBe("http://host:1");
  });

  it("leaves a path that only looks like /v1", () => {
    expect(parseConfig({ baseUrl: "http://host:1/api/v10" }).baseUrl).toBe("http://host:1/api/v10");
  });

  it("ignores non-string values", () => {
    expect(parseConfig({ baseUrl: "http://h", apiKey: 5, model: null }).apiKey).toBe("");
  });
});

describe("fallbackVrmUrls", () => {
  it("falls back to the bundled placeholder only for the bundled default", () => {
    expect(fallbackVrmUrls(DEFAULT_VRM_URL)).toEqual([PLACEHOLDER_VRM_URL]);
  });

  it("never swaps a character the owner set for the placeholder", () => {
    expect(fallbackVrmUrls("/my-own/character.vrm")).toEqual([]);
  });
});

describe("loadConfig", () => {
  it("reads the local file", async () => {
    const config = await loadConfig({}, answering(200, { baseUrl: "http://file", apiKey: "a" }));
    expect(config.baseUrl).toBe("http://file");
  });

  it("falls back to env when the file is missing", async () => {
    const config = await loadConfig({ VITE_ARTY_BASE_URL: "http://env", VITE_ARTY_MODEL: "m" }, answering(404, null));
    expect(config).toMatchObject({ baseUrl: "http://env", model: "m" });
  });

  it("never reads the API key from the build environment", async () => {
    const config = await loadConfig({ VITE_ARTY_BASE_URL: "http://env", VITE_ARTY_API_KEY: "leaky" }, answering(404, null));
    expect(config.apiKey).toBe("");
    expect(configFromEnv({ VITE_ARTY_API_KEY: "leaky" })).not.toHaveProperty("apiKey");
  });

  it("uses the stored connection ahead of env and behind the file", async () => {
    const stored = { baseUrl: "http://stored", apiKey: "typed" };
    expect(await loadConfig({ VITE_ARTY_BASE_URL: "http://env" }, answering(404, null), stored)).toMatchObject({ baseUrl: "http://stored", apiKey: "typed" });
    expect(await loadConfig({}, answering(200, { baseUrl: "http://file" }), stored)).toMatchObject({ baseUrl: "http://file", apiKey: "typed" });
  });

  it("reports a missing base URL with its own error type", async () => {
    await expect(loadConfig({}, answering(404, null))).rejects.toThrow(MissingBaseUrlError);
  });

  it("fails clearly on a config file that is JSON by type but broken", async () => {
    const broken: FetchLike = async () => ({
      ok: true,
      status: 200,
      json: async () => Promise.reject(new SyntaxError("Unexpected token")),
      headers: { get: () => "application/json" },
    });
    await expect(loadConfig({ VITE_ARTY_BASE_URL: "http://env" }, broken)).rejects.toThrow(/not valid JSON/);
  });

  it("lets the file win over env per field", async () => {
    const config = await loadConfig({ VITE_ARTY_BASE_URL: "http://env", VITE_ARTY_MODEL: "m-env" }, answering(200, { baseUrl: "http://file" }));
    expect(config).toMatchObject({ baseUrl: "http://file", model: "m-env" });
  });

  it("treats an HTML fallback page as no file", async () => {
    const html: FetchLike = async () => ({
      ok: true,
      status: 200,
      json: async () => Promise.reject(new SyntaxError("x")),
      headers: { get: () => "text/html" },
    });
    const config = await loadConfig({ VITE_ARTY_BASE_URL: "http://env" }, html);
    expect(config.baseUrl).toBe("http://env");
  });

  it("fails clearly with neither source", async () => {
    await expect(loadConfig({}, answering(404, null))).rejects.toThrow(/brain address/);
  });

  it("fails on a server error reading the file", async () => {
    await expect(loadConfig({}, answering(500, null))).rejects.toThrow(/HTTP 500/);
  });

  it("fails when the file is not an object", async () => {
    await expect(loadConfig({}, answering(200, [1]))).rejects.toThrow(/JSON object/);
  });

  it("wraps a network failure", async () => {
    const broken: FetchLike = async () => {
      throw new Error("offline");
    };
    await expect(loadConfig({}, broken)).rejects.toThrow(/offline/);
  });
});

describe("stored connection", () => {
  it("keeps the base URL persistently and the key for the session only", () => {
    const persistent = memoryStore();
    const session = memoryStore();
    saveConnection(persistent, session, { baseUrl: "https://arty.example", apiKey: "typed-key" });
    expect([...persistent.entries.values()]).toEqual(["https://arty.example"]);
    expect([...session.entries.values()]).toEqual(["typed-key"]);
    expect(readStoredConnection(persistent, session)).toEqual({ baseUrl: "https://arty.example", apiKey: "typed-key" });
  });

  it.each(["http://host:1/", "http://host:1/v1"])("saves %s as the address the config has, so the key is asked for again", (baseUrl) => {
    const persistent = memoryStore();
    saveConnection(persistent, memoryStore(), { baseUrl, apiKey: "" });
    expect(needsKeyPrompt(parseConfig({ baseUrl }), persistent, memoryStore())).toBe(true);
  });

  it("reads empty values from empty stores", () => {
    expect(readStoredConnection(memoryStore(), memoryStore())).toEqual({ baseUrl: "", apiKey: "" });
  });
});

describe("insecureKeyWarning", () => {
  const base = { apiKey: "k", model: "m", vrmUrl: "/v" };

  it("warns about a key sent over plain http to a non-loopback host", () => {
    expect(insecureKeyWarning({ ...base, baseUrl: "http://brain.example:8080" })).toMatch(/plain http/);
  });

  it("stays quiet for loopback, https and an absent key", () => {
    expect(insecureKeyWarning({ ...base, baseUrl: "http://127.0.0.1:8787" })).toBeNull();
    expect(insecureKeyWarning({ ...base, baseUrl: "http://localhost:8787" })).toBeNull();
    expect(insecureKeyWarning({ ...base, baseUrl: "https://arty.example" })).toBeNull();
    expect(insecureKeyWarning({ ...base, apiKey: "", baseUrl: "http://brain.example" })).toBeNull();
  });
});
