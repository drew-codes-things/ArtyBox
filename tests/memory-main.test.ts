import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeElement, installFakeDom } from "./helpers/fake-dom";
import { fakeRelay } from "./helpers/fake-relay";

vi.mock("../src/room", async () => {
  const { Group } = await vi.importActual<typeof import("three")>("three");
  return {
    Room: class {
      scene = new Group();
      appliedBackground = { id: "starry", clearColor: 0, failure: null, defaultAlsoFailed: false };
      setScenery(): void {}
      setAmbience(): void {}
      setMood(): void {}
      setWaving(): void {}
      mode(): string {
        return "close";
      }
      resize(): void {}
      frame(): void {}
      render(): void {}
      setPhotoBackdrop(): void {}
      setOrbit(): void {}
      orbitState(): object {
        return {};
      }
    },
  };
});

vi.mock("../src/avatar", async () => {
  const { Group } = await vi.importActual<typeof import("three")>("three");
  return {
    Avatar: class {
      root = new Group();
      vrm: unknown = null;
      modelSource: Blob | null = null;
      visibilityRules = null;
      get hasModel(): boolean {
        return this.vrm !== null;
      }
      reserveLoad = () => 1;
      isCurrentLoad = () => true;
      loadFromUrl = async () => {
        this.vrm = { humanoid: { getNormalizedBoneNode: () => null }, expressionManager: null };
        this.modelSource = new Blob(["model"]);
        return true;
      };
      attachedLooks = () => [];
      attachedItemIds = () => [];
      detachItem = () => undefined;
      clearUserClips = () => undefined;
      isWaving = () => false;
      headHeight = () => 1.4;
      bodyHeight = () => 1.6;
      verticalExtent = () => ({ bottom: 0, top: 1.7 });
      canShowMoves = () => false;
      hasClip = () => false;
      loadClip = async () => undefined;
      triggerGesture = () => true;
      setState = () => undefined;
      setMouth = () => undefined;
      setFeeling = () => undefined;
      playCuedGesture = () => true;
      setSpeech = () => undefined;
      stopSpeechMotion = () => undefined;
      stopMove = () => undefined;
      settleInIdle = () => undefined;
      update = () => undefined;
      holdForPhoto = () => undefined;
      releasePhoto = () => undefined;
    },
  };
});

vi.mock("../src/directorpanel", () => ({
  wireDirection: () => ({
    tick: vi.fn(), halt: vi.fn(), command: () => false, figureLoaded: vi.fn(), viewChanged: vi.fn(), motionChanged: vi.fn(), cameraTouched: vi.fn(),
  }),
}));
vi.mock("../src/helper/setup", () => ({ setupJobHelper: () => ({ connectionChanged: vi.fn() }) }));
vi.mock("../src/together/panel", () => ({
  setupTogether: () => ({
    filmAudible: () => false, holdFilm: () => ({ release: vi.fn() }), personSaid: vi.fn(), interrupt: vi.fn(), followSpeech: vi.fn(), animate: vi.fn(), close: vi.fn(),
  }),
}));

vi.setConfig({ testTimeout: 30000 });

class FakeWorker {
  onmessage: (() => void) | null = null;
  terminate(): void {}
}

class FakeAudioContext {
  state = "running";
  destination = {};
  resume = async () => undefined;
  close = async () => undefined;
  createAnalyser = () => ({ fftSize: 0, connect: () => undefined, getFloatTimeDomainData: () => undefined });
  createGain = () => ({ gain: { value: 1 }, connect: () => undefined });
}

let dom: ReturnType<typeof installFakeDom>;
let relay: ReturnType<typeof fakeRelay>;
let asked: string[];
let names: (string | null)[];
let addonCalls: string[];
let isPlain: boolean;
let isKeyRefused: boolean;
let wantedKey: string | null;

const BRAIN_ANSWERS: Record<string, object> = {
  "/v1/artybox/memory": { session: "owner", can: ["edit", "forget"] },
  "/v1/artybox/memory/facts": { facts: [{ id: "f1", text: "Prefers tea" }] },
  "/v1/artybox/addons": { addons: [{ id: "crown", name: "Crown", kind: "item", size: 9, file: "crown.glb", licence: "CC0", author: "Robin" }], skipped: [], manifest: null },
};

