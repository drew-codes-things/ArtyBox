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
  facts(): { id: string; text: string; version: string }[];
  answer(method: string, path: string, body: unknown, match?: string): [number, object];
}

let page: SmallPage;
let memory: FakeMemory;
let controls: MemoryControls;
let config: RoomConfig | null;
let closedBecause: string | null;
let notices: string[];
let calls: string[];
let requests: { call: string; init: RequestInit }[];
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

function elsewhere(method: string, id: string, text?: string): void {
  const { version } = memory.facts().find((fact) => fact.id === id)!;
  const [code] = memory.answer(method, `/v1/artybox/memory/facts/${id}`, { text }, `"${version}"`);
  expect(code).toBe(200);
}

function madeButAnswered(method: string, status: number): (call: string) => Response | null {
  return (call) => {
    if (!call.startsWith(method)) return null;
    const { init } = requests.at(-1)!;
    memory.answer(method, call.split(" ")[1], init.body ? JSON.parse(String(init.body)) : null, new Headers(init.headers).get("If-Match")!);
    return new Response("", { status });
  };
}

function heldBack(wanted: string): { override: (call: string) => Promise<Response> | null; answer(status: number, body?: object): void } {
  let settleHeld: (response: Response) => void = () => undefined;
  return {
    override: (call) => (call === wanted ? new Promise((done) => (settleHeld = done)) : null),
    answer: (status, body = {}) => settleHeld(new Response(JSON.stringify(body), { status })),
  };
}

const sentChanges = () => calls.filter((call) => !call.startsWith("GET"));
const draft = () => panel().find((made) => made.tag === "textarea");
const undoOffer = () => (undo().hidden ? "no undo" : "undo");

async function forget(at: number): Promise<void> {
  press("Forget", rows()[at]);
  press("Yes, forget it");
  await settle();
}

