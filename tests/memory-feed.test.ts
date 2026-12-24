import { describe, expect, it, vi } from "vitest";
import type { RoomConfig } from "../src/config";
import { FACTS_PATH, MAX_FACTS, MEMORY_PATH, MEMORY_TIMEOUT_MS, UNDO_PATH, describeDate, fetchFacts, fetchOffer, parseFacts, parseOffer, sendChange } from "../src/memory/feed";

const CONFIG: RoomConfig = { baseUrl: "https://arty.example", apiKey: "made-up", model: "arty", vrmUrl: "/x.vrm" };

function answering(status: number, body: string) {
  return vi.fn(async (_url: string, _init: RequestInit) => ({ ok: status < 400, status, text: async () => body }));
}

const textOf = (text: unknown) => parseFacts({ facts: [{ id: "a", text }] })?.facts[0]?.text;

describe("what the brain says about its memory", () => {
  it("counts only an owner session as the owner's", () => {
    expect(parseOffer({ session: "owner", can: ["edit", "forget"] })).toEqual({ isOwners: true, canEdit: true, canForget: true });
    for (const session of ["shared", "guest", "Owner", ""]) expect(parseOffer({ session, can: [] })?.isOwners, session).toBe(false);
    expect(parseOffer({ session: "owner", can: ["edit"] })).toEqual({ isOwners: true, canEdit: true, canForget: false });
  });

  it("is no offer when it does not say whose session it is or what can be done", () => {
    for (const raw of [null, [], "owner", {}, { session: "owner" }, { can: [] }, { session: true, can: [] }]) expect(parseOffer(raw)).toBeNull();
  });
});

describe("the list of facts", () => {
  it("keeps when and from what a fact was learned only when the brain says so", () => {
    const raw = { facts: [{ id: "a", text: "Likes tea", learned_at: "2026-12-03T18:20:00Z", source: "A chat" }, { id: "b", text: "Has a cat", learned_at: "last week", source: 4 }] };
    expect(parseFacts(raw)?.facts).toEqual([
      { id: "a", text: "Likes tea", learnedAt: "2026-12-03T18:20:00Z", source: "A chat" },
      { id: "b", text: "Has a cat", learnedAt: null, source: null },
    ]);
  });

  it("skips and counts entries that could reach another path, repeat an id or hold no text", () => {
    const bad = ["..", "a/b", "a?b", "", "x".repeat(129), 7].map((id) => ({ id, text: "words" }));
    const list = parseFacts({ facts: [...bad, { id: "a", text: "one" }, { id: "a", text: "two" }, { id: "c", text: " " }, null] });
    expect(list?.facts.map(({ id, text }) => [id, text])).toEqual([["a", "one"]]);
    expect(list?.unreadable).toBe(9);
  });

  it("drops characters that reorder or hide text and keeps joined emoji, line breaks and markup as typed", () => {
    expect(textOf("ab\u202Ecd\u2066e\u0000")).toBe("abcde");
    expect(textOf("one\r\ntwo\tthree")).toBe("one\ntwo\tthree");
    expect(textOf("\u{1F469}\u200D\u{1F680} <b>hi</b>")).toBe("\u{1F469}\u200D\u{1F680} <b>hi</b>");
  });

  it("reads a limited number and says it was cut", () => {
    const facts = Array.from({ length: MAX_FACTS + 1 }, (_, index) => ({ id: `f${index}`, text: "x" }));
    expect(parseFacts({ facts })).toMatchObject({ isCut: true, unreadable: 0 });
    expect(parseFacts({ facts })?.facts).toHaveLength(MAX_FACTS);
    expect(parseFacts({ facts: facts.slice(1) })?.isCut).toBe(false);
    expect(parseFacts({ items: [] })).toBeNull();
  });

  it("shows a date without a time as that same day in every time zone", () => {
    expect(describeDate("2026-12-03")).toBe(new Date(Date.UTC(2026, 11, 3)).toLocaleDateString(undefined, { dateStyle: "long", timeZone: "UTC" }));
  });
});

describe("requests about memory", () => {
  it("carry the key, refuse redirects and are never cached", async () => {
    const fetchImpl = answering(200, '{"session":"owner","can":[]}');
    expect((await fetchOffer(CONFIG, undefined, fetchImpl)).kind).toBe("offer");
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(CONFIG.baseUrl + MEMORY_PATH);
    expect(init).toMatchObject({ method: "GET", redirect: "error", cache: "no-store", headers: { Authorization: "Bearer made-up" } });
  });

  it("use one route for each change", async () => {
    const fetchImpl = answering(200, '{"undo":"u1"}');
    expect(await sendChange(CONFIG, { kind: "edit", id: "f1", text: "new" }, fetchImpl)).toEqual({ kind: "changed", undo: "u1" });
    await sendChange(CONFIG, { kind: "forget", id: "f1" }, fetchImpl);
    await sendChange(CONFIG, { kind: "undo", undo: "u1" }, fetchImpl);
    expect(fetchImpl.mock.calls.map(([url, init]) => [init.method, url.slice(CONFIG.baseUrl.length), init.body])).toEqual([
      ["PATCH", `${FACTS_PATH}/f1`, '{"text":"new"}'],
      ["DELETE", `${FACTS_PATH}/f1`, undefined],
      ["POST", UNDO_PATH, '{"undo":"u1"}'],
    ]);
  });

  it("offer no undo when the brain sends none", async () => {
    for (const body of ["", "{}", '{"undo":""}', '{"undo":5}']) expect(await sendChange(CONFIG, { kind: "forget", id: "f1" }, answering(200, body))).toEqual({ kind: "changed", undo: null });
  });

  it("tell refused, absent, failed and silent apart", async () => {
    const kindFor = async (status: number, body = "{}") => (await fetchOffer(CONFIG, undefined, answering(status, body))).kind;
    expect(await Promise.all([401, 403].map((status) => kindFor(status)))).toEqual(["refused", "refused"]);
    expect(await Promise.all([404, 405, 501].map((status) => kindFor(status)))).toEqual(["absent", "absent", "absent"]);
    expect(await kindFor(200, "<!doctype html>")).toBe("absent");
    expect(await fetchFacts(CONFIG, undefined, answering(500, ""))).toEqual({ kind: "failed", status: 500 });
    expect(await fetchFacts(CONFIG, undefined, async () => Promise.reject(new TypeError("down")))).toEqual({ kind: "silent" });
  });

  it("are given up after a while and when they are no longer wanted", async () => {
    vi.useFakeTimers();
    const hanging = (_url: string, { signal }: RequestInit) => new Promise<never>((_, reject) => signal?.addEventListener("abort", () => reject(new Error("aborted"))));
    const slow = fetchFacts(CONFIG, undefined, hanging);
    await vi.advanceTimersByTimeAsync(MEMORY_TIMEOUT_MS);
    expect(await slow).toEqual({ kind: "silent" });
    const stop = new AbortController();
    const unwanted = fetchFacts(CONFIG, stop.signal, hanging);
    stop.abort();
    expect(await unwanted).toEqual({ kind: "silent" });
    vi.useRealTimers();
  });
});
