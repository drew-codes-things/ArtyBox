import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RoomConfig } from "../src/config";
import { FILE_TYPES } from "../src/addons/format";
import { FILE_TIMEOUT_MS } from "../src/download";
import { DownloadStoppedError, MAX_SERVER_LIST_BYTES, OWN_PAGE_HEADER, SERVER_LIBRARY_PATH, SERVER_LIST_TIMEOUT_MS, ServerFileError, fetchServerOffer, parseServerOffer, type ServerFetch, type ServerOffer } from "../src/addons/server";
import { GLB_MAGIC, bytesWithMagic } from "./helpers/addon-files";
import { endlessBody } from "./helpers/slow-body";

const CONFIG: RoomConfig = { baseUrl: "https://brain.test", apiKey: "secret-key", accessHeaders: { "CF-Access-Client-Id": "id" }, vrmUrl: "x", model: "m" };
const GLB_BYTES = bytesWithMagic(GLB_MAGIC, 64);
const HAT = { id: "hat", name: "Top hat", kind: "item", size: 64, file: "hat.glb", licence: "CC BY 4.0", author: "Robin" };
const DANCE = { id: "dance", name: "Dance", kind: "animation", size: 64, file: "dance.vrma", licence: "", author: "" };
const LISTING = { addons: [HAT, DANCE], skipped: [{ name: "huge.glb", reason: "It is over 256 MB.", size: 300_000_000 }], manifest: null };
const MB = 1024 * 1024;
const never = (): AbortSignal => new AbortController().signal;

interface Call {
  url: string;
  init: RequestInit;
}

function fakeServer(listing: (signal: AbortSignal) => Response, file: (signal: AbortSignal) => Response = () => new Response(GLB_BYTES as BlobPart)): { fetch: ServerFetch; calls: Call[] } {
  const calls: Call[] = [];
  const answer: ServerFetch = async (url, init) => {
    calls.push({ url, init });
    return url === CONFIG.baseUrl + SERVER_LIBRARY_PATH ? listing(init.signal!) : file(init.signal!);
  };
  return { fetch: answer, calls };
}

function parsed(raw: unknown): ServerOffer {
  const offer = parseServerOffer(raw, async () => new Blob());
  if (!offer) throw new Error("expected an offer");
  return offer;
}

async function offerFrom(server: { fetch: ServerFetch }, stop: () => AbortSignal = never): Promise<ServerOffer> {
  const answer = await fetchServerOffer(CONFIG, stop, never(), server.fetch);
  if (answer.kind !== "offer") throw new Error(`expected an offer, got ${answer.kind}`);
  return answer.offer;
}

