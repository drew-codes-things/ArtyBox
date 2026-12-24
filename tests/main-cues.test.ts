import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const page = vi.hoisted(() => ({
  avatar: null as null | Record<string, ReturnType<typeof vi.fn>>,
  room: null as null | Record<string, ReturnType<typeof vi.fn>>,
}));

vi.mock("../src/room", () => ({
  Room: class {
    scene = { add: vi.fn() };
    appliedBackground: { id: string };
    setScenery = vi.fn();
    setMood = vi.fn();
    setWaving = vi.fn();
    setAmbience = vi.fn();
    backdrop = "scene";
    render = vi.fn(() => true);
    resize = vi.fn();
    frame = vi.fn();
    camera = null as unknown;
    orbit = { yaw: 0, pitch: 0, zoom: 1 };
    orbitState = () => this.orbit;
    setOrbit = vi.fn((next: { yaw: number; pitch: number; zoom: number }) => void (this.orbit = next));
    mode = () => "close";
    setPhotoBackdrop = vi.fn();
    dropPictures = vi.fn();
    constructor(_canvas: unknown, _reduced: boolean, background: string) {
      this.appliedBackground = { id: background };
      page.room = this as never;
    }
  },
}));

vi.mock("../src/avatar", () => ({
  Avatar: class {
    root = {};
    hasModel = false;
    look = 0;
    modelGeneration = 0;
    reducedMotion = false;
    bodyMotionStrength = 1;
    setState = vi.fn();
    setMouth = vi.fn();
    setFeeling = vi.fn();
    setSpeech = vi.fn();
    update = vi.fn();
    stopSpeechMotion = vi.fn();
    triggerGesture = vi.fn(() => true);
    playCuedGesture = vi.fn(() => true);
    playCuedMove = vi.fn(() => true);
    canShowMoves = vi.fn(() => true);
    stopMove = vi.fn();
    finishChange = vi.fn();
    isShown = () => false;
    reserveLoad = () => 1;
    isCurrentLoad = () => true;
    loadFromUrl = async () => ((this.hasModel = true), true);
    hasClip = () => false;
    isWaving = () => false;
    bonePoint = vi.fn((): unknown => null);
    bodyScale = () => 1;
    react = vi.fn(() => "all");
    holdForPhoto = vi.fn();
    releasePhoto = vi.fn();
    headHeight = () => 1.4;
    bodyHeight = () => 1.6;
    verticalExtent = () => ({ bottom: 0, top: 1.6 });
    constructor() {
      page.avatar = this as never;
    }
  },
}));

vi.mock("../src/addons/browser", () => ({
  AddonBrowser: class {
    close = vi.fn();
    leaveRoom = vi.fn();
    changeTargets = () => [];
    changeAnimations = () => [];
    previewChange = vi.fn(async () => null);
    connectionChanged = vi.fn();
    wearableOutfit = (id: string) => (id === "red" ? { name: "Red", wear: vi.fn() } : null);
  },
}));

vi.mock("../src/folderwardrobe", () => ({
  FolderWardrobe: class {
    fill = vi.fn();
    find = () => null;
    changeTargets = () => [{ key: "outfit:pal/evening", label: "Outfit: Evening", original: null }];
    ids = () => ["evening", "day"];
  },
}));

vi.mock("../src/healthlight", () => ({
  setupHealthLight: () => ({ check: async () => undefined, health: { setVoice: vi.fn(), setMic: vi.fn(), micProblem: () => null, heardVoiceAnswer: vi.fn() } }),
}));

vi.mock("../src/audio", () => ({
  AudioQueue: class {
    unlock = vi.fn();
    stop = vi.fn();
    setMuted = vi.fn();
    isMuted = () => false;
    isBlocked = () => false;
    isPlaying = () => false;
    canPlay = () => false;
    volume = () => 0;
    position = () => 0;
    enqueue = async () => 0;
  },
}));

