import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoomConfig } from "../src/config";
import { describeDate } from "../src/memory/feed";
import { setupMemory, type MemoryControls } from "../src/memory/panel";
import { installSmallPage, memoryStore, type SmallElement, type SmallPage } from "./helpers/small-dom";

const BRAIN_MODULE = pathToFileURL(join(import.meta.dirname, "..", "scripts", "fake-brain.mjs")).href;
const CONFIG: RoomConfig = { baseUrl: "https://arty.example", apiKey: "made-up", model: "arty", vrmUrl: "/x.vrm" };
const MARKUP = '<img src=x onerror="alert(1)">';
const FACTS = [
  { id: "f1", text: "Prefers tea", learned_at: "2026-12-03", source: "A chat about breakfast" },
  { id: "f2", text: MARKUP },
  { id: "f3", text: "Has a cat" },
];

interface FakeMemory {
  facts(): { id: string; text: string }[];
  answer(method: string, path: string, body: unknown): [number, object];
}

let page: SmallPage;
let memory: FakeMemory;
let controls: MemoryControls;
let config: RoomConfig | null;
let closedBecause: string | null;
let notices: string[];
let calls: string[];
let override: ((call: string) => Promise<Response> | Response | null) | null;
let stored: ReturnType<typeof vi.fn>;

const toggle = () => page.getElementById("toggle");
const panel = () => page.getElementById("panel");
const rows = () => panel().descendants().filter((made) => made.tag === "li");
const texts = () => rows().map((row) => row.find((made) => made.className === "memory-text").textContent);
const status = () => panel().find((made) => made.attributes.get("role") === "status").textContent;
const press = (label: string, within: SmallElement = panel()) => within.find((made) => made.tag === "button" && made.textContent === label).click();
const undo = () => panel().find((made) => made.tag === "button" && made.textContent === "Undo");
const settle = () => vi.waitFor(() => new Promise((done) => setTimeout(done, 0)));

async function rebuild(options: { session?: string; facts?: object[] } = {}): Promise<void> {
  const { createFakeMemory } = (await import(BRAIN_MODULE)) as { createFakeMemory(facts: object[], session: string): FakeMemory };
  memory = createFakeMemory(options.facts ?? FACTS, options.session ?? "owner");
}

async function connect(): Promise<void> {
  controls.connectionChanged();
  await settle();
}

async function open(): Promise<void> {
  await connect();
  toggle().click();
  await settle();
}

function search(words: string): void {
  const box = panel().find((made) => made.className === "memory-search");
  box.value = words;
  box.fire("input");
}

function type(words: string): void {
  const box = panel().find((made) => made.tag === "textarea");
  box.value = words;
  box.fire("input");
}

beforeEach(async () => {
  page = installSmallPage();
  config = CONFIG;
  closedBecause = null;
  notices = [];
  calls = [];
  override = null;
  await rebuild();
  stored = vi.fn();
  vi.stubGlobal("window", page.window);
  vi.stubGlobal("localStorage", { ...memoryStore(), setItem: stored });
  vi.stubGlobal("sessionStorage", { ...memoryStore(), setItem: stored });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = url.slice(CONFIG.baseUrl.length);
    calls.push(`${init.method} ${path}`);
    const replaced = override?.(calls.at(-1)!);
    if (replaced) return replaced;
    const [code, body] = memory.answer(init.method ?? "GET", path, init.body ? JSON.parse(String(init.body)) : null);
    return new Response(JSON.stringify(body), { status: code });
  });
  controls = setupMemory(
    { toggle: toggle() as unknown as HTMLButtonElement, panel: panel() as unknown as HTMLElement },
    { config: () => config, settled: async () => undefined, closedBecause: () => closedBecause, notify: (message) => void notices.push(message) },
  );
});

afterEach(() => vi.unstubAllGlobals());

describe("where the memory button appears", () => {
  it("appears with a brain that offers its memory, without reading a fact", async () => {
    expect(toggle().hidden).toBe(true);
    await connect();
    expect(toggle().hidden).toBe(false);
    expect(calls).toEqual(["GET /v1/artybox/memory"]);
  });

  it("stays away from any other server, and a plain one is never asked", async () => {
    for (const answer of [new Response("", { status: 404 }), new Response("<!doctype html>"), new Response('{"facts":[]}'), new Response("", { status: 401 })]) {
      override = () => answer;
      await connect();
      expect(toggle().hidden).toBe(true);
    }
    calls = [];
    override = null;
    config = { ...CONFIG, plain: true };
    await connect();
    expect([toggle().hidden, calls]).toEqual([true, []]);
  });

  it("goes away and closes when the connection changes", async () => {
    await open();
    config = null;
    await connect();
    expect([toggle().hidden, panel().hidden, rows().length]).toEqual([true, true, 0]);
  });

  it("asks again from the menu only after a failure to answer", async () => {
    override = () => new Response("", { status: 502 });
    await connect();
    expect(toggle().hidden).toBe(true);
    override = null;
    controls.lookAgain();
    await settle();
    expect(toggle().hidden).toBe(false);
    controls.lookAgain();
    await settle();
    expect(calls).toHaveLength(2);
  });
});

