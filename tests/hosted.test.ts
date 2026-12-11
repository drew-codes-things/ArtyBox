import { describe, expect, it, vi } from "vitest";
import { STORED_API_KEY_KEY, type KeyValueStore } from "../src/config";
import { chatRequest } from "../src/brain";
import {
  ARTY_APP_SETTINGS_KEY,
  STORED_ACCESS_KEY,
  HELD_BODY_HEADER,
  accessHeaders,
  authMode,
  fetchHostedVrm,
  hostedConfig,
  mayPromptForKey,
  nativeBridge,
  nativeConfig,
  readSessionCredentials,
  seedSession,
} from "../src/hosted";

function memoryStore(): KeyValueStore & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    entries,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => void entries.set(key, value),
    removeItem: (key) => void entries.delete(key),
  };
}

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

const PAGE = { pathname: "/artybox/", search: "" };

describe("seedSession", () => {
  it("clears an old key fragment and never reads the key from it", () => {
    const persistent = memoryStore();
    const session = memoryStore();
    const clear = vi.fn();
    const hash = `#arty=${encode({ apiKey: "k-1", accessId: "id-1", accessSecret: "s-1" })}`;
    seedSession({ hash, ...PAGE }, persistent, session, clear);
    expect(clear).toHaveBeenCalledWith("/artybox/");
    expect(readSessionCredentials(session)).toBeNull();
    expect(persistent.entries.size).toBe(0);
  });

  it("keeps the native flag when it clears the fragment", () => {
    const clear = vi.fn();
    seedSession({ hash: "#arty=x", pathname: "/artybox/", search: "?native=1" }, memoryStore(), memoryStore(), clear);
    expect(clear).toHaveBeenCalledWith("/artybox/?native=1");
  });

  it("clears an unreadable fragment without storing anything", () => {
    const session = memoryStore();
    const clear = vi.fn();
    seedSession({ hash: "#arty=%%%", ...PAGE }, memoryStore(), session, clear);
    expect(clear).toHaveBeenCalledOnce();
    expect(session.entries.size).toBe(0);
  });

  it("in native mode keeps no key in the page, even one the web app saved", () => {
    const persistent = memoryStore();
    persistent.setItem(ARTY_APP_SETTINGS_KEY, JSON.stringify({ apiKey: "web-key", accessId: "id", accessSecret: "s" }));
    const session = memoryStore();
    session.setItem(STORED_API_KEY_KEY, "typed-key");
    session.setItem(STORED_ACCESS_KEY, JSON.stringify({ accessId: "id", accessSecret: "s" }));
    seedSession({ hash: "", pathname: "/artybox/", search: "?native=1" }, persistent, session, vi.fn());
    expect(session.entries.size).toBe(0);
  });

  it("leaves a page with no handoff alone", () => {
    const clear = vi.fn();
    seedSession({ hash: "", ...PAGE }, memoryStore(), memoryStore(), clear);
    expect(clear).not.toHaveBeenCalled();
  });

  it("uses the key the Arty web app saved when nothing was handed over", () => {
    const persistent = memoryStore();
    persistent.setItem(ARTY_APP_SETTINGS_KEY, JSON.stringify({ apiKey: "web-key", accessId: "", accessSecret: "" }));
    const session = memoryStore();
    seedSession({ hash: "", ...PAGE }, persistent, session, vi.fn());
    expect(session.getItem(STORED_API_KEY_KEY)).toBe("web-key");
  });

  it("prefers the session key over the web app key", () => {
    const persistent = memoryStore();
    persistent.setItem(ARTY_APP_SETTINGS_KEY, JSON.stringify({ apiKey: "web-key" }));
    const session = memoryStore();
    session.setItem(STORED_API_KEY_KEY, "typed-key");
    seedSession({ hash: "", ...PAGE }, persistent, session, vi.fn());
    expect(session.getItem(STORED_API_KEY_KEY)).toBe("typed-key");
  });

  it("forgets an old access token when the web app key has none", () => {
    const persistent = memoryStore();
    persistent.setItem(ARTY_APP_SETTINGS_KEY, JSON.stringify({ apiKey: "k-2" }));
    const session = memoryStore();
    session.setItem(STORED_ACCESS_KEY, JSON.stringify({ accessId: "old", accessSecret: "old" }));
    seedSession({ hash: "", ...PAGE }, persistent, session, vi.fn());
    expect(session.getItem(STORED_ACCESS_KEY)).toBeNull();
  });

  it("ignores a corrupt web app entry", () => {
    const persistent = memoryStore();
    persistent.setItem(ARTY_APP_SETTINGS_KEY, "{not json");
    const session = memoryStore();
    seedSession({ hash: "", ...PAGE }, persistent, session, vi.fn());
    expect(session.entries.size).toBe(0);
  });
});