describe("the list of the server", () => {
  it("gives items and animations with their licence and author, and downloads none of them", async () => {
    const server = fakeServer(() => Response.json(LISTING));
    const offer = await offerFrom(server);
    expect(offer.items.map(({ id, name, credit }) => [id, name, credit])).toEqual([["hat", "Top hat", "Licence: CC BY 4.0, by Robin"]]);
    expect(offer.animations.map(({ id, name, credit }) => [id, name, credit])).toEqual([["dance", "Dance", "Licence: not given"]]);
    expect(server.calls.map((call) => call.url)).toEqual(["https://brain.test/v1/artybox/addons"]);
  });

  it("asks for the list and a file with the key, the own page header and no redirects", async () => {
    const server = fakeServer(() => Response.json(LISTING));
    const offer = await offerFrom(server);
    const blob = await offer.items[0]!.file.blob();
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(GLB_BYTES);
    expect(server.calls.map((call) => call.url)).toEqual(["https://brain.test/v1/artybox/addons", "https://brain.test/v1/artybox/addons/hat"]);
    for (const { init } of server.calls) {
      expect(init.headers).toEqual({ Authorization: "Bearer secret-key", "CF-Access-Client-Id": "id", [OWN_PAGE_HEADER]: "1" });
      expect([init.redirect, init.cache]).toEqual(["error", "no-store"]);
    }
    expect(OWN_PAGE_HEADER).toBe("X-ArtyBox-Own-Page");
  });

  it("names the skipped files with their reasons", () => {
    expect(parsed(LISTING).skipped).toEqual([{ kind: "file", label: "huge.glb", reason: "It is over 256 MB." }]);
    expect(parsed({ addons: [], skipped: [{ name: "odd.glb" }] }).skipped).toEqual([{ kind: "file", label: "odd.glb", reason: "The server gave no reason." }]);
  });

  it("says plainly that a file is over the limit of the page, and offers one that is exactly at it", () => {
    const sized = (entry: typeof HAT, id: string, size: number) => ({ ...entry, id, name: id, size });
    const { item, animation } = FILE_TYPES;
    const addons = [sized(HAT, "hat", item.maxBytes), sized(HAT, "big-hat", item.maxBytes + 1), sized(DANCE, "dance", animation.maxBytes), sized(DANCE, "big-dance", animation.maxBytes + 1)];
    const offer = parsed({ addons });
    expect(offer.items.map((entry) => entry.id)).toEqual(["hat"]);
    expect(offer.animations.map((entry) => entry.id)).toEqual(["dance"]);
    expect(offer.skipped).toEqual([
      { kind: "item", label: "big-hat", reason: "It is 33 MB, and this page loads at most 32 MB." },
      { kind: "animation", label: "big-dance", reason: "It is 9 MB, and this page loads at most 8 MB." },
    ]);
  });

  it.each([
    ["an id that could leave the route", { id: "../memory" }, "The server gave it an id ArtyBox cannot use."],
    ["an id in capitals", { id: "HAT" }, "The server gave it an id ArtyBox cannot use."],
    ["a kind it does not know", { kind: "scene" }, "ArtyBox does not know this kind of add-on."],
    ["the wrong type of file", { file: "hat.vrm" }, "hat.vrm is not an allowed item file. Expected .glb."],
    ["a path out of the folder", { file: "../hat.glb" }, "The file path goes to a parent folder."],
  ])("leaves out an entry with %s and says why", (_case, change, reason) => {
    const offer = parsed({ addons: [{ ...HAT, ...change }] });
    expect(offer.items).toEqual([]);
    expect(offer.skipped.map((entry) => [entry.label, entry.reason])).toEqual([["Top hat", reason]]);
  });

  it("uses the first of two entries with one id", () => {
    const offer = parsed({ addons: [HAT, { ...HAT, name: "Other hat" }] });
    expect(offer.items.map((entry) => entry.name)).toEqual(["Top hat"]);
    expect(offer.skipped.map((entry) => [entry.label, entry.reason])).toEqual([["Other hat", "Its id hat is used twice."]]);
  });

  it("takes hidden characters and line breaks out of every text it shows", () => {
    const offer = parsed({ addons: [{ ...HAT, name: "Top\u202e hat\n", licence: "CC\u200b0", author: "Ro\u0007bin" }], skipped: [{ name: "a\u202eb.glb", reason: "too\nbig" }] });
    expect([offer.items[0]!.name, offer.items[0]!.credit]).toEqual(["Top hat", "Licence: CC0, by Robin"]);
    expect(offer.skipped).toEqual([{ kind: "file", label: "ab.glb", reason: "too big" }]);
  });

  it("offers at most 200 of a kind and says that the rest are left out", () => {
    const addons = Array.from({ length: 203 }, (_, index) => ({ ...HAT, id: `hat-${index}`, name: `Hat ${index}` }));
    const offer = parsed({ addons: [...addons, DANCE] });
    expect([offer.items.length, offer.animations.length]).toEqual([200, 1]);
    expect(offer.skipped).toEqual([{ kind: "item", label: "Hat 200", reason: "More than 200 item files, the rest were ignored." }]);
  });

  it("says how many entries after the first 2000 were not read", () => {
    const odd = Array.from({ length: 2037 }, () => ({ name: "odd" }));
    expect(parsed({ addons: odd }).skipped[0]).toEqual({ kind: "file", label: "The list on the server", reason: "Only the first 2000 entries were read, 37 more were ignored." });
    expect(parsed({ addons: [], skipped: odd.slice(0, 2001) }).skipped[0]).toEqual({ kind: "file", label: "The skipped files on the server", reason: "Only the first 2000 entries were read, 1 more were ignored." });
    expect(parsed({ addons: odd.slice(0, 2000) }).skipped[0]!.label).toBe("odd");
  });

  it("cuts long texts by whole characters", () => {
    const long = (count: number) => "\u{1f3a9}".repeat(count);
    const offer = parsed({ addons: [{ ...HAT, name: long(81), licence: long(121), author: long(121) }], skipped: [{ name: long(241), reason: long(201) }] });
    expect([offer.items[0]!.name, offer.items[0]!.credit]).toEqual([long(80), `Licence: ${long(120)}, by ${long(120)}`]);
    expect(offer.skipped).toEqual([{ kind: "file", label: long(240), reason: long(200) }]);
  });

  it("is read up to 1 MB and stopped there, however long it is", async () => {
    const full = JSON.stringify(LISTING);
    const listing = (size: number) => fakeServer(() => new Response(full.padEnd(size)));
    expect((await fetchServerOffer(CONFIG, never, never(), listing(MAX_SERVER_LIST_BYTES).fetch)).kind).toBe("offer");
    expect(await fetchServerOffer(CONFIG, never, never(), listing(MAX_SERVER_LIST_BYTES + 1).fetch)).toEqual({ kind: "tooLong" });
    const endless = endlessBody(MB / 4);
    const server = fakeServer(endless.response);
    expect(await fetchServerOffer(CONFIG, never, never(), server.fetch)).toEqual({ kind: "tooLong" });
    expect([endless.sent(), server.calls[0]!.init.signal!.aborted]).toEqual([1.25 * MB, true]);
  });

  it("places an item as the manifest of the folder says, by file or by id", () => {
    const attach = { bone: "neck", position: [0, 0.1, 0], rotation: [0, 0, 0], scale: 2 };
    const manifest = { format: "artybox-addons", version: 1, items: [{ id: "other", name: "Hat", file: "HAT.glb", attach }, { id: "scarf", name: "Scarf", file: "Items/scarf.glb", attach }] };
    const offer = parsed({ addons: [HAT, { ...HAT, id: "scarf", file: "scarf.glb" }, { ...HAT, id: "ring", file: "ring.glb" }], manifest });
    expect(offer.items.map((entry) => [entry.id, entry.attach.bone, entry.attach.scale])).toEqual([["hat", "neck", 2], ["scarf", "neck", 2], ["ring", "head", 1]]);
  });

  it("still offers the items when the manifest is too new, and says so", () => {
    const offer = parsed({ addons: [HAT], manifest: { format: "artybox-addons", version: 99 } });
    expect(offer.items[0]!.attach.bone).toBe("head");
    expect(offer.skipped[0]!.reason).toContain("format version 99");
  });

  it.each([
    [404, { kind: "unavailable" }],
    [405, { kind: "unavailable" }],
    [401, { kind: "refused" }],
    [403, { kind: "refused" }],
    [500, { kind: "failed", status: 500 }],
  ])("reads HTTP %i without throwing", async (status, answer) => {
    expect(await fetchServerOffer(CONFIG, never, never(), fakeServer(() => new Response("", { status })).fetch)).toEqual(answer);
  });

  it("takes an answer that is not a list for a server without one, and no answer for a lost connection", async () => {
    expect(await fetchServerOffer(CONFIG, never, never(), fakeServer(() => new Response("<html>")).fetch)).toEqual({ kind: "unavailable" });
    expect(await fetchServerOffer(CONFIG, never, never(), async () => Promise.reject(new TypeError("Failed to fetch")))).toEqual({ kind: "silent" });
  });
});

