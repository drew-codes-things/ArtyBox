import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeElement, installFakeDom } from "./helpers/fake-dom";
import { FakeFrame, FakeManager, FakeSession } from "./helpers/fake-xr";

const seen = vi.hoisted(() => ({
  manager: null as unknown,
  draws: 0,
  goneHome: 0,
  halted: 0,
  helper: null as null | { announced?(news: string): void },
  lights: null as null | (() => unknown),
  hidesFacing: null as null | (() => boolean),
  focused: [] as string[],
  holds: 0,
  releases: 0,
  touches: 0,
  steps: [] as number[],
}));

vi.mock("../src/mirror/controls", () => ({
  setupStream: (_elements: unknown, host: { lights(): unknown; hidesFacing(): boolean }) => {
    seen.lights = () => host.lights();
    seen.hidesFacing = () => host.hidesFacing();
    return { tick: vi.fn(), switchOff: vi.fn(), closePanel: vi.fn(), characterHidden: vi.fn(), spoke: vi.fn(), replyStarted: vi.fn(), clearCaption: vi.fn() };
  },
}));

vi.mock("../src/renderedframe", () => import("./helpers/fake-frame"));

vi.mock("three", async (original) => ({
  ...(await original<typeof import("three")>()),
  WebGLRenderer: class {
    readonly domElement: HTMLCanvasElement;
    readonly xr = seen.manager;
    constructor({ canvas }: { canvas: HTMLCanvasElement }) {
      this.domElement = canvas;
    }
    setPixelRatio(): void {}
    getPixelRatio(): number {
      return 1;
    }
    setAnimationLoop(): void {}
    setClearColor(): void {}
    setSize(): void {}
    render(): void {
      seen.draws += 1;
    }
    dispose(): void {}
  },
}));

vi.mock("../src/avatar", async () => {
  const { Group, Vector3 } = await vi.importActual<typeof import("three")>("three");
  return {
    Avatar: class {
      root = new Group();
      vrm: unknown = null;
      isReady = false;
      hasModel = false;
      look = 0;
      lookYaw = 0;
      modelGeneration = 0;
      onReadyChange: () => void = () => undefined;
      private ticket = 0;
      reserveLoad(): number {
        this.isReady = false;
        this.onReadyChange();
        return ++this.ticket;
      }
      isCurrentLoad = (ticket: number) => ticket === this.ticket;
      async loadFromUrl(): Promise<boolean> {
        this.vrm = { humanoid: { getNormalizedBoneNode: () => null } };
        this.isReady = true;
        this.hasModel = true;
        this.modelGeneration += 1;
        this.onReadyChange();
        return true;
      }
      settleLoad = () => undefined;
      headHeight = () => 1.4;
      bodyHeight = () => 1.6;
      verticalExtent = () => ({ bottom: 0, top: 1.7 });
      isWaving = () => false;
      hasClip = () => false;
      attachedLooks = () => [];
      triggerGesture = () => true;
      setState = () => undefined;
      setMouth = () => undefined;
      setFeeling = () => undefined;
      playCuedGesture = () => true;
      setSpeech = () => undefined;
      stopSpeechMotion = () => undefined;
      stopMove = () => undefined;
      finishChange = () => undefined;
      canShowMoves = () => false;
      update = (deltaSeconds: number) => void seen.steps.push(deltaSeconds);
      holdForPhoto = () => void (seen.holds += 1);
      releasePhoto = () => void (seen.releases += 1);
      react = () => ((seen.touches += 1), "all");
      bonePoint = () => new Vector3(0, 1.5, 0);
      bodyScale = () => 1;
    },
  };
});

vi.mock("../src/addons/browser", () => ({ AddonBrowser: class { close(): void {} leaveRoom(): void {} connectionChanged(): void {} changeTargets(): unknown[] { return []; } changeAnimations(): unknown[] { return []; } } }));
vi.mock("../src/directorpanel", () => ({
  wireDirection: () => ({
    tick: vi.fn(), halt: () => void (seen.halted += 1), goHome: () => void (seen.goneHome += 1), command: () => false, figureLoaded: vi.fn(),
    viewChanged: vi.fn(), motionChanged: vi.fn(), cameraTouched: vi.fn(),
  }),
}));
vi.mock("../src/helper/setup", () => ({
  setupJobHelper: (options: { announced?(news: string): void }) => {
    seen.helper = options;
    return { connectionChanged: vi.fn() };
  },
}));
vi.mock("../src/together/panel", () => ({
  setupTogether: () => ({
    filmAudible: () => false, holdFilm: () => ({ release: vi.fn() }), personSaid: vi.fn(), interrupt: vi.fn(), followSpeech: vi.fn(), animate: vi.fn(), close: vi.fn(),
  }),
}));

