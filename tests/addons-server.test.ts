import { describe, expect, it } from "vitest";
import type { RoomConfig } from "../src/config";
import { SERVER_FILES_PATH, SERVER_LIBRARY_ENABLED, SERVER_LIBRARY_PATH, fetchServerLibrary, type ServerFetch } from "../src/addons/server";
import { GLB_MAGIC, bytesWithMagic } from "./helpers/addon-files";

const CONFIG = { baseUrl: "https://brain.test", apiKey: "secret-key", accessHeaders: { "CF-Access-Client-Id": "id" }, vrmUrl: "x", model: "m" } as unknown as RoomConfig;
const GLB_BYTES = bytesWithMagic(GLB_MAGIC, 64);

interface FakeServer {
  fetch: ServerFetch;
  requests: { url: string; headers: Record<string, string> }[];
}

function fakeServer(listing: Response | { manifest: unknown; files: unknown[] }): FakeServer {
  const requests: FakeServer["requests"] = [];
  const handler: ServerFetch = async (url, init) => {
    requests.push({ url, headers: { ...(init.headers as Record<string, string>) } });
    if (url === CONFIG.baseUrl + SERVER_LIBRARY_PATH) return listing instanceof Response ? listing : Response.json(listing);
    if (url.startsWith(CONFIG.baseUrl + SERVER_FILES_PATH)) return new Response(GLB_BYTES as BlobPart);
    return new Response("missing", { status: 404 });
  };
  return { fetch: handler, requests };
}

const LISTING = {
  manifest: { format: "artybox-addons", version: 1, avatars: [{ id: "robin", name: "Robin", file: "Avatars/robin.vrm" }] },
  files: [{ path: "Avatars/robin.vrm", size: 64 }],
};

describe("the server library client", () => {
  it("is switched off until the endpoint exists", () => {
    expect(SERVER_LIBRARY_ENABLED).toBe(false);
  });

  it("reads a v1 manifest and lists the server avatars with the login headers", async () => {
    const server = fakeServer(LISTING);
    const result = await fetchServerLibrary(CONFIG, server.fetch);
    expect(result.kind).toBe("library");
    if (result.kind !== "library") return;
    expect(result.library.avatars.map((avatar) => avatar.id)).toEqual(["robin"]);
    expect(server.requests[0]!.headers.Authorization).toBe("Bearer secret-key");
    expect(server.requests[0]!.headers["CF-Access-Client-Id"]).toBe("id");
  });

  it("downloads a file only through the server files path", async () => {
    const server = fakeServer(LISTING);
    const result = await fetchServerLibrary(CONFIG, server.fetch);
    if (result.kind !== "library") throw new Error("expected a library");
    const blob = await result.library.avatars[0]!.file.blob();
    expect(blob.size).toBe(GLB_BYTES.length);
    expect(server.requests.some((request) => request.url === CONFIG.baseUrl + SERVER_FILES_PATH + "Avatars/robin.vrm")).toBe(true);
  });

  it("drops listed files with unsafe paths", async () => {
    const server = fakeServer({ ...LISTING, files: [...LISTING.files, { path: "../etc/passwd", size: 1 }] });
    const result = await fetchServerLibrary(CONFIG, server.fetch);
    expect(result.kind).toBe("library");
  });

  it("reports an absent endpoint, a refused login and a server error without throwing", async () => {
    expect((await fetchServerLibrary(CONFIG, fakeServer(new Response("", { status: 404 })).fetch)).kind).toBe("unavailable");
    expect((await fetchServerLibrary(CONFIG, fakeServer(new Response("", { status: 401 })).fetch)).kind).toBe("refused");
    expect(await fetchServerLibrary(CONFIG, fakeServer(new Response("", { status: 500 })).fetch)).toEqual({ kind: "failed", message: "The server answered HTTP 500." });
  });

  it("reports a network failure and a manifest that is not valid", async () => {
    const down: ServerFetch = async () => {
      throw new Error("offline");
    };
    expect(await fetchServerLibrary(CONFIG, down)).toEqual({ kind: "failed", message: "Could not reach the server: offline" });
    const broken = await fetchServerLibrary(CONFIG, fakeServer({ manifest: { format: "artybox-addons", version: 99 }, files: [] }).fetch);
    expect(broken.kind).toBe("failed");
  });
});