describe("the list", () => {
  it("shows each fact with when and from what it was learned, and markup as the words it is", async () => {
    await open();
    expect(texts()).toEqual(["Prefers tea", MARKUP, "Has a cat"]);
    expect(rows()[0].textContent).toContain(`Learned ${describeDate("2026-12-03")}. From: A chat about breakfast`);
    expect(rows()[2].textContent).not.toMatch(/Learned|From/);
    expect(panel().descendants().map((made) => made.markup).join("")).toBe("");
    expect(panel().querySelector("img")).toBeNull();
    expect(status()).toBe("3 remembered.");
  });

  it("searches words and sources without asking the brain", async () => {
    await open();
    const asked = calls.length;
    search("CAT");
    expect([texts(), status()]).toEqual([["Has a cat"], "1 of 3 match."]);
    search("breakfast");
    expect(texts()).toEqual(["Prefers tea"]);
    expect(calls).toHaveLength(asked);
  });

  it("says so when nothing is remembered, when entries were unreadable and when it could not be read", async () => {
    await rebuild({ facts: [] });
    await open();
    expect(status()).toBe("Arty remembers nothing about you yet.");
    await rebuild({ facts: [{ id: "a/b", text: "x" }] });
    await open();
    expect(status()).toBe("0 remembered. 1 could not be read.");
    override = (call) => (call.endsWith("/facts") ? new Response("", { status: 500 }) : null);
    await open();
    expect(status()).toContain("could not be read");
  });

  it("offers only the changes the brain can make", async () => {
    override = (call) => (call === "GET /v1/artybox/memory" ? new Response('{"session":"owner","can":["forget"]}') : null);
    await open();
    expect(rows()[0].descendants().filter((made) => made.tag === "button").map((made) => made.textContent)).toEqual(["Forget"]);
  });
});

describe("forgetting", () => {
  it("asks first, keeps the fact on No and starts on No", async () => {
    await open();
    press("Forget", rows()[2]);
    expect(rows()[2].textContent).toContain("Forget this?");
    expect(page.activeElement.textContent).toBe("No, keep it");
    press("No, keep it");
    expect(memory.facts()).toHaveLength(3);
    expect(calls.filter((call) => !call.startsWith("GET"))).toEqual([]);
    expect(page.activeElement.attributes.get("aria-label")).toBe("Edit: Has a cat");
  });

  it("forgets on Yes, and Undo brings the fact back", async () => {
    await open();
    expect(undo().hidden).toBe(true);
    press("Forget", rows()[2]);
    press("Yes, forget it");
    await settle();
    expect(memory.facts().map(({ id }) => id)).toEqual(["f1", "f2"]);
    expect([texts().length, status(), undo().hidden]).toEqual([2, "Forgotten.", false]);
    undo().click();
    await settle();
    expect(memory.facts().map(({ id }) => id)).toEqual(["f1", "f2", "f3"]);
    expect([texts().length, status(), undo().hidden]).toEqual([3, "Undone.", true]);
  });

  it("shows no Undo when the brain offers none", async () => {
    await open();
    override = (call) => (call.startsWith("DELETE") ? new Response(null, { status: 204 }) : null);
    press("Forget", rows()[0]);
    press("Yes, forget it");
    await settle();
    expect([status(), undo().hidden]).toEqual(["Forgotten.", true]);
  });

  it("sends one change at a time", async () => {
    await open();
    press("Forget", rows()[0]);
    const yes = panel().find((made) => made.textContent === "Yes, forget it" && made.tag === "button");
    yes.click();
    yes.click();
    await settle();
    expect(calls.filter((call) => call.startsWith("DELETE"))).toHaveLength(1);
  });

  it("says when the fact was already gone and reads the list again", async () => {
    await open();
    memory.answer("DELETE", "/v1/artybox/memory/facts/f1", null);
    press("Forget", rows()[0]);
    press("Yes, forget it");
    await settle();
    expect(status()).toContain("already gone");
    expect(texts()).toEqual([MARKUP, "Has a cat"]);
  });
});

