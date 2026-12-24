import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoomConfig } from "../src/config";
import { PHRASES } from "../src/helper/board";
import { HELPER_KEY, setupJobHelper } from "../src/helper/setup";
import { ACTIVE_POLL_MS, MAX_RETRY_MS } from "../src/helper/watcher";
import { HeldDrawing } from "../src/swapgate";

const CONFIG: RoomConfig = { baseUrl: "https://arty.example", apiKey: "made-up", model: "arty", vrmUrl: "/x.vrm" };

class FakeElement {
  hidden = false;
  checked = false;
  textContent = "";
  className = "";
  offsetHeight = 100;
  scrollTop = 0;
  children: FakeElement[] = [];
  readonly dataset: Record<string, string> = {};
  readonly style: Record<string, string> = {};
  readonly attributes: Record<string, string> = {};
  readonly box = { top: 0, bottom: 0, left: 0, right: 390 };
  private readonly listeners = new Map<string, ((event: unknown) => void)[]>();

  set innerHTML(_markup: string) {
    throw new Error("titles must never be read as HTML");
  }

  insertAdjacentHTML(): void {
    throw new Error("titles must never be read as HTML");
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  removeEventListener(): void {}

  fire(type: string, event: unknown = {}): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }

  setAttribute(name: string, value: string): void {
    this.attributes[name] = value;
  }

  getBoundingClientRect() {
    return this.box;
  }

  append(...nodes: FakeElement[]): void {
    this.children.push(...nodes);
  }

  replaceChildren(...nodes: FakeElement[]): void {
    this.children = nodes;
  }
}

