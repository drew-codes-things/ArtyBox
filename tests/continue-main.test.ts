import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installSmallPage, memoryStore, SmallEvent, type SmallElement } from "./helpers/small-dom";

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
    reserveLoad = () => 1;
    isCurrentLoad = () => true;
    loadFromUrl = async () => true;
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

const BRAIN = "http://brain.test";
const CHAT = "http://chat.test";
const OFFER = { type: "artybox.continue.offer", version: 1, title: "Trip", messages: [{ role: "user", content: "their question" }, { role: "assistant", content: "their answer" }] };

interface SentMessage {
  content: string;
  passed_on?: boolean;
}

async function openedByAChat({ address = BRAIN, answers = [] as (string | null)[] } = {}) {
  const page = installSmallPage();
  const posted: string[] = [];
  const opener = { postMessage: (message: { type: string }) => void posted.push(message.type) };
  const requests: { messages: SentMessage[]; signal: AbortSignal }[] = [];
  const brain = { hangs: false };
  const readyWhenAsked: number[] = [];
  const window = Object.assign(page.window, {
    opener,
    location: { hash: "#continue", pathname: "/", search: "", origin: "http://box.test" },
    history: { state: null, replaceState: vi.fn() },
    matchMedia: () => ({ matches: false, addEventListener: vi.fn() }),
    setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
    setInterval: () => 1,
    clearInterval: vi.fn(),
    prompt: () => {
      readyWhenAsked.push(posted.length);
      return answers.shift() ?? null;
    },
  });
  Object.assign(window, { self: window, top: window });
  vi.stubGlobal("window", window);
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal("localStorage", memoryStore({ "artybox.server": "arty", ...(address && { "artybox.base-url": address }) }));
  vi.stubGlobal("sessionStorage", memoryStore());
  vi.stubGlobal("Option", class {
    constructor(text: string) {
      return Object.assign(page.createElement("option"), { value: text });
    }
  });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (!url.endsWith("/v1/chat/completions")) return new Response("", { status: 404 });
    requests.push({ messages: JSON.parse(init!.body as string).messages, signal: init!.signal! });
    if (brain.hangs) return new Promise<Response>(() => undefined);
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "Fine." }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
  await import("../src/main");
  await vi.waitFor(() => expect(page.body.dataset.ready).toBe("true"));
  const type = async (text: string) => {
    const before = requests.length;
    page.getElementById("message").value = text;
    page.getElementById("composer").fire("submit");
    await vi.waitFor(() => expect(requests).toHaveLength(before + 1));
  };
  const offer = async () => {
    page.window.hear(Object.assign(new SmallEvent("message"), { source: opener, origin: CHAT, data: OFFER }));
    await vi.waitFor(() => expect(page.body.querySelector("dialog")).not.toBeNull());
  };
  const offerAndAccept = async () => {
    await offer();
    buttonNamed("Continue").click();
    await vi.waitFor(() => expect(posted.at(-1)).toBe("artybox.continue.taken"));
  };
  const buttonNamed = (name: string): SmallElement => page.body.find(({ tag, textContent }) => tag === "button" && textContent === name);
  const transcript = () => page.body.find(({ id }) => id === "transcript");
  return { page, posted, requests, brain, readyWhenAsked, type, offer, offerAndAccept, buttonNamed, transcript, answers };
}

beforeEach(() => vi.resetModules());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a page opened by a chat on another address", () => {
  it("says ready only after the person was asked for an address and a key", async () => {
    const box = await openedByAChat({ address: "", answers: [BRAIN, "key"] });
    expect(box.readyWhenAsked.length).toBeGreaterThanOrEqual(2);
    expect(box.readyWhenAsked.every((posted) => posted === 0)).toBe(true);
    expect(box.posted).toEqual(["artybox.continue.ready"]);
  });

  it("sends the carried words marked, and never the mark on typed ones", async () => {
    const box = await openedByAChat();
    await box.offerAndAccept();
    await box.type("mine");
    expect(box.requests[0].messages.map(({ content, passed_on }) => [content, passed_on])).toEqual([["their question", true], ["Reply in that conversation: their answer", true], ["mine", undefined]]);
  });

  it("ends the conversation that was open before it takes the new one", async () => {
    const box = await openedByAChat();
    box.brain.hangs = true;
    await box.type("old words");
    await box.offerAndAccept();
    expect(box.requests[0].signal.aborted).toBe(true);
    await box.type("new words");
    expect(JSON.stringify(box.requests[1].messages)).not.toContain("old words");
    expect(box.requests[1].messages).toHaveLength(3);
  });

  it.each([
    ["the connection is forgotten", [""]],
    ["another connection is saved", ["http://other.test", ""]],
  ])("drops the transcript when %s", async (_name, answers) => {
    const box = await openedByAChat();
    await box.offerAndAccept();
    expect(box.transcript().hidden).toBe(false);
    expect(box.transcript().textContent).toContain("their answer");
    box.answers.push(...answers);
    box.page.getElementById("connection").click();
    await vi.waitFor(() => expect(box.transcript().hidden).toBe(true));
    expect(box.transcript().textContent).not.toContain("their");
    expect(box.buttonNamed("Transcript").hidden).toBe(true);
  });

  it("closes the open transcript on the first Escape and stops the reply on the second", async () => {
    const box = await openedByAChat();
    await box.offerAndAccept();
    box.brain.hangs = true;
    await box.type("mine");
    expect(box.transcript().hidden).toBe(true);
    box.buttonNamed("Transcript").click();
    expect(box.transcript().hidden).toBe(false);
    box.page.getElementById("message").fire("keydown", "Escape");
    expect(box.transcript().hidden).toBe(true);
    expect(box.requests[0].signal.aborted).toBe(false);
    box.page.getElementById("message").fire("keydown", "Escape");
    expect(box.requests[0].signal.aborted).toBe(true);
  });

  it("keeps Escape in the question away from a running reply", async () => {
    const box = await openedByAChat();
    box.brain.hangs = true;
    await box.type("mine");
    await box.offer();
    box.page.body.querySelector("dialog")!.fire("keydown", "Escape");
    expect(box.requests[0].signal.aborted).toBe(false);
  });

  it("shows either the menu or the transcript, never one over the other", async () => {
    const box = await openedByAChat();
    await box.offerAndAccept();
    const menu = box.page.getElementById("tools-toggle");
    menu.click();
    expect(box.page.getElementById("bar").dataset.menu).toBe("open");
    expect(box.transcript().hidden).toBe(true);
    box.buttonNamed("Transcript").click();
    expect(box.transcript().hidden).toBe(false);
    expect(box.page.getElementById("bar").dataset.menu).toBe("closed");
    expect(menu.getAttribute("aria-expanded")).toBe("false");
  });
});