describe("a server that never answers", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is given up after ten seconds", async () => {
    vi.useFakeTimers();
    const asking = fetchServerOffer(CONFIG, never, never(), (_url, init) => new Promise((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(new Error("stopped")))));
    const outcome = vi.fn();
    void asking.then(outcome);
    await vi.advanceTimersByTimeAsync(SERVER_LIST_TIMEOUT_MS - 1);
    expect(outcome).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(outcome).toHaveBeenCalledWith({ kind: "silent" });
  });

  it("is given up in the middle of a file after ten minutes in all, with a sentence", async () => {
    const offer = await offerFrom(fakeServer(() => Response.json(LISTING), endlessBody(1, 1000).response));
    vi.useFakeTimers();
    const outcome = vi.fn();
    void offer.items[0]!.file.blob().catch(outcome);
    await vi.advanceTimersByTimeAsync(FILE_TIMEOUT_MS - 1);
    expect(outcome).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(outcome).toHaveBeenCalledWith(new ServerFileError("It took longer than 10 minutes, so it was stopped."));
  });
});

describe("a file of the server", () => {
  it.each([
    ["is gone", () => new Response("", { status: 404 }), "The server no longer has this file."],
    ["is refused", () => new Response("", { status: 401 }), "The server did not accept the key."],
    ["fails", () => new Response("", { status: 502 }), "The server answered HTTP 502."],
    ["is announced bigger than listed", () => new Response("x", { headers: { "content-length": String(90 * 1024 * 1024) } }), "It is 90 MB, and this page loads at most 32 MB."],
  ])("that %s says so in a plain sentence", async (_case, file, message) => {
    const server = fakeServer(() => Response.json(LISTING), file);
    const offer = await offerFrom(server);
    await expect(offer.items[0]!.file.blob()).rejects.toThrow(message);
    expect(server.calls[1]!.init.signal!.aborted).toBe(true);
  });

  it("that never ends is stopped at the limit of its kind", async () => {
    const endless = endlessBody(MB);
    const offer = await offerFrom(fakeServer(() => Response.json(LISTING), endless.response));
    await expect(offer.animations[0]!.file.blob()).rejects.toThrow("It is larger than 8 MB, so it was not loaded.");
    expect(endless.sent()).toBe(9 * MB);
    await expect(offer.items[0]!.file.blob()).rejects.toThrow("It is larger than 32 MB, so it was not loaded.");
    expect(endless.sent()).toBe((9 + 33) * MB);
  });

  it("is stopped for whoever chose it, without stopping another", async () => {
    const server = fakeServer(() => Response.json(LISTING), endlessBody(1, 5).response);
    const offer = await offerFrom(server);
    const chosen = new AbortController();
    const outcome = expect(offer.items[0]!.file.blob(chosen.signal)).rejects.toBeInstanceOf(DownloadStoppedError);
    const other = new AbortController();
    const otherOutcome = expect(offer.animations[0]!.file.blob(other.signal)).rejects.toBeInstanceOf(DownloadStoppedError);
    chosen.abort();
    await outcome;
    expect(server.calls.slice(1).map((call) => call.init.signal!.aborted)).toEqual([true, false]);
    other.abort();
    await otherOutcome;
  });

  it("is not kept, so that a second choice asks again", async () => {
    const server = fakeServer(() => Response.json(LISTING));
    const offer = await offerFrom(server);
    await offer.items[0]!.file.blob();
    await offer.items[0]!.file.blob();
    expect(server.calls.length).toBe(3);
  });
});

