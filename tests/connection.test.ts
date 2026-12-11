import { describe, expect, it } from "vitest";
import { STORED_API_KEY_KEY, STORED_BASE_URL_KEY, type KeyValueStore, type RoomConfig } from "../src/config";
import { forgetConnection, forgetKey, isKeyRefusal, keyToKeepWhenAddressChanges, needsKeyPrompt, saveKey } from "../src/connection";
import { BrainError } from "../src/brain";

function memoryStore(initial: Record<string, string> = {}): KeyValueStore {
  const entries = new Map(Object.entries(initial));
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => void entries.set(key, value),
    removeItem: (key) => void entries.delete(key),
  };
}

const config: RoomConfig = { baseUrl: "https://arty.example", apiKey: "", model: "arty", vrmUrl: "/x.vrm" };

describe("needsKeyPrompt", () => {
  it("asks for the key in a new session that has a saved address and no key", () => {
    expect(needsKeyPrompt(config, memoryStore({ [STORED_BASE_URL_KEY]: config.baseUrl }), memoryStore())).toBe(true);
  });

  it("does not ask when the session already answered, even with an empty key", () => {
    const session = memoryStore({ [STORED_API_KEY_KEY]: "" });
    expect(needsKeyPrompt(config, memoryStore({ [STORED_BASE_URL_KEY]: config.baseUrl }), session)).toBe(false);
  });

  it("does not ask when a key is already configured", () => {
    expect(needsKeyPrompt({ ...config, apiKey: "k" }, memoryStore({ [STORED_BASE_URL_KEY]: config.baseUrl }), memoryStore())).toBe(false);
  });

  it("does not ask when the address came from the file or env rather than the saved one", () => {
    expect(needsKeyPrompt(config, memoryStore(), memoryStore())).toBe(false);
  });
});

describe("forgetting", () => {
  it("forgets only the key", () => {
    const persistent = memoryStore({ [STORED_BASE_URL_KEY]: "https://a" });
    const session = memoryStore({ [STORED_API_KEY_KEY]: "k" });
    forgetKey(session);
    expect(session.getItem(STORED_API_KEY_KEY)).toBeNull();
    expect(persistent.getItem(STORED_BASE_URL_KEY)).toBe("https://a");
  });

  it("forgets the address and the key", () => {
    const persistent = memoryStore({ [STORED_BASE_URL_KEY]: "https://a" });
    const session = memoryStore({ [STORED_API_KEY_KEY]: "k" });
    forgetConnection(persistent, session);
    expect(persistent.getItem(STORED_BASE_URL_KEY)).toBeNull();
    expect(session.getItem(STORED_API_KEY_KEY)).toBeNull();
  });

  it("saves a key for the session", () => {
    const session = memoryStore();
    saveKey(session, "k");
    expect(session.getItem(STORED_API_KEY_KEY)).toBe("k");
  });
});

describe("isKeyRefusal", () => {
  it("recognises a refused key and nothing else", () => {
    expect(isKeyRefusal(new BrainError(401, "x"))).toBe(true);
    expect(isKeyRefusal(new BrainError(403, "x"))).toBe(true);
    expect(isKeyRefusal(new BrainError(503, "x"))).toBe(false);
    expect(isKeyRefusal(new Error("x"))).toBe(false);
    expect(isKeyRefusal(null)).toBe(false);
  });
});

describe("keyToKeepWhenAddressChanges", () => {
  it("keeps the session key for the same brain", () => {
    expect(keyToKeepWhenAddressChanges("https://arty.example/v1", "https://arty.example", "k")).toBe("k");
  });

  it("drops the key when the host changes", () => {
    expect(keyToKeepWhenAddressChanges("https://arty.example", "https://friend.example", "k")).toBe("");
  });

  it("drops the key when only the port or scheme changes", () => {
    expect(keyToKeepWhenAddressChanges("http://127.0.0.1:8788", "http://127.0.0.1:8789", "k")).toBe("");
    expect(keyToKeepWhenAddressChanges("https://arty.example", "http://arty.example", "k")).toBe("");
  });

  it("drops the key when either address is not a valid address", () => {
    expect(keyToKeepWhenAddressChanges("", "https://arty.example", "k")).toBe("");
    expect(keyToKeepWhenAddressChanges("https://arty.example", "arty.example", "k")).toBe("");
  });

  it("returns an empty key when there was none", () => {
    expect(keyToKeepWhenAddressChanges("https://arty.example", "https://arty.example", null)).toBe("");
  });
});