vi.setConfig({ testTimeout: 30000 });

let dom: ReturnType<typeof installFakeDom>;
let session: FakeSession;
let manager: FakeManager;
let written: string[];
const frame = new FakeFrame();

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  dom = installFakeDom();
  manager = new FakeManager();
  seen.manager = manager;
  seen.draws = 0;
  seen.goneHome = 0;
  seen.halted = 0;
  seen.holds = 0;
  seen.releases = 0;
  seen.touches = 0;
  seen.steps = [];
  vi.stubGlobal("HTMLElement", class {});
  seen.focused = [];
  written = [];
  session = new FakeSession({ overlay: true, hitTest: false });
  const xr = { isSessionSupported: async () => true, requestSession: async () => session };
  vi.stubGlobal("navigator", { userAgent: "Android", xr });
  Object.assign(dom.window, { navigator: { userAgent: "Android", xr }, isSecureContext: true });
  for (const id of ["outfit-ask", "room-view", "room-controls", "stream-panel", "handsfree", "room-secure"]) dom.element(id).hidden = true;
  const create = dom.document.createElement;
  dom.document.createElement = (tag: string) => {
    const made = create(tag);
    if (tag === "canvas") {
      Object.assign(made, { getContext: () => ({ clearRect() {}, fillRect() {}, fillText: (text: string) => void written.push(text), measureText: () => ({ width: 1 }) }) });
    }
    return made;
  };
  for (const id of ["room-view", "room-move", "reenter"]) {
    const node = dom.element(id);
    node.focus = () => void (seen.focused.push(id), Object.assign(dom.document, { activeElement: node }));
  }
  localStorage.setItem("artybox.base-url", "http://127.0.0.1:9");
  vi.stubGlobal("AudioContext", class {
    state = "running";
    destination = {};
    resume = async () => undefined;
    createAnalyser = () => ({ fftSize: 0, connect: () => undefined, getFloatTimeDomainData: () => undefined });
    createGain = () => ({ gain: { value: 1 }, connect: () => undefined });
  });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 404 }));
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
}

async function enter() {
  dom.element("room-view").click();
  await vi.advanceTimersByTimeAsync(50);
  manager.loop?.(performance.now(), frame);
  expect(dom.document.body.dataset.room).toBe("ar");
}

async function expectPageBack() {
  await vi.advanceTimersByTimeAsync(100);
  expect(dom.document.body.dataset.room).toBe("page");
  expect(dom.element("room-controls").hidden).toBe(true);
  expect(manager.loop).toBeNull();
}

