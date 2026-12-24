import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installFakeDom } from "./helpers/fake-dom";
import { fakeRelay } from "./helpers/fake-relay";

const seen = vi.hoisted(() => ({ mics: [] as { open: boolean }[], drawn: [] as boolean[], looks: [] as number[], waits: [] as number[], workers: [] as { onmessage: (() => void) | null; stopped: boolean }[] }));

vi.mock("../src/micinput", async (original) => ({
  ...(await original<typeof import("../src/micinput")>()),
  BrowserMic: class {
    state = { open: false };
    async open(): Promise<void> {
      this.state.open = true;
      seen.mics.push(this.state);
    }
    close(): void {
      this.state.open = false;
    }
  },
}));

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
      render(_delta: number, draw = true, look = 0, elapsed = 0): void {
        seen.drawn.push(draw);
        seen.looks.push(look);
        seen.waits.push(elapsed);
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
      look = 7;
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
      isWaving = () => false;
      headHeight = () => 1.4;
      bodyHeight = () => 1.6;
      verticalExtent = () => ({ bottom: 0, top: 1.7 });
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
      finishChange = () => undefined;
      settleInIdle = () => undefined;
      update = () => undefined;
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
  stopped = false;
  constructor() {
    seen.workers.push(this);
  }
  terminate(): void {
    this.stopped = true;
  }
}

class FakeRecognition {
  start(): void {}
  stop(): void {}
  abort(): void {}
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

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  dom = installFakeDom();
  relay = fakeRelay();
  seen.mics = [];
  seen.drawn = [];
  seen.looks = [];
  seen.waits = [];
  seen.workers = [];
  Object.assign(dom.window, { SpeechRecognition: FakeRecognition });
  localStorage.setItem("artybox.base-url", "http://127.0.0.1:9");
  dom.element("stream-panel").hidden = true;
  dom.element("addons").hidden = true;
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("fetch", async (url: unknown, init?: RequestInit) => (String(url).includes("__stream/") ? relay.fetch(String(url), init) : new Response("{}", { status: 404 })));
  vi.stubGlobal("Worker", FakeWorker);
  vi.stubGlobal("requestAnimationFrame", (callback: (now: number) => void) => setTimeout(() => callback(performance.now()), 16));
  vi.stubGlobal("cancelAnimationFrame", (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function boot() {
  await import("../src/main");
  await vi.advanceTimersByTimeAsync(6000);
  expect(dom.document.body.dataset.ready).toBe("true");
  const panel = dom.element("stream-panel");
  const power = panel.descendants().find((made) => made.textContent.startsWith("Switch stream output"))!;
  const status = panel.descendants().find((made) => made.getAttribute("role") === "status")!;
  dom.element("stream-toggle").click();
  power.click();
  await vi.advanceTimersByTimeAsync(1500);
  expect(relay.frames.at(-1)!.scene.visible).toBe(true);
  return { panel, power, status };
}

describe("stream output in the page", () => {
  it("tells the room which look the character has and how long the frame took", async () => {
    await boot();
    expect(seen.looks.at(-1)).toBe(7);
    expect(seen.waits.at(-1)).toBeCloseTo(0.016, 3);
    vi.stubGlobal("requestAnimationFrame", (callback: (now: number) => void) => setTimeout(() => callback(performance.now()), 400));
    await vi.advanceTimersByTimeAsync(2000);
    expect(seen.waits.at(-1)).toBeCloseTo(0.4, 3);
  });

  it("closes the panel and releases the relay on Exit", async () => {
    const { panel, power } = await boot();
    expect(panel.hidden).toBe(false);
    dom.element("exit").click();
    await vi.advanceTimersByTimeAsync(100);
    expect(relay.released()).toBe(1);
    expect(panel.hidden).toBe(true);
    expect(dom.element("stream-toggle").getAttribute("aria-expanded")).toBe("false");
    expect(power.textContent).toBe("Switch stream output on");
  });

  it("blanks at once in portrait mode, says so, and keeps saying it", async () => {
    const { status } = await boot();
    const portrait = dom.element("portrait-mode");
    portrait.checked = true;
    const sent = relay.frames.length;
    portrait.dispatch("change");
    expect(relay.frames.slice(sent).map((frame) => frame.scene.visible)).toEqual([false]);
    expect(status.textContent).toContain("turn portrait mode off");
    await vi.advanceTimersByTimeAsync(3000);
    expect(relay.frames.length).toBeGreaterThan(sent + 3);
    expect(relay.frames.slice(sent).every((frame) => !frame.scene.visible)).toBe(true);
    expect(status.textContent).toContain("turn portrait mode off");
  });

  it("keeps a hidden page streaming without drawing and without the hands-free mic", async () => {
    await boot();
    dom.element("handsfree").click();
    await vi.advanceTimersByTimeAsync(100);
    expect(seen.mics.map((mic) => mic.open)).toEqual([true]);
    dom.document.hidden = true;
    dom.document.dispatch("visibilitychange");
    vi.stubGlobal("requestAnimationFrame", () => 0);
    await vi.advanceTimersByTimeAsync(100);
    const sent = relay.frames.length;
    const drawnBefore = seen.drawn.length;
    for (let tick = 0; tick < 30; tick += 1) {
      seen.workers.at(-1)!.onmessage!();
      await vi.advanceTimersByTimeAsync(33);
    }
    expect(relay.frames.length).toBeGreaterThan(sent + 5);
    expect(seen.drawn.slice(drawnBefore)).toEqual(new Array(30).fill(false));
    expect(seen.mics.map((mic) => mic.open)).toEqual([false]);
    expect(dom.element("handsfree").dataset.state).toBe("off");
  });
});