describe("over a real connection", () => {
  let server: Server | null = null;

  afterEach(() => {
    server?.closeAllConnections();
    server?.close();
  });

  async function serve(answer: (request: IncomingMessage, response: ServerResponse) => void): Promise<RoomConfig> {
    const made = createServer(answer);
    server = made;
    await new Promise<void>((resolve) => made.listen(0, "127.0.0.1", resolve));
    return { ...CONFIG, baseUrl: `http://127.0.0.1:${(made.address() as { port: number }).port}` };
  }

  function answerList(response: ServerResponse): void {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(LISTING));
  }

  async function listed(config: RoomConfig, stop: AbortSignal): Promise<ServerOffer> {
    const answer = await fetchServerOffer(config, () => stop, never());
    if (answer.kind !== "offer") throw new Error(`expected an offer, got ${answer.kind}`);
    return answer.offer;
  }

  it("says that the connection was lost when it breaks in the middle of a file", async () => {
    const config = await serve((request, response) => {
      if (request.url === SERVER_LIBRARY_PATH) return answerList(response);
      response.writeHead(200, { "content-length": "1000" });
      response.write("glTF", () => response.destroy());
    });
    const offer = await listed(config, never());
    await expect(offer.items[0]!.file.blob()).rejects.toThrow("The connection to the server was lost.");
  });

  it("ends a download that is stopped, on the server's side too", async () => {
    let started = (): void => undefined;
    let ended = (): void => undefined;
    const hasStarted = new Promise<void>((resolve) => (started = resolve));
    const hasEnded = new Promise<void>((resolve) => (ended = resolve));
    const config = await serve((request, response) => {
      if (request.url === SERVER_LIBRARY_PATH) return answerList(response);
      response.on("close", ended);
      response.writeHead(200, { "content-length": "1000" });
      response.write("glTF", started);
    });
    const stopper = new AbortController();
    const offer = await listed(config, stopper.signal);
    const download = offer.items[0]!.file.blob();
    const outcome = expect(download).rejects.toBeInstanceOf(DownloadStoppedError);
    await hasStarted;
    stopper.abort();
    await outcome;
    await hasEnded;
  });

  it("does not follow the server to another address, so the key stays with it", async () => {
    const keys: (string | undefined)[] = [];
    const other = createServer((request, response) => {
      keys.push(request.headers.authorization);
      response.end("glTF");
    });
    await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
    const elsewhere = `http://127.0.0.1:${(other.address() as { port: number }).port}/hat`;
    const config = await serve((request, response) => {
      if (request.url === SERVER_LIBRARY_PATH) return answerList(response);
      response.writeHead(302, { location: elsewhere }).end();
    });
    const offer = await listed(config, never());
    await expect(offer.items[0]!.file.blob()).rejects.toThrow();
    other.close();
    expect(keys).toEqual([]);
  });
});