vi.mock("../src/together/panel", async (original) => {
  const real = await original<typeof import("../src/together/panel")>();
  return { ...real, setupTogether: vi.fn(real.setupTogether) };
});
vi.mock("../src/directorpanel", () => ({
  wireDirection: () => ({
    tick: vi.fn(), halt: vi.fn(), stayBesideFilm: vi.fn(), command: () => false, figureLoaded: vi.fn(), viewChanged: vi.fn(), motionChanged: vi.fn(), cameraTouched: vi.fn(),
  }),
}));
vi.mock("../src/mirror/controls", () => ({
  setupStream: () => ({
    spoke: vi.fn(), replyStarted: vi.fn(), tick: vi.fn(), characterHidden: vi.fn(), clearCaption: vi.fn(), switchOff: vi.fn(), closePanel: vi.fn(),
  }),
}));
vi.mock("../src/visiblearea", () => ({ followViewport: vi.fn() }));
vi.mock("../src/scenery/control", () => ({ bindScenery: vi.fn(), storedScenery: () => "off" }));
vi.mock("../src/helper/setup", () => ({ setupJobHelper: () => ({ connectionChanged: vi.fn() }) }));

type Handler = (event: object) => void;

interface FakeElement {
  hidden: boolean;
  disabled: boolean;
  checked: boolean;
  value: string;
  textContent: string;
  placeholder: string;
  dataset: Record<string, string>;
  dispatch(type: string, detail?: object): void;
  querySelector(): FakeElement;
  [name: string]: unknown;
}

function fakeElement(): FakeElement {
  const handlers = new Map<string, Handler[]>();
  const element: FakeElement = {
    hidden: false,
    disabled: false,
    checked: false,
    value: "",
    textContent: "",
    placeholder: "",
    dataset: {},
    files: [],
    selectedOptions: [],
    ownerDocument: { activeElement: null, createElementNS: (): unknown => fakeElement() },
    addEventListener: (type: string, handler: Handler) => void handlers.set(type, [...(handlers.get(type) ?? []), handler]),
    dispatch: (type: string, detail: object = {}) => handlers.get(type)?.forEach((handler) => handler({ preventDefault: () => undefined, key: "", relatedTarget: null, ...detail })),
    removeEventListener: vi.fn(),
    setPointerCapture: vi.fn(),
    offsetWidth: 36,
    style: {} as Record<string, string>,
    setAttribute: vi.fn(),
    getAttribute: () => null,
    append: vi.fn(),
    add: vi.fn(),
    replaceChildren: vi.fn(),
    contains: () => false,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600, bottom: 600 }),
    querySelector: () => fakeElement(),
    focus: vi.fn(),
    click: vi.fn(),
  };
  return element;
}