describe("editing", () => {
  it("shows the new words in a question before it sends them", async () => {
    await open();
    press("Edit", rows()[0]);
    type("Prefers <b>coffee</b> ");
    press("Save");
    expect(rows()[0].textContent).toContain("Change it to this?Prefers <b>coffee</b>");
    expect(memory.facts()[0].text).toBe("Prefers tea");
    press("Yes, change it");
    await settle();
    expect([texts()[0], status(), undo().hidden]).toEqual(["Prefers <b>coffee</b>", "Changed.", false]);
  });

  it("goes back to the typed words on No and while searching", async () => {
    await open();
    press("Edit", rows()[0]);
    type("Prefers cocoa");
    press("Save");
    press("No, keep it");
    search("cat");
    expect(panel().find((made) => made.tag === "textarea").value).toBe("Prefers cocoa");
    press("Cancel");
    expect(calls.filter((call) => !call.startsWith("GET"))).toEqual([]);
  });

  it("does not send empty or unchanged words", async () => {
    await open();
    press("Edit", rows()[0]);
    type("  ");
    press("Save");
    expect(status()).toContain("Type what it should say");
    type("Prefers tea");
    press("Save");
    expect(panel().querySelector("textarea")).toBeNull();
    expect(rows()[0].textContent).not.toContain("Change it");
  });

  it("keeps the question open after a failure and tells a refusal from silence", async () => {
    await open();
    press("Edit", rows()[0]);
    type("Prefers cocoa");
    press("Save");
    override = (call) => (call.startsWith("PATCH") ? new Response("", { status: 500 }) : null);
    press("Yes, change it");
    await settle();
    expect(status()).toBe("Not changed: Arty answered HTTP 500.");
    override = (call) => (call.startsWith("PATCH") ? Promise.reject(new TypeError("down")) : null);
    press("Yes, change it");
    await settle();
    expect(status()).toContain("may or may not have been changed");
    override = null;
    press("Yes, change it");
    await settle();
    expect(memory.facts()[0].text).toBe("Prefers cocoa");
  });
});

describe("closing", () => {
  it("leaves no fact, search, draft or undo behind and stores nothing", async () => {
    await open();
    press("Forget", rows()[2]);
    press("Yes, forget it");
    await settle();
    search("tea");
    press("Edit", rows()[0]);
    press("Close");
    expect([panel().hidden, rows().length, undo().hidden, status()]).toEqual([true, 0, true, ""]);
    expect(panel().find((made) => made.className === "memory-search").value).toBe("");
    expect(panel().textContent).not.toContain("tea");
    expect(stored).not.toHaveBeenCalled();
    expect(page.activeElement).toBe(toggle());
  });

  it("happens when the page goes away", async () => {
    await open();
    page.window.fire("pagehide");
    expect([panel().hidden, rows().length]).toEqual([true, 0]);
  });

  it("drops a list that arrives afterwards and reads it afresh the next time", async () => {
    await connect();
    let answer: (response: Response) => void = () => undefined;
    override = (call) => (call.endsWith("/facts") ? new Promise((done) => (answer = done)) : null);
    toggle().click();
    await settle();
    toggle().click();
    answer(new Response(JSON.stringify({ facts: FACTS })));
    await settle();
    expect([panel().hidden, rows().length]).toEqual([true, 0]);
    override = null;
    const before = calls.length;
    toggle().click();
    await settle();
    expect(calls.slice(before)).toEqual(["GET /v1/artybox/memory", "GET /v1/artybox/memory/facts"]);
  });

  it("still says when a confirmed change then failed", async () => {
    await open();
    override = (call) => (call.startsWith("DELETE") ? new Response("", { status: 500 }) : null);
    press("Forget", rows()[0]);
    press("Yes, forget it");
    press("Close");
    await settle();
    expect(notices.join()).toContain("may not have been made");
  });
});

describe("who may open it", () => {
  it("does not read a fact in a shared or guest session, even one that began after connecting", async () => {
    await connect();
    for (const session of ["shared", "guest", "something new"]) {
      await rebuild({ session });
      calls = [];
      toggle().click();
      await settle();
      expect([panel().hidden, calls]).toEqual([true, ["GET /v1/artybox/memory"]]);
      expect(notices.at(-1)).toContain("shared or guest");
    }
  });

  it("gives the page's reason and asks for nothing while the page forbids it", async () => {
    await connect();
    calls = [];
    closedBecause = "Not now.";
    toggle().click();
    await settle();
    expect([panel().hidden, calls, notices]).toEqual([true, [], ["Not now."]]);
  });

  it("closes when the brain refuses a list or a change", async () => {
    await open();
    override = (call) => (call.startsWith("DELETE") ? new Response("", { status: 403 }) : null);
    press("Forget", rows()[0]);
    press("Yes, forget it");
    await settle();
    expect([panel().hidden, rows().length]).toEqual([true, 0]);
    expect(notices.at(-1)).toContain("refused");
    override = (call) => (call.endsWith("/facts") ? new Response("", { status: 403 }) : null);
    toggle().click();
    await settle();
    expect(panel().hidden).toBe(true);
  });
});