function page(stored: Record<string, string> = {}) {
  const ids = ["job-helper", "bar", "bottom", "jobs-waiting", "jobs-panel", "exit", "reenter"];
  const byId = Object.fromEntries(ids.map((id) => [id, new FakeElement()]));
  byId["jobs-waiting"].hidden = true;
  byId["jobs-panel"].hidden = true;
  byId.bar.box.bottom = 60;
  byId.bottom.box.top = 700;
  const document = Object.assign(new FakeElement(), {
    getElementById: (id: string) => byId[id] ?? null,
    createElement: () => new FakeElement(),
    createElementNS: () => new FakeElement(),
  });
  const world = { title: "Tidy", state: "running", present: true, signals: [] as AbortSignal[], answer: true };
  const fetch = vi.fn((_url: string, init: RequestInit) => {
    world.signals.push(init.signal!);
    if (!world.answer) return new Promise<never>(() => {});
    const body = { jobs: [{ id: "a", title: world.title, state: world.state }] };
    return Promise.resolve({ ok: true, status: 200, json: async () => body });
  });
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", Object.assign(new FakeElement(), { visualViewport: null }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored[key] ?? null,
    setItem: (key: string, value: string) => {
      stored[key] = value;
    },
  });
  const heard: string[] = [];
  const start = (drawing?: HeldDrawing) => setupJobHelper({ config: () => CONFIG, settled: async () => {}, inRoom: () => world.present, announced: (news) => heard.push(news), drawing });
  const stack = () => byId.bottom.children;
  const root = () => stack()[0];
  const bubbles = () => root().children[0].children.map((bubble) => bubble.textContent);
  const announcer = () => stack()[1].textContent;
  return { byId, document, world, fetch, stored, start, root, bubbles, announcer, heard };
}

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("job helper on the page", () => {
  it("puts titles on the page as text and never as HTML", async () => {
    const { world, start, bubbles, byId } = page();
    world.title = "<img src=x onerror=alert(1)>";
    start();
    await pass(0);
    expect(bubbles()).toEqual([world.title, PHRASES.running]);
    expect(byId["jobs-panel"].children.map((line) => line.textContent)).toEqual([`${world.title}: ${PHRASES.running}`]);
  });

  it("says on the helper how many jobs wait for the person", async () => {
    const { world, start, root } = page();
    start();
    await pass(0);
    expect(root().dataset.waiting).toBe("0");
    world.state = "approval";
    await pass(ACTIVE_POLL_MS);
    expect(root().dataset.waiting).toBe("1");
  });

  it("speaks an approval once while its title keeps changing", async () => {
    const { world, start, announcer } = page();
    start();
    await pass(0);
    expect(announcer()).toBe("");
    world.state = "approval";
    await pass(ACTIVE_POLL_MS);
    const said = announcer();
    expect(said).toBe(`Tidy: ${PHRASES.approval}.`);
    world.title = "Tidy more";
    await pass(ACTIVE_POLL_MS);
    expect(announcer()).toBe(said);
  });

  it("hands the same news on for a view that cannot show the page", async () => {
    const { world, start, heard } = page();
    start();
    await pass(0);
    world.state = "approval";
    await pass(ACTIVE_POLL_MS);
    expect(heard.filter(Boolean)).toEqual([`Tidy: ${PHRASES.approval}.`]);
  });

  it("waits to be drawn, shows only the newest news, and hides without waiting", async () => {
    const { world, start, root, bubbles, byId } = page();
    const drawing = new HeldDrawing();
    start(drawing);
    await pass(0);
    expect(root().hidden).toBe(true);
    expect(drawing.look).toBe(1);
    world.state = "approval";
    await pass(ACTIVE_POLL_MS);
    expect([root().hidden, drawing.look]).toEqual([true, 2]);
    drawing.show();
    expect(root().hidden).toBe(false);
    expect(bubbles()).toEqual(["Tidy", PHRASES.approval]);
    world.state = "running";
    await pass(ACTIVE_POLL_MS);
    expect(bubbles()).toEqual(["Tidy", PHRASES.approval]);
    byId["job-helper"].checked = false;
    byId["job-helper"].fire("change");
    expect(root().hidden).toBe(true);
    drawing.show();
    expect(root().hidden).toBe(true);
  });

  it("remembers the switch", async () => {
    const first = page();
    first.start();
    first.byId["job-helper"].checked = false;
    first.byId["job-helper"].fire("change");
    expect(first.stored[HELPER_KEY]).toBe("0");
    const again = page(first.stored);
    again.start();
    await pass(MAX_RETRY_MS);
    expect(again.byId["job-helper"].checked).toBe(false);
    expect(again.fetch).not.toHaveBeenCalled();
    again.byId["job-helper"].checked = true;
    again.byId["job-helper"].fire("change");
    expect(again.stored[HELPER_KEY]).toBe("1");
  });

  it("stops and hides on Exit and starts again at once on coming back", async () => {
    const { world, fetch, start, root, byId } = page();
    start();
    await pass(0);
    world.answer = false;
    await pass(ACTIVE_POLL_MS);
    world.present = false;
    byId.exit.fire("click");
    expect(root().hidden).toBe(true);
    expect(world.signals.at(-1)!.aborted).toBe(true);
    const asked = fetch.mock.calls.length;
    await pass(MAX_RETRY_MS);
    expect(fetch).toHaveBeenCalledTimes(asked);
    expect(vi.getTimerCount()).toBe(0);
    world.present = true;
    byId.reenter.fire("click");
    expect(root().hidden).toBe(true);
    await pass(0);
    expect(fetch).toHaveBeenCalledTimes(asked + 1);
  });

  it("stops in a hidden tab and asks at once when it is shown", async () => {
    const { world, fetch, document, start, root } = page();
    start();
    await pass(0);
    world.answer = false;
    await pass(ACTIVE_POLL_MS);
    document.hidden = true;
    document.fire("visibilitychange");
    expect(world.signals.at(-1)!.aborted).toBe(true);
    expect(root().hidden).toBe(true);
    await pass(MAX_RETRY_MS);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
    world.answer = true;
    document.hidden = false;
    document.fire("visibilitychange");
    await pass(0);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(root().hidden).toBe(false);
  });

  it("asks again at once when told the connection changed", async () => {
    const { fetch, start } = page();
    const helper = start();
    await pass(0);
    helper.connectionChanged();
    await pass(0);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("offers a count and a list when there is no room for the bubble", async () => {
    const { world, start, root, byId, document } = page();
    const badge = byId["jobs-waiting"];
    const panel = byId["jobs-panel"];
    byId.bottom.box.top = 100;
    start();
    await pass(0);
    expect(root().dataset.size).toBe("none");
    expect(badge.hidden).toBe(true);
    world.state = "approval";
    await pass(ACTIVE_POLL_MS);
    expect([badge.hidden, badge.textContent, panel.hidden]).toEqual([false, "1", true]);
    expect(badge.attributes["aria-label"]).toContain("1 waiting for you");
    badge.fire("click");
    expect([panel.hidden, badge.attributes["aria-expanded"]]).toEqual([false, "true"]);
    expect(panel.children[0].textContent).toBe(`Tidy: ${PHRASES.approval}`);
    document.fire("keydown", { key: "Escape" });
    expect(panel.hidden).toBe(true);
    badge.fire("click");
    world.state = "running";
    await pass(ACTIVE_POLL_MS);
    expect([badge.hidden, panel.hidden]).toEqual([true, true]);
  });

  it.each([
    ["covers the way up on a phone", { top: 100, bottom: 400, left: 8, right: 380 }, "none", false],
    ["stands beside the character on a wide screen", { top: 100, bottom: 400, left: 0, right: 100 }, "full", true],
    ["is closed", { top: 0, bottom: 0, left: 0, right: 0 }, "full", true],
  ])("looks at the film panel when it %s", async (_where, box, size, countHidden) => {
    const { world, start, root, byId } = page();
    byId.together = new FakeElement();
    Object.assign(byId.together.box, box);
    Object.assign(byId.bottom.box, { top: 450, left: 200, right: 390 });
    world.state = "approval";
    start();
    await pass(0);
    expect(root().dataset.size).toBe(size);
    expect(byId["jobs-waiting"].hidden).toBe(countHidden);
  });

  it("never takes the count away while it still counts, so the keyboard stays on it", async () => {
    const { world, start, byId } = page();
    const badge = byId["jobs-waiting"];
    byId.bottom.box.top = 100;
    world.state = "approval";
    start();
    await pass(0);
    const seen: boolean[] = [];
    let hidden = badge.hidden;
    Object.defineProperty(badge, "hidden", { get: () => hidden, set: (value: boolean) => { hidden = value; seen.push(value); } });
    world.title = "Tidy the attic";
    await pass(ACTIVE_POLL_MS);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen).not.toContain(true);
  });

  it("comes back when only its own count was taking the room", async () => {
    const { world, start, byId, root } = page();
    const badge = byId["jobs-waiting"];
    byId.together = new FakeElement();
    Object.assign(byId.together.box, { top: 100, bottom: 400 });
    byId.bottom.getBoundingClientRect = () => {
      const takesRoom = !badge.hidden && badge.style.position !== "absolute";
      return { ...byId.bottom.box, top: takesRoom ? 160 : 450 };
    };
    world.state = "approval";
    start();
    await pass(0);
    expect(badge.hidden).toBe(false);
    byId.together.box.bottom = 0;
    byId.together.box.top = 0;
    world.title = "Tidy the attic";
    await pass(ACTIVE_POLL_MS);
    expect([root().dataset.size, badge.hidden, badge.style.position]).toEqual(["full", true, ""]);
  });

  it.each([
    ["stops the open list below a film panel above it", { top: 100, bottom: 400, left: 8, right: 380 }, "92px"],
    ["keeps a few lines of the list when the film panel leaves no room", { top: 100, bottom: 500, left: 8, right: 380 }, "48px"],
    ["leaves the list alone beside a film panel", { top: 100, bottom: 400, left: 400, right: 800 }, ""],
    ["leaves the list alone under a film panel it does not reach", { top: 100, bottom: 250, left: 8, right: 380 }, ""],
  ])("%s", async (_name, film, height) => {
    const { world, start, byId } = page();
    const panel = byId["jobs-panel"];
    byId.together = new FakeElement();
    Object.assign(byId.together.box, film);
    Object.assign(byId.bottom.box, { top: 450, left: 8, right: 380 });
    Object.assign(panel.box, { top: 300, bottom: 500, left: 8, right: 380 });
    world.state = "approval";
    start();
    await pass(0);
    byId["jobs-waiting"].fire("click");
    expect(panel.style.maxHeight ?? "").toBe(height);
    byId["jobs-waiting"].fire("click");
    expect(panel.style.maxHeight).toBe("");
  });

  async function openListUnderFilm(beforeStart = (): unknown => undefined) {
    const made = page();
    beforeStart();
    const panel = made.byId["jobs-panel"];
    made.byId.together = new FakeElement();
    Object.assign(made.byId.together.box, { top: 100, bottom: 400, left: 8, right: 380 });
    Object.assign(made.byId.bottom.box, { top: 450, left: 8, right: 380 });
    Object.assign(panel.box, { top: 300, bottom: 500, left: 8, right: 380 });
    made.world.state = "approval";
    made.start();
    await pass(0);
    made.byId["jobs-waiting"].fire("click");
    const layOutAgain = () => (window as unknown as FakeElement).fire("resize");
    return { ...made, panel, film: made.byId.together, layOutAgain };
  }

  it("keeps the open list where it was scrolled to when the page is laid out again", async () => {
    const { panel, layOutAgain } = await openListUnderFilm();
    let limit = panel.style.maxHeight;
    Object.defineProperty(panel.style, "maxHeight", {
      get: () => limit,
      set: (value: string) => {
        limit = value;
        if (value === "") panel.scrollTop = 0;
      },
    });
    panel.scrollTop = 37;
    layOutAgain();
    expect([panel.style.maxHeight, panel.scrollTop]).toEqual(["92px", 37]);
  });

  it("moves the list limit when the film panel changes size", async () => {
    const { panel, film, layOutAgain } = await openListUnderFilm();
    expect(panel.style.maxHeight).toBe("92px");
    film.box.bottom = 420;
    layOutAgain();
    expect(panel.style.maxHeight).toBe("72px");
    film.box.bottom = 0;
    film.box.top = 0;
    layOutAgain();
    expect(panel.style.maxHeight).toBe("");
  });

  it("watches the film panel and lays the list out again when it changes", async () => {
    const watchers: { layOut: () => void; watched: unknown[] }[] = [];
    const observe = () => vi.stubGlobal("ResizeObserver", class {
      private readonly watcher = { layOut: () => {}, watched: [] as unknown[] };
      constructor(layOut: () => void) {
        this.watcher.layOut = layOut;
        watchers.push(this.watcher);
      }
      observe(target: unknown): void {
        this.watcher.watched.push(target);
      }
      disconnect(): void {
        this.watcher.watched.length = 0;
      }
    });
    const { panel, film, world, byId } = await openListUnderFilm(observe);
    expect(watchers).toHaveLength(1);
    expect(watchers[0].watched).toContain(film);
    film.box.bottom = 420;
    watchers[0].layOut();
    expect(panel.style.maxHeight).toBe("72px");
    world.present = false;
    byId["job-helper"].checked = false;
    byId["job-helper"].fire("change");
    expect(watchers[0].watched).toEqual([]);
  });

  it("has no count while the bubble is shown", async () => {
    const { world, start, byId, root } = page();
    world.state = "approval";
    start();
    await pass(0);
    expect(root().dataset.size).toBe("full");
    expect(byId["jobs-waiting"].hidden).toBe(true);
  });
});
