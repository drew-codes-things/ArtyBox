import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installFakeDom } from "./helpers/fake-dom";

const seen = vi.hoisted(() => ({ loaded: [] as string[], releaseFile: () => undefined as void }));

vi.mock("../src/room", () => ({
  Room: class {
    scene = { add: vi.fn() };
    appliedBackground = { id: "starry" };
    setScenery = vi.fn();
    setMood = vi.fn();
    setWaving = vi.fn();
    setAmbience = vi.fn();
    render = vi.fn();
    resize = vi.fn();
    frame = vi.fn();
    mode = () => "close";
  },
}));
vi.mock("../src/avatar", () => ({
  Avatar: class {
    root = {};
    hasModel = false;
    modelGeneration = 0;
    private newest = 0;
    private settled = 0;
    get isLoading(): boolean {
      return this.newest !== this.settled;
    }
    reserveLoad = () => (this.newest += 1);
    isCurrentLoad = (ticket: number) => ticket === this.newest;
    settleLoad = (ticket: number) => void (this.settled = ticket);
    private adopt(name: string, ticket: number): boolean {
      this.settleLoad(ticket);
      this.hasModel = true;
      seen.loaded.push(name);
      return true;
    }
    loadFromUrl = async (url: string, _others: string[], ticket: number) => this.adopt(url, ticket);
    loadFromFile = async (file: File, _rules: unknown, _limits: unknown, ticket: number) => {
      await new Promise<void>((resolve) => (seen.releaseFile = resolve));
      return this.isCurrentLoad(ticket) && this.adopt(file.name, ticket);
    };
    setState = vi.fn();
    setMouth = vi.fn();
    setFeeling = vi.fn();
    setSpeech = vi.fn();
    update = vi.fn();
    stopSpeechMotion = vi.fn();
    stopMove = vi.fn();
    finishChange = vi.fn();
    triggerGesture = vi.fn();
    canShowMoves = () => false;
    loadClip = async () => undefined;
    hasClip = () => false;
    isWaving = () => false;
    headHeight = () => 1.4;
    bodyHeight = () => 1.6;
    verticalExtent = () => ({ bottom: 0, top: 1.6 });
  },
}));
vi.mock("../src/addons/browser", () => ({ AddonBrowser: class { close = vi.fn(); leaveRoom = vi.fn(); connectionChanged = vi.fn(); changeTargets = () => []; changeAnimations = () => []; } }));
vi.mock("../src/helper/setup", () => ({ setupJobHelper: () => ({ connectionChanged: vi.fn() }) }));
vi.mock("../src/together/panel", () => ({
  setupTogether: () => ({ filmAudible: () => false, personSaid: vi.fn(), interrupt: vi.fn(), followSpeech: vi.fn(), animate: vi.fn(), close: vi.fn() }),
}));
vi.mock("../src/directorpanel", () => ({
  wireDirection: () => ({ tick: vi.fn(), halt: vi.fn(), command: () => false, figureLoaded: vi.fn(), viewChanged: vi.fn(), motionChanged: vi.fn(), cameraTouched: vi.fn() }),
}));
vi.mock("../src/mirror/controls", () => ({
  setupStream: () => ({ spoke: vi.fn(), replyStarted: vi.fn(), tick: vi.fn(), characterHidden: vi.fn(), clearCaption: vi.fn(), switchOff: vi.fn(), closePanel: vi.fn() }),
}));

vi.setConfig({ testTimeout: 30000 });

const DEFAULT_CHARACTER = expect.stringContaining("default.vrm");
const LATER_MS = 1000;
let dom: ReturnType<typeof installFakeDom>;

function answerQuestions(answer: string | null): void {
  Object.assign(dom.window, { prompt: () => answer });
}

async function openWithoutAnswering(): Promise<void> {
  answerQuestions(null);
  await import("../src/main");
  await vi.waitFor(() => expect(dom.document.body.dataset.ready).toBe("true"));
}

async function connectTo(address: string): Promise<void> {
  answerQuestions(address);
  dom.element("connection").click();
  await vi.advanceTimersByTimeAsync(LATER_MS);
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  seen.loaded = [];
  dom = installFakeDom();
  vi.stubGlobal("HTMLElement", class {});
  vi.stubGlobal("navigator", { userAgent: "node" });
  vi.stubGlobal("AudioContext", class {
    state = "running";
    destination = {};
    resume = async () => undefined;
    createAnalyser = () => ({ fftSize: 0, connect: () => undefined, getFloatTimeDomainData: () => undefined });
    createGain = () => ({ gain: { value: 1 }, connect: () => undefined });
  });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 404 }));
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("connecting after the question for the address was cancelled", () => {
  it("shows the character without loading the page again", async () => {
    await openWithoutAnswering();
    expect(seen.loaded).toEqual([]);
    await connectTo("http://127.0.0.1:9");
    expect(seen.loaded).toEqual([DEFAULT_CHARACTER]);
  });

  it("does not load the character again when the address is changed later", async () => {
    await openWithoutAnswering();
    await connectTo("http://127.0.0.1:9");
    await connectTo("http://127.0.0.1:10");
    expect(seen.loaded).toHaveLength(1);
  });

  it("leaves a file the person picked meanwhile alone", async () => {
    await openWithoutAnswering();
    const picker = dom.element("vrm-file");
    Object.assign(picker, { files: [new File(["model"], "mine.vrm")] });
    picker.dispatch("change");
    await vi.advanceTimersByTimeAsync(LATER_MS);
    await connectTo("http://127.0.0.1:9");
    seen.releaseFile();
    await vi.advanceTimersByTimeAsync(LATER_MS);
    expect(seen.loaded).toEqual(["mine.vrm"]);
  });

  it("loads nothing in portrait mode until it is switched off", async () => {
    localStorage.setItem("artybox.portrait", "1");
    await openWithoutAnswering();
    await connectTo("http://127.0.0.1:9");
    expect(seen.loaded).toEqual([]);
    const portrait = dom.element("portrait-mode");
    Object.assign(portrait, { checked: false });
    portrait.dispatch("change");
    await vi.advanceTimersByTimeAsync(LATER_MS);
    expect(seen.loaded).toEqual([DEFAULT_CHARACTER]);
  });
});