function answer(url: string, init?: RequestInit): Response | Promise<Response> {
  if (url.includes("__stream/")) return relay.fetch(url, init);
  const { pathname } = new URL(url, "http://127.0.0.1:5173");
  if (pathname.startsWith("/v1/artybox/memory")) {
    asked.push(pathname);
    names.push(new Headers(init?.headers).get("X-Arty-Via"));
  }
  if (pathname.startsWith("/v1/artybox/addons")) addonCalls.push(`${url} ${new Headers(init?.headers).get("Authorization")}`);
  if (wantedKey !== null && new Headers(init?.headers).get("Authorization") !== `Bearer ${wantedKey}`) return new Response("", { status: 401 });
  if (pathname === "/v1/models" && isKeyRefused) return new Response("", { status: 401 });
  if (pathname === "/v1/models") return Response.json(isPlain ? { data: [{ id: "arty" }] } : { auto: { id: "auto" }, data: [{ id: "arty" }] });
  const body = BRAIN_ANSWERS[pathname];
  return body ? Response.json(body) : new Response("{}", { status: 404 });
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  dom = installFakeDom();
  relay = fakeRelay();
  localStorage.setItem("artybox.base-url", "http://127.0.0.1:9");
  for (const id of ["stream-panel", "gestures-panel", "photo-panel", "addons"]) dom.element(id).hidden = true;
  asked = [];
  names = [];
  addonCalls = [];
  isPlain = false;
  isKeyRefused = false;
  wantedKey = null;
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("fetch", async (url: unknown, init?: RequestInit) => answer(String(url), init));
  vi.stubGlobal("Worker", FakeWorker);
  vi.stubGlobal("requestAnimationFrame", (callback: (now: number) => void) => setTimeout(() => callback(performance.now()), 16));
  vi.stubGlobal("cancelAnimationFrame", (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function boot(): Promise<void> {
  await import("../src/main");
  await vi.advanceTimersByTimeAsync(6000);
  expect(dom.document.body.dataset.ready).toBe("true");
}

const toggle = () => dom.element("memory-toggle");
const panel = () => dom.element("memory-panel");

async function openMemory(): Promise<void> {
  toggle().click();
  await vi.advanceTimersByTimeAsync(100);
}

async function switchStreamOn(): Promise<void> {
  dom.element("stream-toggle").click();
  dom.element("stream-panel").descendants().find((made) => made.textContent.startsWith("Switch stream output"))!.click();
  await vi.advanceTimersByTimeAsync(1500);
  expect(dom.element("stream-pause").hidden).toBe(false);
}

function expectClosed(): void {
  expect(panel().hidden).toBe(true);
  expect(panel().textContent).not.toContain("Prefers tea");
}

describe("memory in the page", () => {
  it("is offered with an Arty that has it and opens on the facts", async () => {
    await boot();
    expect(toggle().hidden).toBe(false);
    expect(asked).toEqual(["/v1/artybox/memory"]);
    await openMemory();
    expect(panel().hidden).toBe(false);
    expect(panel().textContent).toContain("Prefers tea");
  });

  it("names the app it runs in: the web, or the desktop in the ArtyBox window", async () => {
    await boot();
    await openMemory();
    expect(names).toEqual(["web", "web", "web"]);
    names = [];
    vi.resetModules();
    Object.assign(dom.window, { ArtyBoxShell: { ask: () => null, openServer: async () => null, saveKey: async () => true } });
    await boot();
    expect(names).toEqual(["desktop"]);
  });

  it("is absent with a plain chat server, which is not asked", async () => {
    isPlain = true;
    await boot();
    expect([toggle().hidden, asked]).toEqual([true, []]);
  });

  it("closes when a stream starts and stays closed while it is on, hidden or not", async () => {
    await boot();
    await openMemory();
    await switchStreamOn();
    expectClosed();
    asked = [];
    await openMemory();
    dom.element("stream-pause").click();
    await openMemory();
    expectClosed();
    expect(asked).toEqual([]);
    expect(dom.element("notice").textContent).toContain("stream output is on");
  });

  it("closes for photo mode and stays closed in it", async () => {
    await boot();
    await openMemory();
    dom.element("photo-open").click();
    expect(dom.document.body.dataset.photo).toBe("on");
    expectClosed();
    await openMemory();
    expectClosed();
    expect(dom.element("notice").textContent).toContain("photo mode");
  });

  it("closes on Exit and with the menu", async () => {
    await boot();
    await openMemory();
    dom.element("exit").click();
    expectClosed();
    await openMemory();
    expectClosed();
    dom.element("reenter").click();
    dom.element("tools-toggle").click();
    await openMemory();
    expect(panel().hidden).toBe(false);
    dom.element("tools-toggle").click();
    expectClosed();
  });

  it("closes when the status light finds that the key is refused", async () => {
    await boot();
    await openMemory();
    isKeyRefused = true;
    await vi.advanceTimersByTimeAsync(31000);
    expectClosed();
  });

  it("comes back once the key that Arty wants was typed", async () => {
    await boot();
    wantedKey = "made-up-key";
    Object.assign(dom.window, { prompt: () => "made-up-key" });
    dom.element("message").value = "hello";
    dom.element("composer").dispatch("submit");
    await vi.advanceTimersByTimeAsync(1000);
    expect(dom.element("notice").textContent).toContain("Key saved");
    expect(toggle().hidden).toBe(false);
    await openMemory();
    expect(panel().textContent).toContain("Prefers tea");
  });

  it("closes when the Arty app signs out in another tab, and not for other stored things", async () => {
    await boot();
    await openMemory();
    dom.window.dispatch("storage", { key: "artybox.helper" });
    expect(panel().hidden).toBe(false);
    dom.window.dispatch("storage", { key: "arty.connection" });
    expectClosed();
    await vi.advanceTimersByTimeAsync(100);
    await openMemory();
    dom.window.dispatch("storage", { key: null });
    expectClosed();
  });

  it("closes before the questions about another connection are over", async () => {
    await boot();
    await openMemory();
    const wasClosed: boolean[] = [];
    Object.assign(dom.window, {
      prompt: (_question: string, current?: string) => {
        wasClosed.push(panel().hidden);
        return current ?? "";
      },
    });
    dom.element("connection").click();
    expect(wasClosed.length).toBeGreaterThan(2);
    expect(wasClosed.at(-1)).toBe(true);
    expectClosed();
    await vi.advanceTimersByTimeAsync(6000);
  });

  it("goes away when the connection is forgotten", async () => {
    await boot();
    await openMemory();
    Object.assign(dom.window, { prompt: () => "" });
    dom.element("connection").click();
    await vi.advanceTimersByTimeAsync(100);
    expectClosed();
    expect(toggle().hidden).toBe(true);
  });
});

describe("the add-ons of the server in the page", () => {
  const served = () => dom.element("addons-served").textContent;

  async function openAddons(): Promise<void> {
    Object.assign(dom.element("addons-list").ownerDocument, { createElement: (tag: string) => new FakeElement(tag) });
    dom.element("addons-toggle").click();
    await vi.advanceTimersByTimeAsync(100);
  }

  it("are asked of the connected Arty when the panel opens, and shown with their licence", async () => {
    await boot();
    expect(addonCalls).toEqual([]);
    await openAddons();
    expect(addonCalls).toEqual(["http://127.0.0.1:9/v1/artybox/addons null"]);
    expect(served()).toBe("On the server: 1 item, 0 animations.");
    expect(dom.element("addons-list").textContent).toContain("Crown");
    expect(dom.element("addons-list").textContent).toContain("Licence: CC0, by Robin");
  });

  it("are not asked of a plain chat server", async () => {
    isPlain = true;
    await boot();
    await openAddons();
    expect([addonCalls, served()]).toEqual([[], ""]);
  });

  it("are asked of the new server with the new key after the connection changed", async () => {
    await boot();
    await openAddons();
    const typed = ["http://127.0.0.1:8", "new-key"];
    Object.assign(dom.window, { prompt: (_question: string, current?: string) => typed.shift() ?? current ?? "" });
    dom.element("connection").click();
    await vi.advanceTimersByTimeAsync(6000);
    expect(addonCalls).toEqual(["http://127.0.0.1:9/v1/artybox/addons null", "http://127.0.0.1:8/v1/artybox/addons Bearer new-key"]);
  });

  async function sendMessage(): Promise<void> {
    dom.element("message").value = "hello";
    dom.element("composer").dispatch("submit");
    await vi.advanceTimersByTimeAsync(1000);
  }

  it("go away when Arty refuses the key and no other is typed", async () => {
    await boot();
    await openAddons();
    wantedKey = "made-up-key";
    Object.assign(dom.window, { prompt: () => null });
    await sendMessage();
    expect(dom.element("addons-list").textContent).not.toContain("Crown");
    expect(served()).toBe("The server did not accept the key for its items and animations.");
  });

  it("are asked for with the new key once it was typed", async () => {
    await boot();
    await openAddons();
    wantedKey = "made-up-key";
    Object.assign(dom.window, { prompt: () => "made-up-key" });
    await sendMessage();
    expect(addonCalls.at(-1)).toBe("http://127.0.0.1:9/v1/artybox/addons Bearer made-up-key");
    expect(served()).toBe("On the server: 1 item, 0 animations.");
  });

  it("go away when the connection is forgotten", async () => {
    await boot();
    await openAddons();
    Object.assign(dom.window, { prompt: () => "" });
    dom.element("connection").click();
    await vi.advanceTimersByTimeAsync(100);
    expect(dom.element("addons-list").textContent).not.toContain("Crown");
    expect(served()).toBe("");
  });
});
