import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installSmallPage, memoryStore } from "./helpers/small-dom";

const seen = vi.hoisted(() => ({ onStage: [] as string[] }));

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
    modelGeneration = 0;
    private newest = 0;
    setState = vi.fn();
    setMouth = vi.fn();
    setFeeling = vi.fn();
    setSpeech = vi.fn();
    update = vi.fn();
    stopSpeechMotion = vi.fn();
    stopMove = vi.fn();
    finishChange = vi.fn();
    canShowMoves = () => false;
    triggerGesture = vi.fn();
    reserveLoad = () => (this.newest += 1);
    isCurrentLoad = (ticket: number) => ticket === this.newest;
    settleLoad = () => undefined;
    loadFromFile = async (file: File) => {
      seen.onStage.push(await file.text());
      return true;
    };
    hasClip = () => false;
    isWaving = () => false;
    headHeight = () => 1.4;
    bodyHeight = () => 1.6;
    verticalExtent = () => ({ bottom: 0, top: 1.6 });
  },
}));
vi.mock("../src/audio", () => ({
  AudioQueue: class {
    unlock = vi.fn();
    stop = vi.fn();
    isMuted = () => false;
    isBlocked = () => false;
    isPlaying = () => false;
    canPlay = () => false;
    volume = () => 0;
    position = () => 0;
    enqueue = async () => 0;
  },
}));
vi.mock("../src/addons/browser", () => ({ AddonBrowser: class { close = vi.fn(); leaveRoom = vi.fn(); connectionChanged = vi.fn(); changeTargets = () => []; changeAnimations = () => []; } }));
vi.mock("../src/helper/setup", () => ({ setupJobHelper: () => ({ connectionChanged: vi.fn() }) }));
vi.mock("../src/healthlight", () => ({
  setupHealthLight: () => ({ check: async () => undefined, health: { setVoice: vi.fn(), setMic: vi.fn(), micProblem: () => null, heardVoiceAnswer: vi.fn() } }),
}));
vi.mock("../src/handsfreeui", () => ({ setupHandsFree: () => ({ isOn: () => false, off: vi.fn(), skipFilmLine: vi.fn() }) }));
vi.mock("../src/together/panel", () => ({
  setupTogether: () => ({ filmAudible: () => false, personSaid: vi.fn(), interrupt: vi.fn(), followSpeech: vi.fn(), animate: vi.fn(), close: vi.fn() }),
}));
vi.mock("../src/directorpanel", () => ({
  wireDirection: () => ({ tick: vi.fn(), halt: vi.fn(), stayBesideFilm: vi.fn(), command: () => false, figureLoaded: vi.fn(), viewChanged: vi.fn(), motionChanged: vi.fn(), cameraTouched: vi.fn() }),
}));
vi.mock("../src/mirror/controls", () => ({
  setupStream: () => ({ spoke: vi.fn(), replyStarted: vi.fn(), tick: vi.fn(), characterHidden: vi.fn(), clearCaption: vi.fn(), switchOff: vi.fn(), closePanel: vi.fn() }),
}));
vi.mock("../src/moves/panel", () => ({ setupMoves: () => ({ cancel: vi.fn(), closePanel: vi.fn(), refreshChanges: vi.fn() }) }));
vi.mock("../src/mixed/session", () => ({ MixedReality: class { active = false; leave = vi.fn(); lookAtPerson = vi.fn(); characterChanging = vi.fn(); } }));
vi.mock("../src/mixed/setup", () => ({ keepFocus: vi.fn(), offerRoomView: vi.fn(), wireRoomView: vi.fn() }));
vi.mock("../src/scenery/control", () => ({ bindScenery: vi.fn(), storedScenery: () => "off" }));

const FIRST = "0123456789abcdef";
const SECOND = "fedcba9876543210";
const LISTING = { characters: [FIRST, SECOND].map((id) => ({ id, name: id, size: 10 })), skipped: [] };

interface Download {
  id: string;
  signal: AbortSignal;
  arrive(): void;
}

async function openedHosted() {
  const page = installSmallPage();
  const downloads: Download[] = [];
  const window = Object.assign(page.window, {
    opener: null,
    location: { hash: "", pathname: "/artybox/", search: "?native=1", origin: "http://box.test" },
    history: { state: null, replaceState: vi.fn() },
    matchMedia: () => ({ matches: false, addEventListener: vi.fn() }),
    setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
    setInterval: () => 1,
    clearInterval: vi.fn(),
  });
  Object.assign(window, { self: window, top: window });
  vi.stubGlobal("window", window);
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal("localStorage", memoryStore());
  vi.stubGlobal("sessionStorage", memoryStore());
  vi.stubGlobal("Option", class {
    constructor(text: string) {
      return Object.assign(page.createElement("option"), { value: text });
    }
  });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/characters")) return Response.json(LISTING);
    const id = /characters\/(\w+)$/.exec(url)?.[1];
    if (!id) return new Response("", { status: 404 });
    const signal = init.signal!;
    return new Promise<Response>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
      downloads.push({ id, signal, arrive: () => resolve(new Response(id)) });
    });
  });
  await import("../src/main");
  await vi.waitFor(() => expect(downloads).toHaveLength(1));
  const pick = async (id: string) => {
    const before = downloads.length;
    page.getElementById("character").value = id;
    page.getElementById("character").fire("change");
    await vi.waitFor(() => expect(downloads).toHaveLength(before + 1));
  };
  return { page, downloads, pick };
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("VITE_ARTYBOX_HOSTED", "1");
  seen.onStage.length = 0;
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("picking another character while one is downloaded", () => {
  it("stops the first download without a word and shows the second character", async () => {
    const { page, downloads, pick } = await openedHosted();
    expect([downloads[0]!.id, downloads[0]!.signal.aborted]).toEqual([FIRST, false]);
    await pick(SECOND);
    expect(downloads.map(({ id, signal }) => [id, signal.aborted])).toEqual([[FIRST, true], [SECOND, false]]);
    downloads[1]!.arrive();
    await vi.waitFor(() => expect(seen.onStage).toEqual([SECOND]));
    expect(page.getElementById("notice").textContent).not.toContain("Could not load");
  });
});