async function edit(at: number, words: string): Promise<void> {
  press("Edit", rows()[at]);
  type(words);
  press("Save");
  press("Yes, change it");
  await settle();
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
  requests = [];
  override = null;
  await rebuild();
  stored = vi.fn();
  vi.stubGlobal("window", page.window);
  vi.stubGlobal("localStorage", { ...memoryStore(), setItem: stored });
  vi.stubGlobal("sessionStorage", { ...memoryStore(), setItem: stored });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = url.slice(CONFIG.baseUrl.length);
    calls.push(`${init.method} ${path}`);
    requests.push({ call: calls.at(-1)!, init });
    const replaced = override?.(calls.at(-1)!);
    if (replaced) return replaced;
    const [code, body] = memory.answer(init.method ?? "GET", path, init.body ? JSON.parse(String(init.body)) : null, new Headers(init.headers).get("If-Match") ?? undefined);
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

describe("whom a fact is about", () => {
  const TWICE = [
    { id: "f1", text: "Likes tea", entity: "Sam" },
    { id: "f2", text: "Likes tea", entity: "<b>Jo</b>" },
    { id: "f3", text: "Has a cat" },
  ];
  const subjects = () => rows().map((row) => row.descendants().find((made) => made.className.includes("memory-subject"))?.textContent);

  beforeEach(async () => {
    await rebuild({ facts: TWICE });
    await open();
  });

  it("is shown with each fact that says so, as the words it is", () => {
    expect(subjects()).toEqual(["About Sam", "About <b>Jo</b>", undefined]);
    expect(panel().descendants().map((made) => made.markup).join("")).toBe("");
    expect(rows()[1].find((made) => made.tag === "bdi").textContent).toBe("<b>Jo</b>");
  });

  it("is in the question before forgetting, and still beside the fact", () => {
    press("Forget", rows()[1]);
    const question = rows()[1].find((made) => made.attributes.get("role") === "group");
    expect(question.textContent).toContain("Forget this about <b>Jo</b>?");
    expect(question.attributes.get("aria-label")).toBe("Forget this about <b>Jo</b>?");
    expect(subjects()[1]).toBe("About <b>Jo</b>");
  });

  it("tells two facts of the same words apart for a screen reader", () => {
    const labels = rows().flatMap((row) => row.descendants().filter((made) => made.tag === "button").map((made) => made.attributes.get("aria-label")));
    expect(labels).toEqual(["Edit about Sam: Likes tea", "Forget about Sam: Likes tea", "Edit about <b>Jo</b>: Likes tea", "Forget about <b>Jo</b>: Likes tea", "Edit: Has a cat", "Forget: Has a cat"]);
    press("Edit", rows()[0]);
    expect([draft().attributes.get("aria-label"), subjects()[0]]).toEqual(["What it should say about Sam", "About Sam"]);
  });

  it("stays beside a draft whose fact went away", async () => {
    elsewhere("DELETE", "f1");
    await edit(0, "Likes cocoa");
    expect([draft().value, subjects()[0]]).toEqual(["Likes cocoa", "About Sam"]);
  });

  it("can be searched for", () => {
    search("sam");
    expect(subjects()).toEqual(["About Sam"]);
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
    override = (call) => {
      if (!call.startsWith("DELETE")) return null;
      elsewhere("DELETE", "f1");
      return new Response(null, { status: 204 });
    };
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
    elsewhere("DELETE", "f1");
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

describe("what is not saved yet", () => {
  it("is a draft or a change under way, and nothing else", async () => {
    expect(controls.holdsUnsaved()).toBe(false);
    await open();
    press("Forget", rows()[0]);
    expect(controls.holdsUnsaved()).toBe(false);
    press("No, keep it");
    press("Edit", rows()[0]);
    expect(controls.holdsUnsaved()).toBe(false);
    type("Prefers cocoa");
    expect(controls.holdsUnsaved()).toBe(true);
    const held = heldBack("PATCH /v1/artybox/memory/facts/f1");
    override = held.override;
    press("Save");
    press("Yes, change it");
    await settle();
    expect(controls.holdsUnsaved()).toBe(true);
    held.answer(409);
    await settle();
    expect(controls.holdsUnsaved()).toBe(true);
    press("Close");
    expect(controls.holdsUnsaved()).toBe(false);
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

  it("says that a change was not sent when it is closed before anything was", async () => {
    await open();
    press("Forget", rows()[0]);
    press("Yes, forget it");
    press("Close");
    await settle();
    expect([sentChanges(), notices]).toEqual([[], ["Your change was not sent, because Memory was closed first."]]);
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
      expect(notices.at(-1)).toBe("Memory cannot be opened in a shared or guest session.");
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

  it("says that the typed words were not saved when an edit is refused, and nothing of words when a forget is", async () => {
    const refusal = "Arty refused to show its memory, so it was closed.";
    override = (call) => (/^(PATCH|DELETE)/.test(call) ? new Response("", { status: 403 }) : null);
    await open();
    await edit(0, "Prefers cocoa");
    expect([panel().hidden, notices]).toEqual([true, [`${refusal} The words you typed were not saved.`]]);
    await open();
    await forget(0);
    expect(notices.at(-1)).toBe(refusal);
  });

  it.each([
    ["an edit to words that are already there", 409, () => edit(0, "Prefers cocoa"), " Your change was not made. The words you typed were not saved."],
    ["an edit that came too late", 412, () => edit(0, "Prefers cocoa"), " Your change was not made. The words you typed were not saved."],
    ["an edit of a fact that is gone", 404, () => edit(0, "Prefers cocoa"), " Your change was not made. The words you typed were not saved."],
    ["an edit without a clear answer", 504, () => edit(0, "Prefers cocoa"), " Your change may not have been made."],
    ["an edit that was made", 200, () => edit(0, "Prefers cocoa"), ""],
    ["a forget that came too late", 412, () => forget(0), " Your change was not made."],
  ])("says what became of %s when the list is refused right after it", async (_name, code, change, expected) => {
    await open();
    override = (call) => {
      if (/^(PATCH|DELETE)/.test(call)) return new Response("{}", { status: code });
      return call.endsWith("/facts") ? new Response("", { status: 403 }) : null;
    };
    await change();
    expect([panel().hidden, notices]).toEqual([true, [`Arty refused to show its memory, so it was closed.${expected}`]]);
  });
});

describe("what is said after a change", () => {
  it("says a fact is forgotten only when the list no longer has it", async () => {
    for (const body of ["{}", "<!doctype html>", '{"undo":"u9"}']) {
      override = (call) => (call.startsWith("DELETE") ? new Response(body) : null);
      await open();
      await forget(0);
      expect(status()).toBe("Arty answered, but the fact is still there, so it was not forgotten.");
      expect([texts().length, undoOffer()]).toEqual([3, "no undo"]);
      press("Close");
    }
  });

  it("does not take an entry it cannot read any more for a forgotten one", async () => {
    await open();
    override = (call) => (call.endsWith("/facts") ? new Response('{"facts":[{"id":"f1","text":" "}]}') : call.startsWith("DELETE") ? new Response("{}") : null);
    await forget(0);
    expect(status()).toContain("still there");
  });

  it("tells gone from not offered and from unknown", async () => {
    const saidAfter = async (code: number): Promise<string> => {
      override = (call) => (call.startsWith("DELETE") ? new Response("", { status: code }) : null);
      await forget(0);
      const said = status();
      press("No, keep it");
      return said;
    };
    await open();
    for (const code of [404, 405, 501]) expect(await saidAfter(code), String(code)).toBe("Arty does not offer that, so nothing was changed.");
    expect(await saidAfter(504)).toBe("Arty answered HTTP 504, so it may or may not have been changed. For now the list shows no change.");
    expect(await saidAfter(408)).toContain("may or may not");
    override = madeButAnswered("DELETE", 410);
    await forget(0);
    expect(status()).toContain("already gone");
  });

  it("looks again after an unclear end and says what is there now", async () => {
    await open();
    override = madeButAnswered("PATCH", 504);
    await edit(0, "Prefers cocoa");
    expect([status(), texts()[0]]).toEqual(["Arty did not confirm it, but the fact says your words now.", "Prefers cocoa"]);
    expect(panel().querySelector("textarea")).toBeNull();
    override = madeButAnswered("DELETE", 502);
    await forget(0);
    expect([status(), texts().length]).toEqual(["Arty did not confirm it, but the fact is gone now.", 2]);
  });

  it("keeps the draft and the list from before when the list cannot be read again", async () => {
    await open();
    override = (call) => (call.endsWith("/facts") || call.startsWith("PATCH") ? new Response("", { status: 504 }) : null);
    await edit(0, "Prefers cocoa");
    expect(status()).toContain("could not be read again");
    expect(rows()[0].textContent).toContain("Prefers cocoa");
    expect(texts().at(-1)).toBe("Has a cat");
    override = null;
    press("Yes, change it");
    await settle();
    expect(status()).toBe("Changed.");
  });

  it("says when other words were saved than the ones typed, and keeps those", async () => {
    await open();
    override = (call) => {
      if (!call.startsWith("PATCH")) return null;
      elsewhere("PATCH", "f1", "Prefers COCOA");
      return new Response('{"undo":"undo_1"}');
    };
    await edit(0, "Prefers cocoa");
    expect(status()).toContain("your words were not saved");
    expect([texts()[0], draft().value, undoOffer()]).toEqual(["Prefers COCOA", "Prefers cocoa", "undo"]);
  });
});

describe("a fact that changed meanwhile", () => {
  it("is not overwritten: the newer text and the draft are both shown, and saving again counts for the newer one", async () => {
    await open();
    elsewhere("PATCH", "f1", "Prefers water");
    await edit(0, "Prefers cocoa");
    expect(memory.facts()[0].text).toBe("Prefers water");
    expect(status()).toContain("changed meanwhile, so your words were not saved");
    expect(rows()[0].textContent).toContain("It says now:Prefers water");
    expect(draft().value).toBe("Prefers cocoa");
    press("Save");
    press("Yes, change it");
    await settle();
    expect([memory.facts()[0].text, status()]).toEqual(["Prefers cocoa", "Changed."]);
  });

  it("is not forgotten, and its newer text is shown", async () => {
    await open();
    elsewhere("PATCH", "f1", "Prefers water");
    await forget(0);
    expect(status()).toContain("changed meanwhile, so it was not forgotten");
    expect([texts()[0], memory.facts().length]).toEqual(["Prefers water", 3]);
    expect(rows()[0].textContent).not.toContain("Forget this?");
  });

  it("keeps the draft when the fact went away, until it is dropped", async () => {
    await open();
    elsewhere("DELETE", "f1");
    await edit(0, "Prefers cocoa");
    expect(status()).toContain("That fact is gone, so your words were not saved");
    expect([draft().value, rows().length]).toEqual(["Prefers cocoa", 3]);
    expect(rows()[0].textContent).toContain("can no longer be changed");
    search("cat");
    expect(draft().value).toBe("Prefers cocoa");
    press("Drop my words");
    expect(panel().querySelector("textarea")).toBeNull();
    search("");
    expect(texts()).toEqual([MARKUP, "Has a cat"]);
  });

  it("notices a newer text under a draft when another change is undone, and keeps the draft", async () => {
    await open();
    await forget(2);
    press("Edit", rows()[0]);
    type("Prefers cocoa");
    undo().click();
    await settle();
    expect([status(), draft().value]).toEqual(["Undone.", "Prefers cocoa"]);
    expect(rows()[0].textContent).not.toContain("It says now");
    press("Cancel");
    await forget(2);
    press("Edit", rows()[0]);
    type("Prefers cocoa");
    override = (call) => {
      if (call.startsWith("POST")) elsewhere("PATCH", "f1", "Prefers water");
      return null;
    };
    undo().click();
    await settle();
    expect(rows()[0].textContent).toContain("It says now:Prefers water");
    expect(draft().value).toBe("Prefers cocoa");
  });

  it("is not undone over", async () => {
    await open();
    await edit(0, "Prefers cocoa");
    override = (call) => (call.startsWith("POST") ? new Response("", { status: 409 }) : null);
    undo().click();
    await settle();
    expect([status(), undoOffer()]).toEqual(["It was changed meanwhile, so it was not undone.", "no undo"]);
  });

  it("is told from an undo that came too late, and an unclear undo can be tried again", async () => {
    await open();
    await forget(0);
    override = (call) => (call.startsWith("POST") ? new Response("", { status: 503 }) : null);
    undo().click();
    await settle();
    expect([status().includes("may or may not"), undoOffer()]).toEqual([true, "undo"]);
    override = (call) => (call.startsWith("POST") ? new Response("", { status: 404 }) : null);
    undo().click();
    await settle();
    expect([status(), undoOffer()]).toEqual(["That can no longer be undone. Arty keeps an undo for 10 minutes, and loses it at the next change or when it restarts.", "no undo"]);
  });

  it("cannot be changed at all when it came without a version", async () => {
    override = (call) => (call.endsWith("/facts") ? new Response('{"facts":[{"id":"f1","text":"Prefers tea"}]}') : null);
    await open();
    expect(texts()).toEqual(["Prefers tea"]);
    expect(rows()[0].descendants().filter((made) => made.tag === "button")).toEqual([]);
  });
});

describe("the answers of the finished routes", () => {
  it("says that the words are already there, about whom, and keeps the draft in its question", async () => {
    await rebuild({ facts: [{ id: "f1", entity: "Sam", text: "Likes tea" }, { id: "f2", entity: "Sam", text: "Has a cat" }, { id: "f3", text: "Likes tea" }, { id: "f4", text: "Has a dog" }] });
    await open();
    await edit(1, "Likes tea");
    expect([status(), undoOffer()]).toEqual(["Arty already remembers those words about Sam, so they were not saved again.", "no undo"]);
    expect(rows()[1].textContent).toContain("Change it to this?Likes tea");
    press("No, keep it");
    expect(draft().value).toBe("Likes tea");
    press("Cancel");
    await edit(3, "Likes tea");
    expect(status()).toBe("Arty already remembers those words, so they were not saved again.");
    expect(memory.facts().map(({ text }) => text)).toEqual(["Likes tea", "Has a cat", "Likes tea", "Has a dog"]);
  });

  it("says that a fact may be reworded elsewhere, and shows it in its new words", async () => {
    const reworded = [{ id: "f9", text: "Prefers green tea" }, ...FACTS.slice(1)];
    await open();
    await rebuild({ facts: reworded });
    await forget(0);
    expect([status(), texts()[0]]).toEqual([expect.stringMatching(/already gone.*reworded elsewhere.*new words/), "Prefers green tea"]);
    await rebuild();
    await open();
    await rebuild({ facts: reworded });
    await edit(0, "Prefers cocoa");
    expect(status()).toMatch(/your words were not saved.*reworded elsewhere.*new fact/);
    expect([draft().value, rows()[1].textContent]).toEqual(["Prefers cocoa", expect.stringContaining("Prefers green tea")]);
  });

  it("asks about the one line that Arty saves, says why, and takes it for the typed words", async () => {
    await open();
    press("Edit", rows()[0]);
    type("Prefers cocoa\n\nand\ttoast");
    press("Save");
    expect(rows()[0].textContent).toContain("Change it to this?Prefers cocoa and toastArty keeps a fact on one line");
    press("No, keep it");
    expect(draft().value).toBe("Prefers cocoa\n\nand\ttoast");
    press("Save");
    press("Yes, change it");
    await settle();
    expect(requests.find(({ call }) => call.startsWith("PATCH"))!.init.body).toBe('{"text":"Prefers cocoa and toast"}');
    expect([status(), texts()[0], undoOffer()]).toEqual(["Changed.", "Prefers cocoa and toast", "undo"]);
    press("Edit", rows()[0]);
    type("Prefers\ncocoa and toast");
    press("Save");
    expect(panel().querySelector("textarea")).toBeNull();
    expect(rows()[0].textContent).not.toContain("Change it");
  });

  it("does not speak of line breaks when there are none, and counts them as the spaces they become", async () => {
    await open();
    press("Edit", rows()[0]);
    type("x".repeat(1998) + "\n\n\ny");
    press("Save");
    expect(rows()[0].textContent).toContain("one line");
    press("No, keep it");
    type("Prefers cocoa");
    press("Save");
    expect(rows()[0].textContent).not.toContain("one line");
  });

  it("says that an undo is lost when Arty restarted", async () => {
    await open();
    await forget(0);
    await rebuild({ facts: memory.facts() });
    undo().click();
    await settle();
    expect([status(), undoOffer(), texts().length]).toEqual([expect.stringMatching(/no longer be undone.*restarts/), "no undo", 2]);
  });
});

describe("the words of a draft", () => {
  it("are sent without unseen characters and not at all when they are too long or blank", async () => {
    await open();
    press("Edit", rows()[0]);
    type("\u200B\u200F\u200D");
    press("Save");
    expect(status()).toContain("Type what it should say");
    type("x".repeat(2001));
    press("Save");
    expect(status()).toContain("at most 2000 characters");
    type("Prefers\u200F cocoa\u200B");
    press("Save");
    press("Yes, change it");
    await settle();
    expect([memory.facts()[0].text, status()]).toEqual(["Prefers cocoa", "Changed."]);
  });
});

describe("a draft far beyond the limit", () => {
  it("is refused for its length before its words are looked at", async () => {
    await open();
    press("Edit", rows()[0]);
    type(`tea${"\n".repeat(20_000)}cake`);
    press("Save");
    expect([status(), rows()[0].textContent.includes("Change it")]).toEqual(["That is too long. Use at most 2000 characters.", false]);
  });
});

describe("where the focus goes", () => {
  const DELETE_F1 = "DELETE /v1/artybox/memory/facts/f1";

  it("stays in the chat when the answer comes late", async () => {
    await open();
    const held = heldBack(DELETE_F1);
    override = held.override;
    press("Forget", rows()[0]);
    panel().find((made) => made.textContent === "Yes, forget it" && made.tag === "button").focus();
    press("Yes, forget it");
    await settle();
    const chat = page.getElementById("message");
    chat.focus();
    elsewhere("DELETE", "f1");
    held.answer(200, { undo: "undo_1" });
    await settle();
    expect([status(), undoOffer()]).toEqual(["Forgotten.", "undo"]);
    expect(page.activeElement).toBe(chat);
  });

  it("stays on another part of the panel that is still there", async () => {
    await open();
    const held = heldBack(DELETE_F1);
    override = held.override;
    press("Forget", rows()[0]);
    press("Yes, forget it");
    await settle();
    rows()[2].find((made) => made.textContent === "Forget").focus();
    elsewhere("DELETE", "f1");
    held.answer(200);
    await settle();
    expect(page.activeElement).toBe(rows()[1].find((made) => made.textContent === "Forget"));
    const box = panel().find((made) => made.className === "memory-search");
    box.focus();
    press("Forget", rows()[0]);
    press("Yes, forget it");
    box.focus();
    await settle();
    expect(page.activeElement).toBe(box);
  });

  it("moves on from what went away", async () => {
    await open();
    press("Forget", rows()[0]);
    panel().find((made) => made.textContent === "Yes, forget it" && made.tag === "button").focus();
    press("Yes, forget it");
    await settle();
    expect(page.activeElement).toBe(undo());
    undo().click();
    await settle();
    expect(page.activeElement.attributes.get("aria-label")).toBe("Edit: Prefers tea");
  });

  it("keeps the place in a draft while another change is undone", async () => {
    await open();
    await forget(2);
    press("Edit", rows()[0]);
    const held = heldBack("POST /v1/artybox/memory/undo");
    override = held.override;
    undo().click();
    await settle();
    draft().focus();
    draft().setSelectionRange(3, 5);
    held.answer(404);
    await settle();
    expect(page.activeElement).toBe(draft());
    expect([draft().selectionStart, draft().selectionEnd]).toEqual([3, 5]);
  });
});

describe("a session that changes while the list is open", () => {
  const OFFER = "GET /v1/artybox/memory";
  const cameBack = async (target: { fire(type: string): void }, type: string): Promise<void> => {
    target.fire(type);
    await settle();
  };

  it("closes when the window comes back and the session is a guest's or shared", async () => {
    for (const session of ["guest", "shared"]) {
      for (const [target, type] of [[page.window, "focus"], [page, "visibilitychange"]] as const) {
        await rebuild();
        await open();
        await rebuild({ session });
        await cameBack(target, type);
        expect([panel().hidden, rows().length]).toEqual([true, 0]);
        expect(notices.at(-1)).toContain("shared or guest");
      }
    }
  });

  it("names a draft that is lost when it closes, without showing its words, and only when there is one", async () => {
    const closings = [
      [() => (override = (call) => (call === OFFER ? new Response("", { status: 502 }) : null)), "Memory was closed, because Arty did not say whose session this is now."],
      [() => rebuild({ session: "guest" }), "Memory was closed, because this is a shared or guest session now."],
    ] as const;
    const beginnings = [
      [() => undefined, ""],
      [() => press("Edit", rows()[0]), ""],
      [() => press("Forget", rows()[0]), ""],
      [() => (press("Edit", rows()[0]), type("Prefers cocoa")), " The words you typed were not saved."],
      [() => (press("Edit", rows()[0]), type("Prefers cocoa"), press("Save")), " The words you typed were not saved."],
    ] as const;
    for (const [turn, reason] of closings) {
      for (const [begin, lost] of beginnings) {
        override = null;
        await rebuild();
        await open();
        begin();
        await turn();
        await cameBack(page.window, "focus");
        expect([panel().hidden, notices.at(-1)]).toEqual([true, reason + lost]);
      }
    }
  });

  it("keeps the words about a guest when the window finds one before a change was sent", async () => {
    await open();
    const held = heldBack(OFFER);
    override = held.override;
    await forget(0);
    override = null;
    await rebuild({ session: "guest" });
    await cameBack(page.window, "focus");
    held.answer(200, { session: "other", can: [] });
    await settle();
    expect(sentChanges()).toEqual([]);
    expect(notices).toEqual(["Memory was closed, because this is a shared or guest session now. Your change was not sent."]);
  });

  it("says nothing sure about words that were sent and not answered yet", async () => {
    await open();
    const held = heldBack("PATCH /v1/artybox/memory/facts/f1");
    override = held.override;
    await edit(0, "Prefers cocoa");
    await rebuild({ session: "guest" });
    await cameBack(page.window, "focus");
    expect(notices).toEqual(["Memory was closed, because this is a shared or guest session now."]);
    held.answer(504);
    await settle();
    expect(notices.at(-1)).toContain("may not have been made");
  });

  it("names a draft that is lost while another change is under way or while its own was not sent", async () => {
    const closed = "Memory was closed, because this is a shared or guest session now.";
    await open();
    await forget(2);
    press("Edit", rows()[0]);
    type("Prefers cocoa");
    override = heldBack("POST /v1/artybox/memory/undo").override;
    undo().click();
    await settle();
    expect(sentChanges().at(-1)).toContain("POST");
    await rebuild({ session: "guest" });
    await cameBack(page.window, "focus");
    expect(notices).toEqual([`${closed} The words you typed were not saved.`]);
    override = null;
    notices = [];
    await rebuild();
    await open();
    override = heldBack(OFFER).override;
    await edit(0, "Prefers cocoa");
    override = null;
    await rebuild({ session: "guest" });
    await cameBack(page.window, "focus");
    expect(notices).toEqual([`${closed} Your change was not sent. The words you typed were not saved.`]);
  });

  it("closes when the window comes back and the key is refused or nobody answers", async () => {
    for (const code of [401, 403, 502]) {
      override = null;
      await open();
      override = (call) => (call === OFFER ? new Response("", { status: code }) : null);
      await cameBack(page.window, "focus");
      expect([panel().hidden, rows().length], String(code)).toEqual([true, 0]);
    }
    expect(notices.at(-1)).toContain("did not say whose session");
  });

  it("stays open with its draft when it is still the owner's, and does not ask while hidden or closed", async () => {
    await cameBack(page.window, "focus");
    expect(calls).toEqual([]);
    await open();
    press("Edit", rows()[0]);
    type("Prefers cocoa");
    const box = draft();
    const asked = calls.length;
    Object.assign(page, { hidden: true });
    await cameBack(page, "visibilitychange");
    expect(calls).toHaveLength(asked);
    Object.assign(page, { hidden: false });
    await cameBack(page, "visibilitychange");
    expect(calls.slice(asked)).toEqual([OFFER]);
    expect(draft()).toBe(box);
    expect(panel().hidden).toBe(false);
  });

  it("takes away a change that is no longer offered when the window comes back", async () => {
    await open();
    override = (call) => (call === OFFER ? new Response('{"session":"owner","can":["edit"]}') : null);
    await cameBack(page.window, "focus");
    expect(rows()[0].descendants().filter((made) => made.tag === "button").map((made) => made.textContent)).toEqual(["Edit"]);
  });

  it("lets only the latest look close it for want of an answer", async () => {
    await open();
    const held = heldBack(OFFER);
    override = held.override;
    page.window.fire("focus");
    override = null;
    await cameBack(page.window, "focus");
    held.answer(502);
    await settle();
    expect(panel().hidden).toBe(false);
  });

  it("is noticed before a change, which is then not sent", async () => {
    await open();
    await rebuild({ session: "guest" });
    await forget(0);
    expect([panel().hidden, sentChanges()]).toEqual([true, []]);
    expect(notices.at(-1)).toContain("shared or guest");
    expect(notices.at(-1)).toContain("Your change was not sent.");
  });

  it("sends nothing while it is unknown or the change is no longer offered, and keeps the draft", async () => {
    await open();
    override = (call) => (call === OFFER ? new Response("", { status: 502 }) : null);
    await edit(0, "Prefers cocoa");
    expect([sentChanges(), status().includes("Nothing was sent")]).toEqual([[], true]);
    override = (call) => (call === OFFER ? new Response('{"session":"owner","can":["forget"]}') : null);
    press("Yes, change it");
    await settle();
    expect([sentChanges(), status().includes("no longer offers that")]).toEqual([[], true]);
    expect(rows()[0].textContent).toContain("Prefers cocoa");
    override = null;
    press("Yes, change it");
    await settle();
    expect(status()).toBe("Changed.");
  });
});

describe("answers that come too late or not at all", () => {
  const OFFER = "GET /v1/artybox/memory";

  it("does not act on an offer that arrives after closing", async () => {
    await connect();
    for (const late of [{ session: "guest", can: [] }, { session: "owner", can: [] }]) {
      const held = heldBack(OFFER);
      override = held.override;
      toggle().click();
      toggle().click();
      calls = [];
      held.answer(200, late);
      await settle();
      expect([panel().hidden, toggle().hidden, calls, notices]).toEqual([true, false, [], []]);
    }
  });

  it("stops reading when it closes", async () => {
    await connect();
    override = heldBack(OFFER).override;
    toggle().click();
    const offerSignal = requests.at(-1)!.init.signal!;
    expect(offerSignal.aborted).toBe(false);
    press("Close");
    expect(offerSignal.aborted).toBe(true);
    override = heldBack(`${OFFER}/facts`).override;
    toggle().click();
    await settle();
    press("Close");
    expect(requests.at(-1)!.call).toBe(`${OFFER}/facts`);
    expect(requests.at(-1)!.init.signal!.aborted).toBe(true);
  });

  it("does not ask an earlier connection that was replaced before the page settled", async () => {
    let settled: () => void = () => undefined;
    vi.stubGlobal("document", page);
    controls = setupMemory(
      { toggle: toggle() as unknown as HTMLButtonElement, panel: page.getElementById("other") as unknown as HTMLElement },
      { config: () => config, settled: () => new Promise((done) => (settled = done)), closedBecause: () => null, notify: () => undefined },
    );
    controls.connectionChanged();
    const settleFirst = settled;
    controls.connectionChanged();
    settleFirst();
    await settle();
    expect(calls).toEqual([]);
    settled();
    await settle();
    expect(calls).toEqual([OFFER]);
  });

  it("does not show the button for the answer of an earlier connection", async () => {
    const held = heldBack(OFFER);
    override = held.override;
    await connect();
    config = null;
    await connect();
    held.answer(200, { session: "owner", can: [] });
    await settle();
    expect(toggle().hidden).toBe(true);
  });

  it("closes and takes the button away when the offer is refused or gone on opening", async () => {
    for (const code of [401, 403, 404, 501]) {
      override = null;
      await connect();
      override = () => new Response("", { status: code });
      toggle().click();
      await settle();
      expect([panel().hidden, toggle().hidden], String(code)).toEqual([true, true]);
      expect(notices.at(-1)).toContain("no longer offers its memory");
    }
  });

  it("does not open or ask when the server turned plain or went away since", async () => {
    await connect();
    for (const changed of [{ ...CONFIG, plain: true }, null]) {
      config = changed;
      calls = [];
      toggle().click();
      await settle();
      expect([panel().hidden, calls]).toEqual([true, []]);
    }
  });

  it("says when a change fails after closing, and is quiet when it was made", async () => {
    for (const [code, expected] of [[504, 1], [200, 0]] as const) {
      override = null;
      await open();
      const held = heldBack("DELETE /v1/artybox/memory/facts/f1");
      override = held.override;
      await forget(0);
      expect(sentChanges().length).toBeGreaterThan(0);
      press("Close");
      notices = [];
      held.answer(code);
      await settle();
      expect([notices.length, panel().hidden]).toEqual([expected, true]);
    }
  });
});

describe("for a screen reader and other scripts", () => {
  it("names each button, says whether the panel is open and lets each text choose its direction", async () => {
    await connect();
    expect(toggle().attributes.get("aria-expanded")).toBe("false");
    toggle().click();
    expect(toggle().attributes.get("aria-expanded")).toBe("true");
    await settle();
    const labels = rows()[2].descendants().filter((made) => made.tag === "button").map((made) => made.attributes.get("aria-label"));
    expect(labels).toEqual(["Edit: Has a cat", "Forget: Has a cat"]);
    for (const row of rows()) expect(row.find((made) => made.className === "memory-text").attributes.get("dir")).toBe("auto");
    press("Forget", rows()[2]);
    expect(rows()[2].find((made) => made.attributes.get("role") === "group").attributes.get("aria-label")).toBe("Forget this?");
    press("No, keep it");
    press("Edit", rows()[2]);
    expect([draft().attributes.get("dir"), draft().attributes.get("aria-label")]).toEqual(["auto", "What it should say"]);
    press("Close");
    expect(toggle().attributes.get("aria-expanded")).toBe("false");
  });
});
