import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatCommand, MovedChat, PetLook, PetReport } from "../src/pet/bridge";
import { installFakeDom } from "./helpers/fake-dom";

const seen = vi.hoisted(() => ({
  mics: [] as { open: boolean }[],
  micFailure: null as string | null,
  micWait: null as Promise<void> | null,
  drawn: 0,
  looks: new Set<number>(),
  frames: 0,
  backdrops: [] as string[],
  cameras: [] as string[],
  sceneries: 0,
  avatars: [] as { isNapping: boolean }[],
  requests: [] as { model: string; messages: { content: string }[]; key: string | null }[],
  memoryCalls: [] as string[],
  modelWait: null as Promise<void> | null,
  layouts: [] as (() => void)[],
}));

vi.mock("../src/micinput", async (original) => ({
  ...(await original<typeof import("../src/micinput")>()),
  BrowserMic: class {
    state = { open: false };
    async open(): Promise<void> {
      await seen.micWait;
      if (seen.micFailure) throw new DOMException("no", seen.micFailure);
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
      setPhotoBackdrop = (backdrop: string) => void seen.backdrops.push(backdrop);
      standOnTheEdge = () => void seen.cameras.push("edge");
      setScenery = () => void (seen.sceneries += 1);
      setAmbience = () => undefined;
      setMood = () => undefined;
      setWaving = () => undefined;
      mode = () => "full";
      resize = () => undefined;
      frame = () => undefined;
      render = (_deltaSeconds: number, _draw: boolean, look: number) => {
        seen.drawn += 1;
        seen.looks.add(look);
        return true;
      };
    },
  };
});

vi.mock("../src/avatar", async () => {
  const { Group } = await vi.importActual<typeof import("three")>("three");
  return {
    Avatar: class {
      root = new Group();
      vrm: unknown = null;
      look = 0;
      isReady = true;
      hasModel = false;
      isNapping = false;
      constructor() {
        seen.avatars.push(this);
      }
      reserveLoad = () => 1;
      isCurrentLoad = () => true;
      loadFromUrl = async () => {
        await seen.modelWait;
        return (this.hasModel = true);
      };
      isWaving = () => false;
      headHeight = () => 1.4;
      bodyHeight = () => 1.6;
      verticalExtent = () => ({ bottom: 0, top: 1.7 });
      hasClip = () => false;
      loadClip = async () => undefined;
      canShowMoves = () => false;
      triggerGesture = () => true;
      setState = () => undefined;
      setMouth = () => undefined;
      setFeeling = () => undefined;
      setSpeech = () => undefined;
      stopSpeechMotion = () => undefined;
      stopMove = () => undefined;
      settleInIdle = () => undefined;
      releasePose = () => undefined;
      update = () => undefined;
    },
  };
});

const direction = vi.hoisted(() => ({ ticks: 0, commands: [] as string[] }));
vi.mock("../src/directorpanel", () => ({
  wireDirection: () => ({
    tick: () => void (direction.ticks += 1),
    command: (text: string) => direction.commands.push(text) > 0 && text === "walk around",
    halt: vi.fn(), figureLoaded: vi.fn(), viewChanged: vi.fn(), motionChanged: vi.fn(), cameraTouched: vi.fn(),
  }),
}));
vi.mock("../src/helper/setup", () => ({ setupJobHelper: () => ({ connectionChanged: vi.fn() }) }));
vi.mock("../src/together/panel", () => ({
  setupTogether: () => ({
    filmAudible: () => false, holdFilm: () => ({ release: vi.fn(), wasAudible: () => false }), personSaid: vi.fn(), interrupt: vi.fn(), followSpeech: vi.fn(), animate: vi.fn(), close: vi.fn(),
  }),
}));
vi.mock("../src/mirror/controls", () => ({
  setupStream: () => ({ isOn: () => false, tick: vi.fn(), spoke: vi.fn(), replyStarted: vi.fn(), clearCaption: vi.fn(), characterHidden: vi.fn(), switchOff: vi.fn(), closePanel: vi.fn() }),
}));

const CHECKS_MODULE = pathToFileURL(join(import.meta.dirname, "..", "desktop", "src", "checks.mjs")).href;

class FakeRecognition {
  static latest: FakeRecognition | null = null;
  onresult: ((event: object) => void) | null = null;
  onend: (() => void) | null = null;
  constructor() {
    FakeRecognition.latest = this;
  }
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

const SERVER = "https://brain.example";
const MEMORY_ANSWERS: Record<string, object> = {
  "/v1/artybox/memory": { session: "owner", can: ["edit", "forget"] },
  "/v1/artybox/memory/facts": { facts: [{ id: "f1", text: "Prefers tea", version: "1" }] },
};
const CHAT: MovedChat = { messages: [{ role: "user", content: "hello" }, { role: "assistant", content: "hi there" }], listens: true, isMuted: false, model: "", key: null, draft: "", isDraftCut: false };
const FRAMES_MS = 200;
const REPLY_MS = 2000;

let dom: ReturnType<typeof installFakeDom>;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  dom = installFakeDom();
  Object.assign(seen, { mics: [], micFailure: null, micWait: null, drawn: 0, looks: new Set(), frames: 0, backdrops: [], cameras: [], sceneries: 0, avatars: [], requests: [], memoryCalls: [], modelWait: null, layouts: [] });
  Object.assign(direction, { ticks: 0, commands: [] });
  for (const id of ["exited", "pet-away", "pet-panel", "pet-toggle", "addons"]) dom.element(id).hidden = true;
  localStorage.setItem("artybox.base-url", SERVER);
  localStorage.setItem("artybox.status-badge", "0");
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("ResizeObserver", class {
    constructor(changed: () => void) {
      seen.layouts.push(changed);
    }
    observe(): void {}
  });
  vi.stubGlobal("requestAnimationFrame", (callback: (now: number) => void) => {
    seen.frames += 1;
    return setTimeout(() => callback(performance.now()), 16);
  });
  vi.stubGlobal("cancelAnimationFrame", (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle));
  vi.stubGlobal("fetch", async (url: unknown, init?: RequestInit) => {
    const { pathname } = new URL(String(url), SERVER);
    if (MEMORY_ANSWERS[pathname]) {
      seen.memoryCalls.push(pathname);
      return Response.json(MEMORY_ANSWERS[pathname]);
    }
    if (pathname === "/v1/models") return Response.json({ auto: { id: "auto" }, data: [{ id: "arty" }] });
    if (!pathname.endsWith("/chat/completions")) return new Response("{}", { status: 404 });
    const body = JSON.parse(String(init?.body)) as { model: string; messages: { content: string }[] };
    const headers = init?.headers as Record<string, string>;
    seen.requests.push({ model: body.model, messages: body.messages, key: headers.Authorization ?? null });
    return new Response('data: {"choices":[{"delta":{"content":"Yes."}}]}\n\ndata: [DONE]\n\n', { headers: { "content-type": "text/event-stream" } });
  });
});

