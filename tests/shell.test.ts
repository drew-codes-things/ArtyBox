import { describe, expect, it, vi } from "vitest";
import { STORED_API_KEY_KEY, type RoomConfig } from "../src/config";
import { KEY_NOT_KEPT_NOTICE, SHELL_BRIDGE_NAME, ServerNotAllowedError, ShellSession, shellBridge, type ShellBridge } from "../src/shell";

const config: RoomConfig = { baseUrl: "https://brain.example", apiKey: "", model: "arty", vrmUrl: "/x.vrm" };

function fakeBridge(changes: Partial<ShellBridge> = {}) {
  return { ask: vi.fn(() => null), openServer: vi.fn(async () => null), saveKey: vi.fn(async () => true), ...changes };
}

function sessionWith(bridge: ShellBridge, address = config.baseUrl) {
  const notKept = vi.fn();
  return { session: new ShellSession(bridge, () => address, notKept), notKept };
}

describe("shellBridge", () => {
  it("is absent in a normal browser and when a function is missing", () => {
    expect(shellBridge({})).toBeNull();
    expect(shellBridge({ [SHELL_BRIDGE_NAME]: null })).toBeNull();
    expect(shellBridge({ [SHELL_BRIDGE_NAME]: { ask: () => null, openServer: () => null } })).toBeNull();
  });

  it("is used when the desktop app offers all three functions", () => {
    const bridge = fakeBridge();
    expect(shellBridge({ [SHELL_BRIDGE_NAME]: bridge })).toBe(bridge);
  });
});

describe("ShellSession", () => {
  it("opens the server first and brings back the kept key", async () => {
    const bridge = fakeBridge({ openServer: vi.fn(async () => "kept-key") });
    const { session } = sessionWith(bridge);
    expect((await session.open(config)).apiKey).toBe("kept-key");
    expect(bridge.openServer).toHaveBeenCalledWith(config.baseUrl);
    expect(session.getItem(STORED_API_KEY_KEY)).toBe("kept-key");
  });

  it("prefers a key from the page's own settings over the kept one", async () => {
    const { session } = sessionWith(fakeBridge({ openServer: async () => "kept-key" }));
    expect((await session.open({ ...config, apiKey: "set-key" })).apiKey).toBe("set-key");
  });

  it("reports a server the app did not allow", async () => {
    const { session } = sessionWith(fakeBridge({ openServer: async () => Promise.reject(new Error("no")) }));
    await expect(session.open(config)).rejects.toThrow(ServerNotAllowedError);
  });

  it("stops saying the key was not kept once a later key is kept", async () => {
    const saveKey = vi.fn(async () => false);
    const { session, notKept } = sessionWith(fakeBridge({ saveKey }));
    session.setItem(STORED_API_KEY_KEY, "typed-key");
    await vi.waitFor(() => expect(notKept).toHaveBeenCalledOnce());
    expect(session.keyNotice()).toBe(KEY_NOT_KEPT_NOTICE);
    saveKey.mockResolvedValue(true);
    session.setItem(STORED_API_KEY_KEY, "other-key");
    expect(session.keyNotice()).toBeNull();
  });

  it("prefers a key typed in this session, also an empty one", async () => {
    const { session } = sessionWith(fakeBridge({ openServer: async () => "kept-key" }));
    session.setItem(STORED_API_KEY_KEY, "");
    expect((await session.open(config)).apiKey).toBe("");
  });

  it("leaves the key unset when nothing is kept, so the page asks for it", async () => {
    const { session } = sessionWith(fakeBridge());
    expect((await session.open(config)).apiKey).toBe("");
    expect(session.getItem(STORED_API_KEY_KEY)).toBeNull();
  });

  it("hands a new key over with its address and forgets it on request", () => {
    const bridge = fakeBridge();
    const { session } = sessionWith(bridge);
    session.setItem(STORED_API_KEY_KEY, "typed-key");
    expect(bridge.saveKey).toHaveBeenLastCalledWith(config.baseUrl, "typed-key");
    session.removeItem(STORED_API_KEY_KEY);
    expect(bridge.saveKey).toHaveBeenLastCalledWith(config.baseUrl, null);
    expect(session.getItem(STORED_API_KEY_KEY)).toBeNull();
  });

  it.each([["refuses", async () => false], ["fails", async () => Promise.reject(new Error("disk full"))]])("says so when the computer %s to keep the key, and still uses it", async (_name, saveKey) => {
    const { session, notKept } = sessionWith(fakeBridge({ saveKey }));
    session.setItem(STORED_API_KEY_KEY, "typed-key");
    await vi.waitFor(() => expect(notKept).toHaveBeenCalledOnce());
    expect(session.getItem(STORED_API_KEY_KEY)).toBe("typed-key");
  });

  it("keeps a key typed for an unusable address in memory only", () => {
    const bridge = fakeBridge();
    const { session } = sessionWith(bridge, "not an address");
    session.setItem(STORED_API_KEY_KEY, "typed-key");
    expect(bridge.saveKey).not.toHaveBeenCalled();
  });
});