describe("hostedConfig", () => {
  it("talks to the page origin and the brain's character route behind the API login", () => {
    const session = memoryStore();
    session.setItem(STORED_API_KEY_KEY, "k-1");
    const config = hostedConfig("https://arty.example/", session);
    expect(config).toMatchObject({ baseUrl: "https://arty.example", apiKey: "k-1", model: "arty", vrmUrl: "/v1/artybox/character" });
  });

  it("has an empty key when nothing was saved", () => {
    expect(hostedConfig("http://192.0.2.1:8081", memoryStore()).apiKey).toBe("");
  });

  it("sends the access headers with every chat request", () => {
    const session = memoryStore();
    session.setItem(STORED_API_KEY_KEY, "k-1");
    session.setItem(STORED_ACCESS_KEY, JSON.stringify({ accessId: "id-1", accessSecret: "s-1" }));
    const [, init] = chatRequest(hostedConfig("https://arty.example", session), [], new AbortController().signal);
    expect(init.headers).toMatchObject({ Authorization: "Bearer k-1", "CF-Access-Client-Id": "id-1", "CF-Access-Client-Secret": "s-1" });
  });
});

describe("accessHeaders", () => {
  it("is empty without a token", () => {
    expect(accessHeaders(null)).toEqual({});
    expect(accessHeaders({ apiKey: "k", accessId: "", accessSecret: "" })).toEqual({});
  });
});

describe("fetchHostedVrm", () => {
  const config = hostedConfig("https://arty.example", Object.assign(memoryStore(), { entries: new Map() }));
  const withKey = { ...config, apiKey: "k-1", accessHeaders: { "CF-Access-Client-Id": "id-1" } };
  const answer = (status: number, body = "") => vi.fn(async () => ({ ok: status < 300, status, blob: async () => new Blob([body]) }));

  it("sends the key and the access headers and returns the file", async () => {
    const fetchImpl = answer(200, "glTF");
    const result = await fetchHostedVrm(withKey, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith("/v1/artybox/character", { headers: { "CF-Access-Client-Id": "id-1", Authorization: "Bearer k-1" }, redirect: "error", cache: "no-store" });
    expect(result.kind).toBe("file");
    if (result.kind === "file") expect(await result.file.text()).toBe("glTF");
  });

  it("asks for the character outside the page folder, so the page's open door never covers it", () => {
    expect(config.vrmUrl.startsWith("/artybox/")).toBe(false);
    expect(config.vrmUrl.startsWith("/v1/")).toBe(true);
  });

  it("never puts the key or the access token in the address", async () => {
    const secretConfig = { ...config, apiKey: "k-secret-1", accessHeaders: { "CF-Access-Client-Id": "id-secret-1", "CF-Access-Client-Secret": "s-secret-1" } };
    const fetchImpl = answer(200, "glTF");
    await fetchHostedVrm(secretConfig, fetchImpl);
    const [url] = fetchImpl.mock.calls[0] as unknown as [string];
    for (const secret of ["k-secret-1", "id-secret-1", "s-secret-1", "#", "?"]) expect(url).not.toContain(secret);
  });

  it("does not follow a redirect, so the key and token never go to a sign-in page", async () => {
    const fetchImpl = answer(200, "glTF");
    await fetchHostedVrm(withKey, fetchImpl);
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.redirect).toBe("error");
  });

  it("reports a missing character", async () => {
    expect(await fetchHostedVrm(withKey, answer(404))).toEqual({ kind: "missing" });
  });

  it("reports a refused key", async () => {
    expect(await fetchHostedVrm(withKey, answer(401))).toEqual({ kind: "refused" });
    expect(await fetchHostedVrm(withKey, answer(403))).toEqual({ kind: "refused" });
  });

  it("reports any other failure with its status", async () => {
    expect(await fetchHostedVrm(withKey, answer(502))).toEqual({ kind: "failed", status: 502 });
  });
});