function memoryStore(start: Record<string, string>) {
  const values = new Map(Object.entries(start));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

async function openPage(stored: Record<string, string> = {}, prepare: (byId: (id: string) => ReturnType<typeof fakeElement>) => void = () => undefined) {
  const elements = new Map<string, ReturnType<typeof fakeElement>>();
  const byId = (id: string) => elements.get(id) ?? elements.set(id, fakeElement()).get(id)!;
  const body = fakeElement();
  const bodies: Record<string, unknown>[] = [];
  const reply = { text: "Hello.", cues: [] as unknown[], hangs: false };
  const view = fakeElement();
  const clock = { now: 0 };
  const made: FakeElement[] = [];
  const signals: AbortSignal[] = [];
  const brain = { answers: true };
  const loops = { frame: (_now: number) => undefined as void, lite: () => undefined as void };
  const localStorage = memoryStore({ "artybox.base-url": "http://brain.test", "artybox.server": "arty", ...stored });
  vi.spyOn(performance, "now").mockImplementation(() => clock.now);
  vi.stubGlobal("document", { getElementById: byId, querySelector: fakeElement, addEventListener: vi.fn(), body, createTextNode: (text: string) => text, createElement: () => made[made.push(fakeElement()) - 1] });
  prepare(byId);
  vi.stubGlobal("HTMLElement", class {});
  vi.stubGlobal("window", {
    ...view,
    location: { search: "", origin: "http://page.test" },
    matchMedia: () => ({ matches: false, addEventListener: vi.fn() }),
    setTimeout: () => 0,
    setInterval: (tick: () => void) => ((loops.lite = tick), 1),
    clearInterval: () => (loops.lite = () => undefined),
    prompt: () => null,
  });
  vi.stubGlobal("requestAnimationFrame", (frame: (now: number) => void) => ((loops.frame = frame), 1));
  vi.stubGlobal("cancelAnimationFrame", () => (loops.frame = () => undefined));
  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("sessionStorage", memoryStore({}));
  vi.stubGlobal("Option", class {});
  vi.stubGlobal("ResizeObserver", class { observe = vi.fn(); });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (!url.endsWith("/v1/chat/completions")) return new Response("", { status: 404 });
    bodies.push(JSON.parse(init!.body as string) as Record<string, unknown>);
    signals.push(init!.signal!);
    if (!brain.answers || reply.hangs) return new Promise<Response>(() => undefined);
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: reply.text }, finish_reason: "stop" }], arty: { cues: reply.cues } })}\n\ndata: [DONE]\n\n`);
  });
  await import("../src/main");
  await vi.waitFor(() => expect(body.dataset.ready).toBe("true"));
  const send = async (text: string): Promise<void> => {
    reply.text = text;
    byId("message").value = "hi";
    byId("composer").dispatch("submit");
    await vi.waitFor(() => expect(body.dataset.state).toBe("thinking"), { interval: 1 }).catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 20));
  };
  const play = (frames = 40): void => {
    for (let frame = 0; frame < frames; frame += 1) {
      clock.now += 50;
      loops.lite();
      loops.frame(clock.now);
    }
  };
  const feelings = () => page.avatar!.setFeeling.mock.calls.map(([feeling]) => (feeling as { emotion: string }).emotion);
  const choose = (id: string, checked: boolean): void => {
    byId(id).checked = checked;
    byId(id).dispatch("change");
  };
  const created = (matches: (element: FakeElement) => boolean): FakeElement => made.find(matches)!;
  const press = (id: string) => byId(id).dispatch("click");
  const key = (name: string) => view.dispatch("keydown", { key: name });
  return { byId, send, play, feelings, choose, localStorage, bodies, body, reply, created, signals, brain, view, press, key };
}

beforeEach(() => {
  vi.resetModules();
  page.avatar = null;
  page.room = null;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the page and the cues of a reply", () => {
  it("hands the feeling to the character and the scenery", async () => {
    const view = await openPage();
    await view.send("[[emotion:happy 1 15s]] It is noon.");
    view.play();
    expect(view.feelings()).toContain("happy");
    expect(page.room!.setMood.mock.calls).toContainEqual(["happy"]);
  });

  it("hands a gesture to the character", async () => {
    const view = await openPage();
    await view.send("[[gesture:nod]] It is noon.");
    view.play();
    expect(page.avatar!.playCuedGesture.mock.calls).toEqual([["nod"]]);
  });

  it("hands a described move to the character and stops it with the reply", async () => {
    const view = await openPage();
    view.reply.cues = [{ type: "move", steps: [{ seconds: 1, knees: 1 }] }];
    await view.send("It is noon.");
    view.play();
    expect(page.avatar!.playCuedMove.mock.calls).toEqual([[{ steps: [{ seconds: 1, knees: 1 }] }]]);
    page.avatar!.stopMove.mockClear();
    view.byId("stop").dispatch("click");
    expect(page.avatar!.stopMove).toHaveBeenCalled();
  });

  it("drops a described move asked for in portrait mode", async () => {
    const view = await openPage();
    view.choose("portrait-mode", true);
    view.reply.cues = [{ type: "move", steps: [{ seconds: 1, knees: 1 }] }];
    await view.send("It is noon.");
    view.play(4);
    view.choose("portrait-mode", false);
    view.play();
    expect(page.avatar!.playCuedMove).not.toHaveBeenCalled();
  });

  it("says that the panel cannot play a move in portrait mode", async () => {
    const view = await openPage();
    view.choose("portrait-mode", true);
    view.created((element) => element.textContent === "Play Shrug").dispatch("click");
    expect(view.created((element) => element.className === "addons-status").textContent).toBe("Moves are not shown in portrait mode.");
  });

  it("says that the panel cannot play a move under reduced motion", async () => {
    const view = await openPage({ "artybox.reduced-motion": "1" });
    view.created((element) => element.textContent === "Play Shrug").dispatch("click");
    expect(view.created((element) => element.className === "addons-status").textContent).toBe("Reduce motion is on, so moves are not played.");
  });

  it("closes the moves panel when the menu is closed", async () => {
    const view = await openPage();
    view.byId("tools-toggle").dispatch("click");
    view.byId("gestures-panel").hidden = true;
    view.byId("gestures-toggle").dispatch("click");
    expect(view.byId("gestures-panel").hidden).toBe(false);
    view.byId("tools-toggle").dispatch("click");
    expect(view.byId("gestures-panel").hidden).toBe(true);
  });

  it("calls off a move that is being asked for when Stop is pressed", async () => {
    const view = await openPage();
    view.brain.answers = false;
    view.created((element) => element.className === "moves-words").value = "bow";
    view.created((element) => element.textContent === "Make and play").dispatch("click");
    await vi.waitFor(() => expect(view.signals).toHaveLength(1));
    expect(view.signals[0].aborted).toBe(false);
    view.byId("stop").dispatch("click");
    expect(view.signals[0].aborted).toBe(true);
  });

  it("stops a move on the Escape key", async () => {
    const view = await openPage();
    page.avatar!.stopMove.mockClear();
    view.key("Escape");
    expect(page.avatar!.stopMove).toHaveBeenCalled();
  });

  it("ends an outfit change when the tab is hidden or portrait mode is chosen, and shows none after Exit", async () => {
    const view = await openPage();
    const page3d = page.avatar! as unknown as { finishChange: ReturnType<typeof vi.fn>; isShown(): boolean };
    const shown = document as unknown as { hidden: boolean; addEventListener: ReturnType<typeof vi.fn> };
    expect(page3d.isShown()).toBe(true);
    const changedVisibility = (hidden: boolean) => {
      shown.hidden = hidden;
      for (const [type, handler] of shown.addEventListener.mock.calls as [string, () => void][]) if (type === "visibilitychange") handler();
    };
    page3d.finishChange.mockClear();
    changedVisibility(true);
    expect([page3d.finishChange.mock.calls.length, page3d.isShown()]).toEqual([1, false]);
    changedVisibility(false);
    expect([page3d.finishChange.mock.calls.length, page3d.isShown()]).toEqual([1, true]);
    view.choose("portrait-mode", true);
    expect([page3d.finishChange.mock.calls.length, page3d.isShown()]).toEqual([2, false]);
    view.choose("portrait-mode", false);
    view.press("exit");
    expect(page3d.isShown()).toBe(false);
  });

  it("lets the change of a served outfit be edited in the Moves panel", async () => {
    const view = await openPage();
    view.byId("gestures-panel").hidden = true;
    view.press("gestures-toggle");
    const status = view.created((element) => String(element.className).includes("change-status"));
    view.created((element) => element.textContent === "Preview change").dispatch("click");
    await vi.waitFor(() => expect(status.textContent).toBe("Showing the change. The clothes stay as they are."));
    view.created((element) => element.textContent === "Save change").dispatch("click");
    expect(view.localStorage.getItem("artybox.changes")).toBe('{"outfit:pal/evening":null}');
    view.choose("portrait-mode", true);
    view.created((element) => element.textContent === "Preview change").dispatch("click");
    await vi.waitFor(() => expect(status.textContent).toBe("Moves are not shown in portrait mode."));
  });

  it("closes the moves panel on Exit", async () => {
    const view = await openPage();
    view.byId("gestures-panel").hidden = true;
    view.byId("gestures-toggle").dispatch("click");
    expect(view.byId("gestures-panel").hidden).toBe(false);
    view.byId("exit").dispatch("click");
    expect(view.byId("gestures-panel").hidden).toBe(true);
  });

  it("drops a gesture asked for in portrait mode", async () => {
    const view = await openPage();
    view.choose("portrait-mode", true);
    await view.send("[[gesture:nod]] It is noon.");
    view.play(4);
    view.choose("portrait-mode", false);
    view.play();
    expect(page.avatar!.playCuedGesture).not.toHaveBeenCalled();
  });

  it.each([
    ["1", ["sad", "neutral"]],
    ["0", ["neutral"]],
  ])("loads the saved guessing switch %s", async (saved, expected) => {
    const view = await openPage({ "artybox.face-guess": saved });
    expect(view.byId("face-guess").checked).toBe(saved === "1");
    await view.send("I am sorry.");
    view.play();
    expect([...new Set(view.feelings())].sort()).toEqual([...expected].sort());
  });

  it("saves the guessing switch and follows it at once", async () => {
    const view = await openPage();
    view.choose("face-guess", false);
    expect(view.localStorage.getItem("artybox.face-guess")).toBe("0");
    await view.send("I am sorry.");
    view.play();
    expect(new Set(view.feelings())).toEqual(new Set(["neutral"]));
    view.choose("face-guess", true);
    expect(view.localStorage.getItem("artybox.face-guess")).toBe("1");
  });

  it.each([
    ["Stop", (view: Awaited<ReturnType<typeof openPage>>) => view.byId("stop").dispatch("click")],
    ["a new message", (view: Awaited<ReturnType<typeof openPage>>) => view.send("It is noon.")],
    ["another character", (view: Awaited<ReturnType<typeof openPage>>) => view.byId("character").dispatch("change")],
  ])("takes the outfit question away on %s", async (_what, act) => {
    const view = await openPage();
    await view.send("[[outfit:red]] It is noon.");
    view.play();
    expect(view.byId("outfit-ask").hidden).toBe(false);
    await act(view);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(view.byId("outfit-ask").hidden).toBe(true);
  });

  it("leaves the outfit question open when a remark beside a film starts", async () => {
    const view = await openPage();
    await view.send("[[outfit:red]] It is noon.");
    view.play();
    const { setupTogether } = await import("../src/together/panel");
    const options = vi.mocked(setupTogether).mock.lastCall![0];
    expect(options.say("Nice view.", [{ type: "gesture", name: "tilt" }])).toBe(true);
    expect(view.byId("outfit-ask").hidden).toBe(false);
    view.play(4);
    expect(page.avatar!.playCuedGesture.mock.calls).toEqual([["tilt"]]);
  });

  it("tells an Arty server that it reads tags and which outfits it can ask for", async () => {
    const view = await openPage();
    await view.send("Hi.");
    view.play();
    view.choose("portrait-mode", true);
    await view.send("Hi.");
    expect(view.bodies.map((body) => body.reply_tags)).toEqual([
      { version: 1, outfits: ["evening", "day"], moves: true },
      { version: 1, outfits: [] },
    ]);
  });

  it("leaves moves out while the character cannot show one", async () => {
    const view = await openPage();
    page.avatar!.canShowMoves.mockReturnValue(false);
    await view.send("Hi.");
    expect(view.bodies[0].reply_tags).toEqual({ version: 1, outfits: ["evening", "day"] });
  });

  it("asks for no reply tags when the Moves panel asks for a move", async () => {
    const view = await openPage();
    view.brain.answers = false;
    view.created((element) => element.className === "moves-words").value = "bow";
    view.created((element) => element.textContent === "Make and play").dispatch("click");
    await vi.waitFor(() => expect(view.bodies).toHaveLength(1));
    expect(view.bodies[0]).not.toHaveProperty("reply_tags");
  });

  it("tells a plain server nothing", async () => {
    const view = await openPage({ "artybox.server": "plain", "artybox.model": "local" });
    await view.send("Hi.");
    expect(view.bodies).toHaveLength(1);
    expect(view.bodies[0]).not.toHaveProperty("reply_tags");
  });
});

describe("the page around the badge, touch and photo mode", () => {
  const touchButton = Object.assign(fakeElement(), { dataset: { touch: "head" } as Record<string, string> });

  async function openStage(stored: Record<string, string> = {}) {
    const view = await openPage(stored, (byId) => {
      byId("touch-keys").querySelectorAll = () => [touchButton] as never;
    });
    const touch = () => touchButton.dispatch("click");
    return { ...view, touch };
  }

  async function replying() {
    const view = await openStage();
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 1.4, 3);
    camera.updateMatrixWorld(true);
    (page.room as unknown as { camera: unknown }).camera = camera;
    page.avatar!.bonePoint!.mockImplementation(() => new THREE.Vector3(0, 1.5, 0));
    view.reply.hangs = true;
    await view.send("Waiting.");
    view.play(2);
    expect(view.byId("status-badge").hidden).toBe(false);
    return view;
  }

  it("hides the badge while a remote server cannot be reached", async () => {
    const view = await replying();
    view.view.dispatch("offline");
    view.play(2);
    expect(view.byId("status-badge").hidden).toBe(true);
    view.view.dispatch("online");
    view.play(2);
    expect(view.byId("status-badge").hidden).toBe(false);
  });

  it.each([
    ["portrait mode", (view: Awaited<ReturnType<typeof replying>>) => view.choose("portrait-mode", true)],
    ["Exit", (view: Awaited<ReturnType<typeof replying>>) => view.press("exit")],
  ])("takes the badge away on %s, when no more frames are drawn", async (_name, leave) => {
    const view = await replying();
    leave(view);
    expect(view.byId("status-badge").hidden).toBe(true);
  });

  it("shows the see-through backdrop only together with a drawn picture", async () => {
    const view = await openStage();
    const room = page.room as unknown as { backdrop: string; render: ReturnType<typeof vi.fn> };
    view.play(1);
    expect(view.byId("stage").dataset.backdrop).toBe("scene");
    room.render.mockReturnValue(false);
    room.backdrop = "clear";
    view.play(1);
    expect(view.byId("stage").dataset.backdrop).toBe("scene");
    room.render.mockReturnValue(true);
    view.play(1);
    expect(view.byId("stage").dataset.backdrop).toBe("clear");
  });

  it("leaves a badge untouched while the picture is held back, but hides it at once", async () => {
    const view = await replying();
    const room = page.room as unknown as { render: ReturnType<typeof vi.fn> };
    view.view.dispatch("offline");
    room.render.mockReturnValue(false);
    view.play(1);
    expect(view.byId("status-badge").hidden).toBe(true);
    view.view.dispatch("online");
    view.play(1);
    expect(view.byId("status-badge").hidden).toBe(true);
    room.render.mockReturnValue(true);
    view.play(1);
    expect(view.byId("status-badge").hidden).toBe(false);
  });

  it("leaves photo mode on the first Escape and stops the reply on the next", async () => {
    const view = await replying();
    view.press("photo-open");
    expect(view.body.dataset.photo).toBe("on");
    view.key("Escape");
    expect(view.body.dataset.photo).toBeUndefined();
    expect(view.byId("stop").hidden).toBe(false);
    view.key("a");
    expect(view.byId("stop").hidden).toBe(false);
    view.key("Escape");
    expect(view.byId("stop").hidden).toBe(true);
  });

  it("takes a touch only in the room, outside photo and portrait mode", async () => {
    const view = await openStage();
    const touched = () => page.avatar!.react!.mock.calls.length;
    view.touch();
    expect(touched()).toBe(1);
    view.press("photo-open");
    view.touch();
    view.press("photo-close");
    view.choose("portrait-mode", true);
    view.touch();
    view.choose("portrait-mode", false);
    view.press("exit");
    view.touch();
    expect(touched()).toBe(1);
  });

  it("does not start photo mode where there is no character on screen", async () => {
    const view = await openStage();
    view.choose("portrait-mode", true);
    view.press("photo-open");
    expect(view.body.dataset.photo).toBeUndefined();
    expect(page.avatar!.holdForPhoto).not.toHaveBeenCalled();
    expect(view.byId("notice").textContent).toMatch(/needs the 3D view/);
  });

  it.each(["pointercancel", "lostpointercapture"])("turns the view again after %s ends one finger of a pinch", async (ending) => {
    const view = await openStage();
    const finger = (type: string, pointerId: number, clientX: number) =>
      view.byId("stage").dispatch(type, { pointerId, clientX, clientY: 100, pointerType: "touch", button: 0, timeStamp: 0 });
    finger("pointerdown", 1, 100);
    finger("pointerdown", 2, 200);
    finger(ending, 2, 200);
    finger("pointermove", 1, 160);
    const orbit = (page.room as unknown as { orbit: { yaw: number; zoom: number } }).orbit;
    expect(orbit.zoom).toBe(1);
    expect(orbit.yaw).not.toBe(0);
  });
});