afterEach(async () => {
  await vi.advanceTimersByTimeAsync(FRAMES_MS);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function boot(options?: Parameters<typeof startPage>[0]) {
  const page = await startPage(options);
  expect(dom.document.body.dataset.ready).toBe("true");
  return page;
}

async function startPage({ view = "", isChatHere = true, keepsKeys = true }: { view?: string; isChatHere?: boolean; keepsKeys?: boolean } = {}) {
  const events: string[] = [];
  const reports: PetReport[] = [];
  const answers: { chat?: MovedChat; problem?: string }[] = [];
  let command: (given: ChatCommand) => void = () => undefined;
  let look: (given: PetLook) => void = () => undefined;
  const ask = vi.fn(() => null as string | null);
  const settings = { switches: { isOpen: false, walks: false, naps: false, letsClicksThrough: false, fades: false }, size: "normal", limits: [], unavailable: [], problem: "" };
  dom.window.location.search = view;
  for (const id of ["health", "health-panel", "handsfree", "captions", "notice", "composer"]) Object.assign(dom.element(id), { getBoundingClientRect: () => ({ x: 0, y: 0, width: 10, height: 10 }) });
  Object.assign(dom.window, {
    SpeechRecognition: FakeRecognition,
    ArtyBoxShell: { ask, openServer: async () => (events.push("server opened"), null), saveKey: async () => keepsKeys },
    ArtyBoxPet: {
      isChatHere: async () => isChatHere,
      ready: async () => void events.push("ready"),
      answer: async (_id: number, result: { chat?: MovedChat; problem?: string }) => void answers.push(result),
      report: async (report: PetReport) => void reports.push(report),
      read: async () => settings,
      change: async () => settings,
      onChat: (listener: typeof command) => void (command = listener),
      onLook: (listener: typeof look) => void (look = listener),
      onSettings: () => undefined,
    },
  });
  await import("../src/main");
  await vi.advanceTimersByTimeAsync(1000);
  const tell = async (given: ChatCommand): Promise<{ chat?: MovedChat; problem?: string } | undefined> => {
    answers.length = 0;
    command(given);
    await vi.advanceTimersByTimeAsync(FRAMES_MS);
    return answers[0];
  };
  const say = async (text: string): Promise<void> => {
    dom.element("message").value = text;
    dom.element("composer").dispatch("submit");
    await vi.advanceTimersByTimeAsync(FRAMES_MS);
  };
  const isDrawing = async (): Promise<boolean> => {
    const before = seen.drawn;
    await vi.advanceTimersByTimeAsync(FRAMES_MS);
    return seen.drawn > before;
  };
  const isResting = async (): Promise<boolean> => {
    const before = seen.frames;
    await vi.advanceTimersByTimeAsync(FRAMES_MS);
    return seen.frames === before;
  };
  return { events, reports, answers, ask, tell, say, isDrawing, isResting, look: (given: PetLook) => look(given) };
}

const openMics = (): number => seen.mics.filter((mic) => mic.open).length;

describe("the full window beside the pet", () => {
  it("hands over a chat without the microphone open, then rests", async () => {
    const page = await boot();
    expect(page.events).toEqual(["server opened", "ready"]);
    expect(dom.element("pet-toggle").hidden).toBe(false);
    dom.element("handsfree").click();
    await page.say("how are you");
    expect(openMics()).toBe(1);
    const answer = await page.tell({ kind: "take", id: 1 });
    expect(openMics()).toBe(0);
    expect(answer?.chat?.listens).toBe(true);
    expect(answer?.chat?.messages[0]).toEqual({ role: "user", content: "how are you" });
    expect([dom.element("pet-away").hidden, dom.element("exited").hidden]).toEqual([false, true]);
    expect(await page.isDrawing()).toBe(false);
    await page.say("still there?");
    dom.element("handsfree").click();
    expect([seen.requests.length, dom.element("bottom").inert]).toEqual([1, true]);
  });

  it("takes the chat back with its history, sound and microphone", async () => {
    const page = await boot({ isChatHere: false });
    expect([dom.element("pet-away").hidden, await page.isDrawing(), await page.isResting()]).toEqual([false, false, true]);
    expect(await page.tell({ kind: "give", id: 1, chat: { ...CHAT, model: "other-model" }, isShown: true })).toEqual({});
    expect([dom.element("pet-away").hidden, openMics(), await page.isDrawing()]).toEqual([true, 1, true]);
    await page.say("go on");
    expect(seen.requests[0].messages.map(({ content }) => content)).toEqual(["hello", "hi there", "go on"]);
    expect(seen.requests[0].model).toBe("other-model");
  });

  it("keeps the chat even when the microphone does not come back", async () => {
    const page = await boot({ isChatHere: false });
    seen.micFailure = "NotReadableError";
    expect(await page.tell({ kind: "give", id: 1, chat: CHAT, isShown: true })).toEqual({});
    expect([dom.element("pet-away").hidden, dom.element("health").dataset.status]).toEqual([true, "trouble"]);
  });

  it("does not listen while it is hidden", async () => {
    const page = await boot({ isChatHere: false });
    dom.document.hidden = true;
    expect(await page.tell({ kind: "give", id: 1, chat: CHAT, isShown: false })).toEqual({});
    expect(openMics()).toBe(0);
  });

  it("does not open the microphone for a click that reaches it while hidden", async () => {
    await boot();
    dom.document.hidden = true;
    dom.element("handsfree").click();
    await vi.advanceTimersByTimeAsync(FRAMES_MS);
    expect([seen.mics.length, dom.element("handsfree").dataset.state ?? "off"]).toEqual([0, "off"]);
    dom.document.hidden = false;
    dom.element("handsfree").click();
    await vi.advanceTimersByTimeAsync(FRAMES_MS);
    expect(openMics()).toBe(1);
  });

  it("carries on with its own chat when the move was called off", async () => {
    const page = await boot();
    dom.element("handsfree").click();
    await page.say("one");
    await page.tell({ kind: "take", id: 1 });
    await page.tell({ kind: "carry-on" });
    expect([dom.element("pet-away").hidden, openMics()]).toEqual([true, 1]);
    await page.say("two");
    expect(seen.requests.at(-1)!.messages[0].content).toBe("one");
  });

  it("does not go back to a chat it gave away once it was given a newer one", async () => {
    const page = await boot();
    await page.say("one");
    await page.tell({ kind: "take", id: 1 });
    await page.tell({ kind: "give", id: 2, chat: { ...CHAT, listens: false }, isShown: true });
    await page.tell({ kind: "carry-on" });
    await page.say("two");
    expect(seen.requests.at(-1)!.messages.map(({ content }) => content)).toEqual(["hello", "hi there", "two"]);
  });

  it("gives the same chat, still listening, when it is asked a second time", async () => {
    const page = await boot();
    dom.element("handsfree").click();
    await page.say("one");
    const first = await page.tell({ kind: "take", id: 1 });
    expect(first?.chat?.listens).toBe(true);
    expect(await page.tell({ kind: "take", id: 2 })).toEqual(first);
    await page.tell({ kind: "carry-on" });
    expect(openMics()).toBe(1);
  });

  it("never passes off an empty chat as the one that is elsewhere", async () => {
    const page = await boot({ isChatHere: false });
    expect(await page.tell({ kind: "take", id: 1 })).toEqual({ problem: "This window does not have the chat." });
  });

  it("does not listen when the chat was taken again while it waited to be shown", async () => {
    const page = await boot({ isChatHere: false });
    dom.document.hidden = true;
    await page.tell({ kind: "give", id: 1, chat: CHAT, isShown: true });
    await page.tell({ kind: "take", id: 2 });
    dom.document.hidden = false;
    dom.document.dispatch("visibilitychange");
    await vi.advanceTimersByTimeAsync(FRAMES_MS);
    expect([seen.mics.length, dom.element("pet-away").hidden]).toEqual([0, false]);
  });

  it("hands over what was typed and not sent, once, and has it again when the move was called off", async () => {
    const page = await boot();
    dom.element("message").value = "and then";
    expect((await page.tell({ kind: "take", id: 1 }))?.chat?.draft).toBe("and then");
    expect(dom.element("message").value).toBe("");
    await page.tell({ kind: "carry-on" });
    expect(dom.element("message").value).toBe("and then");
    await page.say("never mind");
    expect((await page.tell({ kind: "take", id: 2 }))?.chat?.draft).toBe("");
  });

  it("hands over no more unsent text than the app takes", async () => {
    const { MAX_DRAFT } = (await import(CHECKS_MODULE)) as { MAX_DRAFT: number };
    const page = await boot();
    dom.element("message").value = "d".repeat(MAX_DRAFT + 1);
    expect((await page.tell({ kind: "take", id: 1 }))?.chat?.draft).toHaveLength(MAX_DRAFT);
  });

  it("says in the window that gets the chat that a long unsent text was cut", async () => {
    const { MAX_DRAFT } = (await import(CHECKS_MODULE)) as { MAX_DRAFT: number };
    const CUT = "The unsent message was too long to move, so only its first 20,000 characters are in the box.";
    const page = await boot();
    dom.element("message").value = "d".repeat(MAX_DRAFT);
    const whole = (await page.tell({ kind: "take", id: 1 }))!.chat!;
    await page.tell({ kind: "carry-on" });
    expect([whole.isDraftCut, dom.element("notice").textContent]).toEqual([false, ""]);
    dom.element("message").value = "d".repeat(MAX_DRAFT + 1);
    const cut = (await page.tell({ kind: "take", id: 2 }))!.chat!;
    expect(cut.isDraftCut).toBe(true);
    vi.resetModules();
    dom.element("message").value = "";
    const pet = await boot({ view: "?view=pet", isChatHere: false });
    await pet.tell({ kind: "give", id: 1, chat: { ...cut, listens: false }, isShown: true });
    expect([dom.element("notice").textContent, dom.element("notice").hidden]).toEqual([CUT, false]);
    expect((await pet.tell({ kind: "take", id: 2 }))!.chat!.isDraftCut).toBe(false);
  });

  it("does not speak of a cut text when newer words stay in the box", async () => {
    const page = await boot({ isChatHere: false });
    dom.element("message").value = "newer words";
    await page.tell({ kind: "give", id: 1, chat: { ...CHAT, listens: false, draft: "older", isDraftCut: true }, isShown: true });
    expect([dom.element("message").value, dom.element("notice").textContent]).toEqual(["newer words", ""]);
  });

  it("asks nothing while the chat is elsewhere", async () => {
    const away = await boot({ isChatHere: false });
    expect(away.ask).not.toHaveBeenCalled();
    vi.resetModules();
    const here = await boot();
    expect(here.ask).toHaveBeenCalled();
  });

  it("passes on a key the computer could not keep", async () => {
    const page = await boot({ isChatHere: false, keepsKeys: false });
    await page.tell({ kind: "give", id: 1, chat: { ...CHAT, listens: false, key: "made-up-key" }, isShown: true });
    await page.say("go on");
    expect(seen.requests[0].key).toBe("Bearer made-up-key");
    expect((await page.tell({ kind: "take", id: 2 }))?.chat?.key).toBe("made-up-key");
  });
});

describe("words in Memory that are not saved", () => {
  const UNSAVED = "Memory has words or a change that is not saved yet. Save or cancel it there first, then open the pet.";
  const inMemory = (tag: string, text = "") => dom.element("memory-panel").descendants().find((made) => made.tagName === tag && made.textContent === text)!;

  const edit = async (words: string) => {
    const page = await boot();
    dom.element("tools-toggle").click();
    dom.element("memory-toggle").click();
    await vi.advanceTimersByTimeAsync(FRAMES_MS);
    inMemory("button", "Edit").click();
    const box = inMemory("textarea");
    box.value = words;
    box.dispatch("input");
    return { page, box };
  };

  it("keep the chat in the full window, which says why and stays as it was", async () => {
    const { page, box } = await edit("Prefers cocoa");
    expect(await page.tell({ kind: "take", id: 1 })).toEqual({ problem: UNSAVED });
    await page.tell({ kind: "carry-on" });
    expect(dom.element("notice").textContent).toBe(UNSAVED);
    expect([dom.element("memory-panel").hidden, inMemory("textarea") === box, box.value]).toEqual([false, true, "Prefers cocoa"]);
    expect([dom.element("pet-away").hidden, await page.isDrawing()]).toEqual([true, true]);
    inMemory("button", "Cancel").click();
    expect((await page.tell({ kind: "take", id: 2 }))?.chat).toBeDefined();
    expect(dom.element("memory-panel").hidden).toBe(true);
  });

  it("do not count when they are the ones already saved", async () => {
    const { page } = await edit("Prefers tea");
    expect((await page.tell({ kind: "take", id: 1 }))?.chat).toBeDefined();
  });
});

describe("the pet's own page", () => {
  const PET = { view: "?view=pet", isChatHere: false };

  it("draws nothing until it has the chat, then only the character", async () => {
    const page = await boot(PET);
    expect(dom.document.body.dataset.view).toBe("pet");
    expect(await page.isDrawing()).toBe(false);
    expect(await page.tell({ kind: "give", id: 1, chat: CHAT, isShown: true })).toEqual({});
    expect([await page.isDrawing(), openMics()]).toEqual([true, 1]);
    expect([seen.backdrops, seen.cameras, seen.sceneries, direction.ticks]).toEqual([["clear"], ["edge"], 0, 0]);
    expect(page.ask).not.toHaveBeenCalled();
  });

  describe("shows in its bubble", () => {
    const quiet = { ...CHAT, listens: false };
    const bubble = () => dom.element("captions").textContent;
    const giveBefore = async (chat: MovedChat) => {
      let finish = (): void => undefined;
      seen.modelWait = new Promise((done) => (finish = done));
      const page = await startPage(PET);
      await page.tell({ kind: "give", id: 1, chat, isShown: true });
      const early = bubble();
      finish();
      await vi.advanceTimersByTimeAsync(FRAMES_MS);
      expect(dom.document.body.dataset.ready).toBe("true");
      return { page, early };
    };

    it("the last reply of the chat it got, not the greeting", async () => {
      const page = await boot(PET);
      await page.tell({ kind: "give", id: 1, chat: { ...quiet, messages: [...CHAT.messages, { role: "user", content: "and you" }] }, isShown: true });
      expect(bubble()).toBe("hi there");
    });

    it("that reply also when the character is ready only after the chat came", async () => {
      const { early } = await giveBefore(quiet);
      expect([early, bubble()]).toEqual(["hi there", "hi there"]);
    });

    it("the greeting for a chat without words", async () => {
      await giveBefore({ ...quiet, messages: [] });
      expect(bubble()).toMatch(/^Hello, I'm Arty/);
    });

    it("no more of the reply than fits once it opens", async () => {
      const page = await boot(PET);
      const captions = dom.element("captions");
      Object.defineProperty(captions, "clientHeight", { get: () => 1, configurable: true });
      Object.defineProperty(captions, "scrollHeight", { get: () => (captions.textContent.length > 6 ? 2 : 1), configurable: true });
      await page.tell({ kind: "give", id: 1, chat: quiet, isShown: true });
      expect(bubble()).toBe("hi th\u2026");
      Object.defineProperty(captions, "scrollHeight", { get: () => 1, configurable: true });
      for (const layoutChanged of seen.layouts) layoutChanged();
      expect(bubble()).toBe("hi there");
    });
  });

  it("refuses the chat when it cannot listen, and closes the microphone", async () => {
    const page = await boot(PET);
    seen.micFailure = "NotAllowedError";
    expect(await page.tell({ kind: "give", id: 1, chat: CHAT, isShown: true })).toEqual({ problem: "The microphone is blocked." });
    expect([openMics(), await page.isDrawing()]).toEqual([0, false]);
  });

  describe("with a microphone that is slow to start", () => {
    const saidIn = (answer: { chat?: MovedChat } | undefined) => answer?.chat?.messages.map(({ content }) => content);
    let settleMic: () => void;

    beforeEach(() => {
      seen.micWait = new Promise((done) => (settleMic = done));
    });

    const sayAndHearOut = async (page: Awaited<ReturnType<typeof boot>>, text: string): Promise<void> => {
      await page.say(text);
      await vi.advanceTimersByTimeAsync(REPLY_MS);
    };

    const wakeListening = async () => {
      const page = await boot(PET);
      expect(await page.tell({ kind: "give", id: 1, chat: CHAT, isShown: true })).toBeUndefined();
      await sayAndHearOut(page, "are you there");
      return page;
    };

    it("keeps what was said meanwhile when the start fails", async () => {
      const page = await wakeListening();
      seen.micFailure = "NotReadableError";
      settleMic();
      await vi.advanceTimersByTimeAsync(FRAMES_MS);
      expect(await page.isDrawing()).toBe(false);
      expect(saidIn(await page.tell({ kind: "take", id: 2 }))).toEqual(["hello", "hi there", "are you there", "Yes."]);
    });

    it("does not call a start failed that was given up because the chat was taken", async () => {
      const page = await wakeListening();
      await page.tell({ kind: "take", id: 2 });
      page.answers.length = 0;
      seen.micFailure = "NotReadableError";
      settleMic();
      await vi.advanceTimersByTimeAsync(FRAMES_MS);
      expect(page.answers).toEqual([{}]);
      expect([dom.element("notice").hidden, await page.isDrawing()]).toEqual([true, false]);
    });

    it("keeps the chat it was given again when the first start fails afterwards, and says that it does not listen", async () => {
      for (const isAskedFirst of [true, false]) {
        vi.resetModules();
        Object.assign(seen, { micFailure: null, micWait: new Promise<void>((done) => (settleMic = done)) });
        const page = await wakeListening();
        const latest = isAskedFirst ? (await page.tell({ kind: "take", id: 2 }))!.chat! : CHAT;
        expect(await page.tell({ kind: "give", id: 3, chat: { ...latest, listens: false }, isShown: true })).toEqual({});
        seen.micFailure = "NotReadableError";
        settleMic();
        await vi.advanceTimersByTimeAsync(FRAMES_MS);
        expect([await page.isDrawing(), openMics()]).toEqual([true, 0]);
        expect(dom.element("notice").textContent).toMatch(/^Hands-free is off/);
        await sayAndHearOut(page, "go on");
        expect(saidIn(await page.tell({ kind: "take", id: 4 }))?.slice(-2)).toEqual(["go on", "Yes."]);
      }
    });

    it("does not listen when the first start works only after it was given the chat again without listening", async () => {
      const page = await wakeListening();
      const latest = (await page.tell({ kind: "take", id: 2 }))!.chat!;
      await page.tell({ kind: "give", id: 3, chat: { ...latest, listens: false }, isShown: true });
      settleMic();
      await vi.advanceTimersByTimeAsync(FRAMES_MS);
      expect(dom.element("handsfree").dataset.state).toBe("off");
      expect(dom.element("notice").textContent).toBe("Hands-free is off, because the microphone did not start in time.");
      expect(await page.isDrawing()).toBe(true);
    });
  });

  it("takes over what was typed and gives back what is in its box, without writing over newer words", async () => {
    const page = await boot(PET);
    await page.tell({ kind: "give", id: 1, chat: { ...CHAT, listens: false, draft: "and then" }, isShown: true });
    expect([dom.element("message").value, seen.requests.length]).toEqual(["and then", 0]);
    dom.element("message").value = "and then what";
    await page.tell({ kind: "give", id: 2, chat: { ...CHAT, listens: false, draft: "and then" }, isShown: true });
    expect((await page.tell({ kind: "take", id: 3 }))?.chat?.draft).toBe("and then what");
    expect(dom.element("message").value).toBe("");
  });

  it("tells the app that a draft was sent, not that other words were, and forgets that with the chat", async () => {
    const page = await boot(PET);
    const isDraftSent = () => page.reports.at(-1)!.isDraftSent;
    const chat = { ...CHAT, listens: false, draft: "and then" };
    await page.tell({ kind: "give", id: 1, chat, isShown: true });
    dom.element("ptt").dispatch("pointerdown", { pointerId: 1, preventDefault: () => undefined });
    FakeRecognition.latest!.onresult?.({ results: [{ 0: { transcript: "see you" }, isFinal: true }] });
    dom.element("ptt").dispatch("pointerup", { pointerId: 1 });
    FakeRecognition.latest!.onend?.();
    await vi.advanceTimersByTimeAsync(FRAMES_MS);
    expect([seen.requests.length, dom.element("message").value, isDraftSent()]).toEqual([1, "and then", false]);
    dom.element("composer").dispatch("submit");
    expect([dom.element("message").value, isDraftSent()]).toEqual(["", true]);
    await page.tell({ kind: "take", id: 2 });
    expect(isDraftSent()).toBe(false);
    await page.tell({ kind: "give", id: 3, chat, isShown: true });
    expect(isDraftSent()).toBe(false);
  });

  it("gives back words it heard and did not send", async () => {
    const page = await boot(PET);
    await page.tell({ kind: "give", id: 1, chat: { ...CHAT, listens: false }, isShown: true });
    dom.element("ptt").dispatch("pointerdown", { pointerId: 1, preventDefault: () => undefined });
    FakeRecognition.latest!.onresult?.({ results: [{ 0: { transcript: "see you" }, isFinal: false }] });
    expect(dom.element("message").value).toBe("see you");
    expect((await page.tell({ kind: "take", id: 2 }))?.chat?.draft).toBe("see you");
  });

  it("takes over a muted chat muted", async () => {
    const page = await boot(PET);
    await page.tell({ kind: "give", id: 1, chat: { ...CHAT, listens: false, isMuted: true }, isShown: true });
    expect((await page.tell({ kind: "take", id: 2 }))?.chat).toMatchObject({ isMuted: true, listens: false });
  });

  it("fades and naps as it is told, but leaves its light clear", async () => {
    const page = await boot(PET);
    await page.tell({ kind: "give", id: 1, chat: CHAT, isShown: true });
    page.look({ activity: "nap", direction: 0, opacity: 0.25 });
    await vi.advanceTimersByTimeAsync(FRAMES_MS);
    expect([dom.element("stage").style.opacity, dom.element("health").style.opacity]).toEqual(["0.25", undefined]);
    expect(seen.avatars[0].isNapping).toBe(true);
  });

  it("draws less often while it naps, and at full pace as soon as it wakes", async () => {
    const page = await boot(PET);
    await page.tell({ kind: "give", id: 1, chat: CHAT, isShown: true });
    const drawnWithin = async (ms: number): Promise<number> => {
      const before = seen.drawn;
      await vi.advanceTimersByTimeAsync(ms);
      return seen.drawn - before;
    };
    const awake = await drawnWithin(1000);
    page.look({ activity: "nap", direction: 0, opacity: 1 });
    await vi.advanceTimersByTimeAsync(FRAMES_MS);
    const asleep = await drawnWithin(1000);
    expect(awake).toBeGreaterThan(50);
    expect(asleep).toBeGreaterThan(5);
    expect(asleep).toBeLessThanOrEqual(10);
    while ((await drawnWithin(1)) === 0);
    page.look({ activity: "stand", direction: 0, opacity: 1 });
    expect(await drawnWithin(50)).toBeGreaterThan(1);
    page.look({ activity: "nap", direction: 0, opacity: 1 });
    await vi.advanceTimersByTimeAsync(FRAMES_MS);
    await page.tell({ kind: "take", id: 2 });
    page.look({ activity: "stand", direction: 0, opacity: 1 });
    expect([await page.isDrawing(), await page.isResting()]).toEqual([false, true]);
  });

  it("reports talking, reduced motion and its solid parts", async () => {
    localStorage.setItem("artybox.reduced-motion", "1");
    const page = await boot(PET);
    await page.tell({ kind: "give", id: 1, chat: { ...CHAT, listens: false }, isShown: true });
    expect(page.reports.at(-1)).toMatchObject({ isTalking: false, isMotionReduced: true, solid: Array(6).fill({ x: 0, y: 0, width: 10, height: 10 }) });
    dom.element("message").value = "hello";
    dom.element("composer").dispatch("submit");
    expect(page.reports.at(-1)?.isTalking).toBe(true);
  });

  it("never reaches the memory and never lists a fact, while the full window does", async () => {
    const openMemory = async (): Promise<string> => {
      dom.element("tools-toggle").click();
      dom.element("memory-toggle").click();
      await vi.advanceTimersByTimeAsync(FRAMES_MS);
      return dom.element("memory-panel").textContent;
    };
    dom.element("memory-toggle").hidden = true;
    const pet = await boot(PET);
    await pet.tell({ kind: "give", id: 1, chat: { ...CHAT, listens: false, key: "made-up-key" }, isShown: true });
    dom.window.dispatch("storage", { key: null });
    expect(await openMemory()).not.toContain("Prefers tea");
    expect([seen.memoryCalls, dom.element("memory-toggle").hidden]).toEqual([[], true]);
    vi.resetModules();
    const full = await boot();
    await full.tell({ kind: "take", id: 1 });
    await full.tell({ kind: "carry-on" });
    expect(await openMemory()).toContain("Prefers tea");
    expect(seen.memoryCalls).toContain("/v1/artybox/memory/facts");
  });

  it("holds back no picture for a status badge, which it does not have", async () => {
    localStorage.setItem("artybox.status-badge", "1");
    const page = await boot(PET);
    dom.element("status-badge").hidden = true;
    await page.tell({ kind: "give", id: 1, chat: { ...CHAT, listens: false }, isShown: true });
    await page.say("are you there");
    expect([seen.drawn > 0, [...seen.looks], dom.element("status-badge").hidden]).toEqual([true, [0], true]);
  });

  it("sends words that would move the character in the full window to the brain", async () => {
    const page = await boot(PET);
    await page.tell({ kind: "give", id: 1, chat: { ...CHAT, listens: false }, isShown: true });
    await page.say("walk around");
    expect([direction.commands, seen.requests.length]).toEqual([[], 1]);
  });
});