describe("the room view on the page", () => {
  it("offers the button, and changes nothing until it is pressed", async () => {
    await boot();
    expect(dom.element("room-view").hidden).toBe(false);
    expect(dom.document.body.dataset.room).toBeUndefined();
    expect(manager.enabled).toBe(false);
    expect(seen.goneHome).toBe(0);
  });

  it("hands the frames to the session and takes them back", async () => {
    await boot();
    await enter();
    expect(dom.element("room-controls").hidden).toBe(false);
    expect(seen.goneHome).toBe(1);
    expect(seen.halted).toBeGreaterThan(0);
    const before = seen.draws;
    await vi.advanceTimersByTimeAsync(500);
    expect(seen.draws).toBe(before);
    manager.loop?.(performance.now(), frame);
    expect(seen.draws).toBe(before + 1);
    await session.end();
    await expectPageBack();
    expect(seen.goneHome).toBe(2);
    const after = seen.draws;
    await vi.advanceTimersByTimeAsync(100);
    expect(seen.draws).toBeGreaterThan(after);
  });

  it("lets no frame move the character by more than a tenth of a second, so that a late one cannot skip a fade", async () => {
    await boot();
    await enter();
    seen.steps = [];
    await vi.advanceTimersByTimeAsync(5000);
    manager.loop?.(performance.now(), frame);
    expect(seen.steps).toEqual([0.1]);
  });

  it("leaves when the character is swapped", async () => {
    await boot();
    await enter();
    dom.element("character").dispatch("change");
    await expectPageBack();
    expect(dom.element("notice").textContent).toBe("Left your room because the character changed.");
  });

  it("leaves before a sign-in or connection question", async () => {
    await boot();
    const asked: (string | undefined)[] = [];
    Object.assign(dom.window, { prompt: () => (asked.push(dom.document.body.dataset.room), null) });
    await enter();
    dom.element("connection").click();
    expect(asked).toEqual(["page"]);
    await expectPageBack();
  });

  it("leaves on Exit and stays out of the room", async () => {
    await boot();
    await enter();
    dom.element("exit").click();
    await expectPageBack();
    const after = seen.draws;
    await vi.advanceTimersByTimeAsync(200);
    expect(seen.draws).toBe(after);
  });

  it("leaves for portrait mode and refuses to start in it", async () => {
    await boot();
    await enter();
    dom.element("portrait-mode").checked = true;
    dom.element("portrait-mode").dispatch("change");
    await expectPageBack();
    dom.element("room-view").click();
    await vi.advanceTimersByTimeAsync(50);
    expect(dom.element("notice").textContent).toBe("Turn portrait mode off first.");
    expect(dom.document.body.dataset.room).toBe("page");
  });

  it("sends no lighting from the room to the stream output", async () => {
    await boot();
    expect(seen.lights!()).toBeDefined();
    expect(seen.hidesFacing!()).toBe(false);
    await enter();
    expect(seen.lights!()).toBeUndefined();
    expect(seen.hidesFacing!()).toBe(true);
    await session.end();
    await expectPageBack();
    expect(seen.lights!()).toBeDefined();
    expect(seen.hidesFacing!()).toBe(false);
  });

  it("leaves a headset when the outfit card is open", async () => {
    session = new FakeSession({ hitTest: false });
    await boot();
    await enter();
    dom.element("outfit-ask").hidden = false;
    manager.loop?.(performance.now(), frame);
    await expectPageBack();
  });

  it("can go in again after Exit and coming back", async () => {
    await boot();
    await enter();
    dom.element("exit").click();
    await expectPageBack();
    dom.element("reenter").click();
    session = new FakeSession({ overlay: true, hitTest: false });
    await enter();
    const before = seen.draws;
    manager.loop?.(performance.now(), frame);
    expect(seen.draws).toBe(before + 1);
    await session.end();
    await expectPageBack();
  });

  it("keeps focus on a control going in and out", async () => {
    await boot();
    await enter();
    expect(seen.focused.at(-1)).toBe("room-move");
    Object.assign(dom.document, { activeElement: dom.document.body });
    await session.end();
    await expectPageBack();
    expect(seen.focused.at(-1)).toBe("room-view");
  });

  it("shows job news on the headset panel", async () => {
    session = new FakeSession({ hitTest: false });
    await boot();
    await enter();
    seen.helper!.announced!("Deploy needs approval.");
    await vi.advanceTimersByTimeAsync(300);
    manager.loop?.(performance.now(), frame);
    expect(written.join(" ")).toContain("approval.");
  });
});

describe("the badge, touch and photo mode around the room view", () => {
  async function leave() {
    await session.end();
    await expectPageBack();
  }

  it("closes photo mode on the way in, keeps it shut inside and offers it again outside", async () => {
    await boot();
    dom.element("photo-open").click();
    expect(dom.document.body.dataset.photo).toBe("on");
    await enter();
    expect(dom.document.body.dataset.photo).toBeUndefined();
    expect(dom.element("photo-panel").hidden).toBe(true);
    expect(seen.releases).toBe(1);
    const held = seen.holds;
    dom.element("photo-open").click();
    expect(dom.document.body.dataset.photo).toBeUndefined();
    expect(seen.holds).toBe(held);
    await leave();
    dom.element("photo-open").click();
    expect(dom.document.body.dataset.photo).toBe("on");
  });

  it("takes no touch inside and takes them again outside", async () => {
    const button = new FakeElement("button");
    button.dataset.touch = "head";
    dom.element("touch-keys").querySelectorAll = () => [button];
    await boot();
    await enter();
    button.click();
    expect(seen.touches).toBe(0);
    await leave();
    button.click();
    expect(seen.touches).toBe(1);
  });

  it("puts the badge away inside and brings it back for a reply still running", async () => {
    Object.assign(dom.element("stage"), { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600, bottom: 600 }) });
    Object.assign(dom.element("status-badge"), { offsetWidth: 36 });
    vi.stubGlobal("fetch", async (url: string) => (url.endsWith("/v1/chat/completions") ? new Promise<Response>(() => undefined) : new Response("{}", { status: 404 })));
    await boot();
    dom.element("message").value = "hi";
    dom.element("composer").dispatch("submit");
    await vi.advanceTimersByTimeAsync(6000);
    expect(dom.element("status-badge").hidden).toBe(false);
    await enter();
    manager.loop?.(performance.now(), frame);
    expect(dom.element("status-badge").hidden).toBe(true);
    await leave();
    await vi.advanceTimersByTimeAsync(100);
    expect(dom.element("status-badge").hidden).toBe(false);
  });
});