describe("authMode", () => {
  it("is standalone outside the hosted build, whatever the address says", () => {
    expect(authMode(false, "?native=1")).toBe("standalone");
  });

  it("is native only when the app sets native=1", () => {
    expect(authMode(true, "?native=1")).toBe("native");
    expect(authMode(true, "?x=2&native=1")).toBe("native");
  });

  it.each(["", "?native=0", "?native=true", "?nativ=1", "?native="])("is hosted for %j", (search) => {
    expect(authMode(true, search)).toBe("hosted");
  });

  it("never asks for a key in native mode", () => {
    expect(mayPromptForKey("native")).toBe(false);
    expect(mayPromptForKey("hosted")).toBe(true);
    expect(mayPromptForKey("standalone")).toBe(true);
  });
});

describe("nativeConfig", () => {
  it("holds no key and no access token, so the page sends no Authorization", () => {
    const config = nativeConfig("http://192.0.2.1:8081/", null);
    expect(config).toMatchObject({ baseUrl: "http://192.0.2.1:8081", apiKey: "", vrmUrl: "/v1/artybox/character", accessHeaders: {} });
    const [, init] = chatRequest(config, [], new AbortController().signal);
    expect(Object.keys(init.headers as Record<string, string>)).toEqual(["Content-Type", "Accept"]);
  });

  it("the avatar request carries no key either", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, blob: async () => new Blob(["glTF"]) }));
    await fetchHostedVrm(nativeConfig("https://arty.example", null), fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith("/v1/artybox/character", { headers: {}, redirect: "error", cache: "no-store" });
  });

  it("hands the chat body to the app's bridge and names it in a header", () => {
    const holdBody = vi.fn(() => "held-7");
    const config = nativeConfig("https://arty.example", { holdBody });
    const [, init] = chatRequest({ ...config, model: "arty" }, [{ role: "user", content: "hi" }], new AbortController().signal);
    expect(holdBody).toHaveBeenCalledWith(init.body);
    expect(init.headers).toMatchObject({ [HELD_BODY_HEADER]: "held-7" });
    expect(init.headers).not.toHaveProperty("Authorization");
  });

  it("sends no held-body header when the bridge gives no id", () => {
    const config = nativeConfig("https://arty.example", { holdBody: () => "" });
    const [, init] = chatRequest(config, [], new AbortController().signal);
    expect(init.headers).not.toHaveProperty(HELD_BODY_HEADER);
  });
});

describe("nativeBridge", () => {
  it("finds the app's object only when it can hold a body", () => {
    const holdBody = () => "id";
    expect(nativeBridge({ ArtyBoxNative: { holdBody } })?.holdBody).toBe(holdBody);
    expect(nativeBridge({})).toBeNull();
    expect(nativeBridge({ ArtyBoxNative: { holdBody: "no" } })).toBeNull();
    expect(nativeBridge({ ArtyBoxNative: null })).toBeNull();
  });
});
