import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claimHandover, OFFER_WINDOW_MS, type IncomingOffer } from "../src/continue/handover";

const SENDER = "http://chat.test";
const OFFER = { type: "artybox.continue.offer", version: 1, messages: [] };

function memory() {
  const items = new Map<string, string>();
  return { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) };
}

function tab({ hash = "#continue", embedded = false, opened = true } = {}) {
  const posted: { message: unknown; target: string }[] = [];
  const opener = { postMessage: (message: unknown, target: string) => void posted.push({ message, target }) };
  const events = new EventTarget();
  const replaced: string[] = [];
  const page = {
    opener: opened ? opener : null,
    location: { hash, pathname: "/box", search: "?q=1" },
    history: { state: null, replaceState: (_state: unknown, _title: string, url: string) => void replaced.push(url) },
    self: {} as unknown,
    top: {} as unknown,
    addEventListener: (type: "message", listener: (event: MessageEvent) => void) => events.addEventListener(type, listener as EventListener),
    removeEventListener: (type: "message", listener: (event: MessageEvent) => void) => events.removeEventListener(type, listener as EventListener),
    setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
  };
  page.top = embedded ? {} : page.self;
  const deliver = (data: unknown, { source = opener as unknown, origin = SENDER } = {}) => {
    events.dispatchEvent(Object.assign(new Event("message"), { data, source, origin }));
  };
  return { page, opener, posted, replaced, deliver };
}

function listening(options: Parameters<typeof tab>[0] = {}) {
  const box = tab(options);
  const offers: IncomingOffer[] = [];
  const handover = claimHandover(box.page, memory());
  handover?.announce((offer) => void offers.push(offer));
  return { ...box, handover, offers };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("the hand-over", () => {
  it("takes the word out of the address bar and tells the opener only that it is ready", () => {
    const box = listening();
    expect(box.replaced).toEqual(["/box?q=1"]);
    expect(box.posted).toEqual([{ message: { type: "artybox.continue.ready", version: 1 }, target: "*" }]);
  });

  it.each([
    ["without the word", { hash: "" }],
    ["with another hash", { hash: "#continue=abc" }],
    ["embedded in another page", { embedded: true }],
    ["without an opener", { opened: false }],
  ])("does nothing %s", (_name, options) => {
    const box = listening(options);
    expect(box.handover).toBeNull();
    expect(box.posted).toEqual([]);
    expect(box.replaced).toEqual([]);
  });

  it("works once per tab", () => {
    const session = memory();
    expect(claimHandover(tab().page, session)).not.toBeNull();
    expect(claimHandover(tab().page, session)).toBeNull();
  });

  it("takes an offer only from the opener on a web origin, and answers that exact origin", () => {
    const box = listening();
    box.deliver(OFFER, { source: {} });
    box.deliver(OFFER, { source: null });
    box.deliver(OFFER, { origin: "null" });
    box.deliver(OFFER, { origin: "file://" });
    box.deliver({ type: "something.else" });
    box.deliver("artybox.continue.offer");
    box.deliver(null);
    expect(box.offers).toEqual([]);
    box.deliver(OFFER);
    expect(box.offers.map((offer) => offer.origin)).toEqual([SENDER]);
    box.posted.length = 0;
    box.offers[0].reply("taken");
    box.offers[0].reply("refused");
    expect(box.posted).toEqual([{ message: { type: "artybox.continue.taken", version: 1 }, target: SENDER }]);
  });

  it("ignores a second offer", () => {
    const box = listening();
    box.deliver(OFFER);
    box.deliver(OFFER);
    box.deliver(OFFER, { origin: "http://other.test" });
    expect(box.offers).toHaveLength(1);
    expect(box.posted).toHaveLength(1);
  });

  it("ignores an offer that comes late", () => {
    const box = listening();
    vi.advanceTimersByTime(OFFER_WINDOW_MS + 1);
    box.deliver(OFFER);
    expect(box.offers).toEqual([]);
    expect(box.posted).toHaveLength(1);
  });

  it("says ready once however often it is announced", () => {
    const box = listening();
    box.handover?.announce(() => undefined);
    expect(box.posted).toHaveLength(1);
  });
});
