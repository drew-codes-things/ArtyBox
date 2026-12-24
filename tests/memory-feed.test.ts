import { describe, expect, it, vi } from "vitest";
import type { RoomConfig } from "../src/config";
import { HELD_BODY_HEADER } from "../src/hosted";
import { APP_HEADER, FACTS_PATH, MAX_FACTS, MAX_UNDO_LENGTH, MAX_VERSION_LENGTH, MEMORY_PATH, MEMORY_TIMEOUT_MS, UNDO_PATH, describeDate, fetchFacts, fetchOffer, onOneLine, parseFacts, parseOffer, sendChange } from "../src/memory/feed";

const CONFIG: RoomConfig = { baseUrl: "https://arty.example", apiKey: "made-up", model: "arty", vrmUrl: "/x.vrm" };

function answering(status: number, body: string) {
  return vi.fn(async (_url: string, _init: RequestInit) => ({ ok: status < 400, status, text: async () => body }));
}

const LONG_RUN_LIMIT_MS = 500;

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
    const raw = { facts: [{ id: "a", version: "7", text: "Likes tea", learned_at: "2026-12-03T18:20:00Z", source: "A chat" }, { id: "b", text: "Has a cat", learned_at: "last week", source: 4 }] };
    expect(parseFacts(raw)?.facts).toEqual([
      { id: "a", version: "7", text: "Likes tea", entity: null, learnedAt: "2026-12-03T18:20:00Z", source: "A chat" },
      { id: "b", version: null, text: "Has a cat", entity: null, learnedAt: null, source: null },
    ]);
  });

  it("keeps whom a fact is about on one line, without unseen characters, and only when it is text", () => {
    const entityOf = (entity: unknown) => parseFacts({ facts: [{ id: "a", text: "x", entity }] })?.facts[0].entity;
    expect([entityOf("Biscuit"), entityOf(" Aunt\n Jo\u202E\u200B ")]).toEqual(["Biscuit", "Aunt Jo"]);
    for (const entity of [undefined, null, 7, "", " \u200B", ["Biscuit"]]) expect(entityOf(entity), String(entity)).toBeNull();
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

  it("joins lines and tabs with one space, leaves other spaces, and does not slow down on a long run of them", () => {
    expect(onOneLine("one \n\n two\tthree  four \n")).toBe("one two three  four ");
    const spaced = `a${" ".repeat(60_000)}b`;
    const startedAt = performance.now();
    expect(onOneLine(spaced) === spaced).toBe(true);
    expect(performance.now() - startedAt).toBeLessThan(LONG_RUN_LIMIT_MS);
  });

  it("drops marks of direction and counts a fact of only unseen characters as unreadable", () => {
    expect(textOf("a\u200Fb\u061Cc\u200Ed\u200Be\uFEFFf\uD800")).toBe("abcdef");
    expect(textOf("one\u2028two\u2029three")).toBe("one\ntwo\nthree");
    expect(textOf("\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645")).toBe("\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645");
    for (const unseen of ["\u200B", "\u200D", "\u200C \u2060", "\u200F\u061C", "\u3164", "\u2800", "\uFE0F"]) {
      expect(parseFacts({ facts: [{ id: "a", text: unseen }] })).toMatchObject({ facts: [], unreadable: 1 });
    }
  });

  it("keeps a version only when it can be sent back", () => {
    const versionOf = (version: unknown) => parseFacts({ facts: [{ id: "a", text: "x", version }] })?.facts[0].version;
    for (const version of ["7", "a.b_c-d", "x".repeat(MAX_VERSION_LENGTH)]) expect(versionOf(version)).toBe(version);
    for (const version of [7, "", 'a"b', "a b", "a\nb", "x".repeat(MAX_VERSION_LENGTH + 1), undefined]) expect(versionOf(version)).toBeNull();
  });

  it("keeps a date only when it is a real one with a year, a month and a day, and a time only with its zone", () => {
    const dateOf = (learned_at: unknown) => parseFacts({ facts: [{ id: "a", text: "x", learned_at }] })?.facts[0].learnedAt;
    for (const date of ["2026-12-03", "2026-12-03T18:20Z", "2026-12-03T18:20:01.5+01:00"]) expect(dateOf(date)).toBe(date);
    for (const date of ["2026-13-03", "2026-12-03T25:00Z", "2026-12-03T18:20:00", "2026", "2026-12", "3 December 2026", 20261203, " 2026-12-03"]) expect(dateOf(date), String(date)).toBeNull();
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

  it("name the app they come from, each of them, when the page says which", async () => {
    const fetchImpl = answering(200, '{"undo":"u1"}');
    const named = { ...CONFIG, via: "android" as const };
    await fetchOffer(named, undefined, fetchImpl);
    await fetchFacts(named, undefined, fetchImpl);
    await sendChange(named, { kind: "edit", id: "f1", version: "7", text: "new" }, fetchImpl);
    await sendChange(named, { kind: "forget", id: "f1", version: "7" }, fetchImpl);
    await sendChange(named, { kind: "undo", undo: "u1" }, fetchImpl);
    expect(fetchImpl.mock.calls.map(([, init]) => (init.headers as Record<string, string>)[APP_HEADER])).toEqual(Array(5).fill("android"));
  });

  it("use one route for each change", async () => {
    const fetchImpl = answering(200, '{"undo":"u1"}');
    expect(await sendChange(CONFIG, { kind: "edit", id: "f1", version: "7", text: "new" }, fetchImpl)).toEqual({ kind: "changed", undo: "u1" });
    await sendChange(CONFIG, { kind: "forget", id: "f1", version: "7" }, fetchImpl);
    await sendChange(CONFIG, { kind: "undo", undo: "u1" }, fetchImpl);
    expect(fetchImpl.mock.calls.map(([url, init]) => [init.method, url.slice(CONFIG.baseUrl.length), init.body])).toEqual([
      ["PATCH", `${FACTS_PATH}/f1`, '{"text":"new"}'],
      ["DELETE", `${FACTS_PATH}/f1`, undefined],
      ["POST", UNDO_PATH, '{"undo":"u1"}'],
    ]);
    const headers = fetchImpl.mock.calls.map(([, init]) => init.headers);
    const key = { Authorization: "Bearer made-up" };
    expect(headers).toEqual([{ ...key, "If-Match": '"7"', "Content-Type": "application/json" }, { ...key, "If-Match": '"7"' }, { ...key, "Content-Type": "application/json" }]);
  });

  it("hand each body to the app that holds it, and nothing when there is no body", async () => {
    const fetchImpl = answering(200, "{}");
    const holdBody = vi.fn(() => "held-5");
    const held = { ...CONFIG, holdBody };
    await sendChange(held, { kind: "edit", id: "f1", version: "7", text: "new" }, fetchImpl);
    await sendChange(held, { kind: "undo", undo: "u1" }, fetchImpl);
    await sendChange(held, { kind: "forget", id: "f1", version: "7" }, fetchImpl);
    expect(holdBody.mock.calls).toEqual([['{"text":"new"}'], ['{"undo":"u1"}']]);
    expect(fetchImpl.mock.calls.map(([, init]) => (init.headers as Record<string, string>)[HELD_BODY_HEADER])).toEqual(["held-5", "held-5", undefined]);
    await sendChange({ ...CONFIG, holdBody: () => "" }, { kind: "undo", undo: "u1" }, fetchImpl);
    expect(fetchImpl.mock.lastCall![1].headers).not.toHaveProperty(HELD_BODY_HEADER);
  });

  it("keep an undo of the longest length and no longer one", async () => {
    const undoFor = async (length: number) => sendChange(CONFIG, { kind: "undo", undo: "u" }, answering(200, JSON.stringify({ undo: "u".repeat(length) })));
    expect(await undoFor(MAX_UNDO_LENGTH)).toEqual({ kind: "changed", undo: "u".repeat(MAX_UNDO_LENGTH) });
    expect(await undoFor(MAX_UNDO_LENGTH + 1)).toEqual({ kind: "changed", undo: null });
  });

  it("tell the ends of a change apart", async () => {
    const endOf = async (status: number) => (await sendChange(CONFIG, { kind: "forget", id: "f1", version: "7" }, answering(status, ""))).kind;
    const ends = await Promise.all([204, 401, 403, 404, 410, 405, 501, 409, 412, 428, 504].map(endOf));
    expect(ends).toEqual(["changed", "refused", "refused", "gone", "gone", "unoffered", "unoffered", "conflict", "conflict", "failed", "failed"]);
  });

  it("tell words that are already saved from a fact that changed", async () => {
    const endOf = async (change: Parameters<typeof sendChange>[1], status: number) => (await sendChange(CONFIG, change, answering(status, ""))).kind;
    const edit = { kind: "edit", id: "f1", version: "7", text: "new" } as const;
    expect([await endOf(edit, 409), await endOf(edit, 412), await endOf({ kind: "undo", undo: "u1" }, 409)]).toEqual(["doubled", "conflict", "conflict"]);
  });

  it("offer no undo when the brain sends none", async () => {
    for (const body of ["", "{}", '{"undo":""}', '{"undo":5}']) expect(await sendChange(CONFIG, { kind: "forget", id: "f1", version: "7" }, answering(200, body))).toEqual({ kind: "changed", undo: null });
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
