import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HeldDrawing } from "../src/swapgate";

const seen = vi.hoisted(() => ({
  film: null as null | { onPanel(open: boolean): void },
  avatars: [] as { root: { position: { x: number; z: number }; rotation: { y: number } }; reducedMotion: boolean }[],
  sent: [] as string[],
  animated: 0,
  panels: [] as string[],
  helper: null as null | HeldDrawing,
  renders: 0,
  stream: null as null | { holdsPicture(): boolean },
  voice: null as null | { talkOver(): void; send(text: string): void; onWorking(): void },
}));

vi.mock("../src/renderedframe", () => import("./helpers/fake-frame"));

vi.mock("three", async (original) => ({
  ...(await original<typeof import("three")>()),
  WebGLRenderer: class {
    readonly domElement: HTMLCanvasElement;
    constructor({ canvas }: { canvas: HTMLCanvasElement }) {
      this.domElement = canvas;
    }
    setPixelRatio(): void {}
    setClearColor(): void {}
    setSize(): void {}
    render(): void {
      seen.renders += 1;
    }
    dispose(): void {}
  },
}));

vi.mock("../src/avatar", async () => {
  const THREE = await import("three");
  return {
    Avatar: class {
      readonly root = new THREE.Group();
      reducedMotion = false;
      bodyHeld = false;
      bodyMotionStrength = 1;
      hasModel = false;
      look = 0;
      vrm: unknown = null;
      private readonly bones = new Map<string, InstanceType<typeof THREE.Object3D>>();
      constructor() {
        seen.avatars.push(this);
      }
      reserveLoad(): number {
        return 1;
      }
      isCurrentLoad(): boolean {
        return true;
      }
      async loadFromUrl(): Promise<boolean> {
        const bone = (name: string) => {
          if (!this.bones.has(name)) this.bones.set(name, new THREE.Object3D());
          return this.bones.get(name);
        };
        this.vrm = { scene: new THREE.Group(), humanoid: { getNormalizedBoneNode: bone } };
        this.hasModel = true;
        return true;
      }
      headHeight(): number {
        return 1.35;
      }
      bodyHeight(): number {
        return 1.6;
      }
      verticalExtent(): { bottom: number; top: number } {
        return { bottom: 0, top: 1.63 };
      }
      currentState(): string {
        return "listening";
      }
      needsWholeBody(): boolean {
        return false;
      }
      isWaving(): boolean {
        return false;
      }
      hasClip(): boolean {
        return false;
      }
      triggerGesture(): boolean {
        return false;
      }
      settleLoad(): void {}
      setState(): void {}
      setMouth(): void {}
      setFeeling(): void {}
      playCuedGesture(): boolean {
        return false;
      }
      setSpeech(): void {}
      stopSpeechMotion(): void {}
      stopMove(): void {}
      finishChange(): void {}
      update(): void {}
      holdForPhoto(): void {}
      releasePhoto(): void {}
    },
  };
});

vi.mock("../src/audio", () => ({
  AudioQueue: class {
    unlock(): void {}
    stop(): void {}
    isBlocked(): boolean {
      return false;
    }
  },
}));
vi.mock("../src/figure", () => ({ measureFigure: () => ({ footY: 0, hipsY: 0.85, headY: 1.35, topY: 1.63, headHalfWidth: 0.13, bodyHeight: 1.6 }) }));
vi.mock("../src/addons/browser", () => ({ AddonBrowser: class { close(): void {} leaveRoom(): void {} connectionChanged(): void {} changeTargets(): unknown[] { return []; } changeAnimations(): unknown[] { return []; } } }));
vi.mock("../src/helper/setup", () => ({
  setupJobHelper: ({ drawing }: { drawing: HeldDrawing }) => {
    seen.helper = drawing;
    seen.panels.push("job helper");
    return { connectionChanged: vi.fn() };
  },
}));
vi.mock("../src/together/panel", () => ({
  setupTogether: (options: { onPanel(open: boolean): void }) => {
    seen.film = options;
    seen.panels.push("film panel");
    return { filmAudible: () => false, holdFilm: () => ({ release: () => {}, wasAudible: () => false }), personSaid: () => {}, interrupt: () => {}, followSpeech: () => {}, animate: () => void (seen.animated += 1), close: () => {} };
  },
}));
vi.mock("../src/mirror/controls", async (original) => {
  const { setupStream } = await original<typeof import("../src/mirror/controls")>();
  return {
    setupStream: (...[elements, host]: Parameters<typeof setupStream>) => {
      seen.stream = host;
      return setupStream(elements, host);
    },
  };
});
vi.mock("../src/healthlight", () => ({
  setupHealthLight: () => ({ check: async () => {}, health: { heardVoiceAnswer: () => {}, setMic: () => {}, micProblem: () => null, setVoice: () => {} } }),
}));
vi.mock("../src/handsfreeui", () => ({
  setupHandsFree: (deps: { talkOver(): void; send(text: string): void; onWorking(): void }) => {
    seen.voice = deps;
    return { isOn: () => false, off: () => {}, skipFilmLine: () => {} };
  },
}));
vi.mock("../src/conversation", () => ({
  MAX_HISTORY_MESSAGES: 60,
  Conversation: class {
    readonly history: unknown[] = [];
    readonly cues = { guessesFromWords: true };
    tick() {
      return { mouth: { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 }, emotion: "neutral", level: 0 };
    }
    stop(): null {
      return null;
    }
    isBusy(): boolean {
      return false;
    }
    async send(text: string): Promise<void> {
      seen.sent.push(text);
    }
    silence(): void {}
    mouthSource(): string {
      return "text";
    }
  },
}));

class FakeElement extends EventTarget {
  readonly ownerDocument = { activeElement: null, createElementNS: (): FakeElement => new FakeElement() };
  hidden = false;
  disabled = false;
  checked = false;
  inert = false;
  value = "";
  textContent = "";
  placeholder = "";
  scrollTop = 0;
  scrollHeight = 0;
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  selectedOptions: unknown[] = [];
  private readonly attributes = new Map<string, string>();
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  contains(): boolean {
    return false;
  }
  querySelectorAll(): FakeElement[] {
    return [];
  }
  append(): void {}
  add(): void {}
  replaceChildren(): void {}
  focus(): void {}
  setPointerCapture(): void {}
  getBoundingClientRect() {
    return { top: 0, bottom: 96, height: 800 };
  }
}

function memory(initial: Record<string, string>) {
  const items = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

const FRAME_MS = 100;

async function page(stored: Record<string, string> = {}, scope: object = {}) {
  const elements = new Map<string, FakeElement>();
  const element = (id: string): FakeElement => {
    if (!elements.has(id)) elements.set(id, new FakeElement());
    return elements.get(id)!;
  };
  element("stage").getBoundingClientRect = () => ({ top: 0, bottom: 800, height: 800 });
  const body = new FakeElement();
  let pending: ((now: number) => void) | null = null;
  let now = performance.now();
  const window = Object.assign(new EventTarget(), {
    innerWidth: 1000,
    innerHeight: 800,
    devicePixelRatio: 1,
    visualViewport: null,
    location: { search: "", origin: "http://room.test" },
    matchMedia: () => Object.assign(new EventTarget(), { matches: false }),
    prompt: () => null,
    setTimeout,
    setInterval,
    clearInterval,
    ...scope,
  });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", { getElementById: element, body, createTextNode: (text: string) => text, createElement: () => new FakeElement(), addEventListener: () => {} });
  vi.stubGlobal("localStorage", memory({ "artybox.base-url": "http://127.0.0.1:1", ...stored }));
  const sessionStore = memory({});
  vi.stubGlobal("sessionStorage", sessionStore);
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  vi.stubGlobal("Option", class { disabled = false; });
  vi.stubGlobal("ResizeObserver", class { observe(): void {} });
  vi.stubGlobal("requestAnimationFrame", (callback: (now: number) => void) => {
    pending = callback;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {
    pending = null;
  });
  await import("../src/main");
  await vi.waitFor(() => expect(body.dataset.ready).toBe("true"));
  const run = (seconds: number): void => {
    for (let frame = 0; frame < (seconds * 1000) / FRAME_MS; frame += 1) {
      const callback = pending;
      pending = null;
      now += FRAME_MS;
      callback?.(now);
    }
  };
  const fire = (id: string, type: string, extra: object = {}): void => {
    element(id).dispatchEvent(Object.assign(new Event(type, { cancelable: true }), extra));
  };
  const press = (id: string): void => fire(id, "click");
  const type = (text: string): void => {
    element("message").value = text;
    fire("composer", "submit");
  };
  const toggle = (id: string, checked: boolean): void => {
    element(id).checked = checked;
    fire(id, "change");
  };
  const pressed = (id: string): string | null => element(id).getAttribute("aria-pressed");
  const spot = () => ({ x: seen.avatars[0].root.position.x, z: seen.avatars[0].root.position.z });
  return { element, run, fire, press, type, toggle, pressed, spot };
}

const DIRECTED = { "artybox.camera-director": "1" };
const UNTIL_FULL_SHOT = 30;
const WHEEL_TICK = { deltaY: -10, deltaMode: 0 };

beforeEach(() => {
  vi.resetModules();
  seen.avatars.length = 0;
  seen.sent.length = 0;
  seen.voice = null;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("the job helper on the page", () => {
  const drawnTimes = (room: Awaited<ReturnType<typeof page>>, seconds: number, alsoEachFrame = (_frame: number): void => {}): number[] => {
    const drawn: number[] = [];
    for (let frame = 0; frame < seconds * 10; frame += 1) {
      seen.helper!.want(() => drawn.push(frame / 10));
      alsoEachFrame(frame);
      room.run(FRAME_MS / 1000);
    }
    return drawn;
  };
  const expectThreeASecond = (times: number[]): void => {
    expect(times.length).toBeGreaterThan(8);
    for (let index = 3; index < times.length; index += 1) expect(times[index]! - times[index - 3]!).toBeGreaterThanOrEqual(1 - 1e-9);
  };

  it("changes at most three times a second beside the character", async () => {
    expectThreeASecond(drawnTimes(await page(), 6));
  });

  it("shares that limit with the picture, so both together stay under it", async () => {
    const room = await page();
    room.run(2);
    const pictures: number[] = [];
    const drawn = drawnTimes(room, 6, (frame) => {
      pictures.push(seen.renders);
      room.element("background").value = frame % 2 === 0 ? "beach" : "starry";
      room.fire("background", "change");
    });
    expectThreeASecond(drawn);
    expect(seen.renders - pictures[0]!).toBe(drawn.length);
  });

  it("tells the stream that the picture is held exactly while nothing new is drawn", async () => {
    const room = await page();
    room.run(2);
    const frames = Array.from({ length: 20 }, () => {
      const before = seen.renders;
      seen.helper!.want(() => undefined);
      room.run(FRAME_MS / 1000);
      return { isDrawn: seen.renders > before, isHeld: seen.stream!.holdsPicture() };
    });
    expect(new Set(frames.map(({ isHeld }) => isHeld))).toEqual(new Set([true, false]));
    for (const { isDrawn, isHeld } of frames) expect(isHeld).toBe(!isDrawn);
  });

  it("keeps the limit in portrait mode, where no room is drawn", async () => {
    let tick = (): void => {};
    const room = await page({ "artybox.portrait": "1" }, { setInterval: (callback: () => void) => ((tick = callback), 1), clearInterval: () => {} });
    const clock = vi.spyOn(performance, "now");
    const drawn: number[] = [];
    for (let at = 0; at < 60; at += 1) {
      clock.mockReturnValue(1e6 + at * FRAME_MS);
      seen.helper!.want(() => drawn.push(at / 10));
      tick();
    }
    clock.mockRestore();
    expect(room.element("stage").hidden).toBe(true);
    expectThreeASecond(drawn);
  });
});

describe("the camera on the page", () => {
  it("shows the full length button as pressed while the director holds a full shot", async () => {
    const room = await page(DIRECTED);
    room.run(3);
    expect(room.pressed("camera-toggle")).toBe("false");
    room.run(UNTIL_FULL_SHOT);
    expect(room.pressed("camera-toggle")).toBe("true");
  });

  it("zooms from the full shot on screen when the wheel takes over", async () => {
    const room = await page(DIRECTED);
    room.run(UNTIL_FULL_SHOT);
    room.fire("stage", "wheel", WHEEL_TICK);
    expect(room.pressed("camera-director")).toBe("false");
    expect(room.pressed("camera-toggle")).toBe("true");
    room.run(1);
    expect(room.pressed("camera-toggle")).toBe("true");
  });

  it("leaves a full shot with one press of the full length button, pressed or not yet repainted", async () => {
    const room = await page(DIRECTED);
    room.run(UNTIL_FULL_SHOT);
    room.press("camera-toggle");
    expect(room.pressed("camera-toggle")).toBe("false");
    room.run(1);
    expect(room.pressed("camera-toggle")).toBe("false");
    room.press("camera-toggle");
    expect(room.pressed("camera-toggle")).toBe("true");
  });

  it("keeps the button pressed when a tap on the view hands over a full shot", async () => {
    const room = await page(DIRECTED);
    room.run(UNTIL_FULL_SHOT);
    room.fire("stage", "pointerdown", { pointerId: 1, clientX: 5, clientY: 5 });
    room.fire("stage", "pointerup", { pointerId: 1 });
    room.run(1);
    expect(room.pressed("camera-director")).toBe("false");
    expect(room.pressed("camera-toggle")).toBe("true");
  });

  it("pauses the director when the view is moved with the buttons", async () => {
    const room = await page(DIRECTED);
    room.run(1);
    room.press("zoom-in");
    expect(room.pressed("camera-director")).toBe("false");
  });

  it("does not count a quiet spell as idle while hands-free is hearing the person", async () => {
    const room = await page(DIRECTED);
    room.element("handsfree").dataset.state = "hearing";
    room.run(UNTIL_FULL_SHOT);
    expect(room.pressed("camera-toggle")).toBe("false");
  });
});

describe("typed and spoken movement", () => {
  it.each(["step back", "come back", "walk around", "Step closer."])("sends %j to the brain with the director off", async (text) => {
    const room = await page();
    room.type(text);
    room.run(3);
    expect(seen.sent).toEqual([text]);
    expect(room.spot()).toEqual({ x: 0, z: 0 });
  });

  it("takes only the exact command with the director on", async () => {
    const room = await page(DIRECTED);
    room.type("step back");
    room.type("step back from the plan");
    room.run(3);
    expect(seen.sent).toEqual(["step back from the plan"]);
    expect(room.spot().z).toBeLessThan(0);
    expect(room.element("message").value).toBe("");
  });

  it("stays home while the film panel is open", async () => {
    const room = await page(DIRECTED);
    room.type("step back");
    room.run(3);
    expect(room.spot().z).toBeLessThan(0);
    seen.film!.onPanel(true);
    expect(room.spot()).toEqual({ x: 0, z: 0 });
    room.type("step back");
    room.run(3);
    expect(room.spot()).toEqual({ x: 0, z: 0 });
    expect(room.element("move-back").disabled).toBe(true);
    seen.film!.onPanel(false);
    expect(room.element("move-back").disabled).toBe(false);
    expect(seen.sent).toEqual([]);
  });
});

describe("stopping a walk", () => {
  async function walking() {
    const room = await page(DIRECTED);
    room.press("move-closer");
    room.run(0.4);
    expect(room.spot().z).toBeGreaterThan(0);
    return room;
  }

  it.each([
    ["Stop", (room: Awaited<ReturnType<typeof page>>) => room.press("stop")],
    ["Escape", () => window.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }))],
    ["talking over the reply", () => seen.voice!.talkOver()],
    [
      "Exit and coming back",
      (room: Awaited<ReturnType<typeof page>>) => {
        room.press("exit");
        room.press("reenter");
      },
    ],
  ])("stays where it was after %s", async (_name, stop) => {
    const room = await walking();
    stop(room);
    const stopped = room.spot();
    room.run(3);
    expect(room.spot()).toEqual(stopped);
  });
});

class SilentRecognition {
  start(): void {}
  stop(): void {}
  abort(): void {}
}

describe("a pointer that is already gone", () => {
  const noActivePointer = (): void => {
    throw new DOMException("No active pointer with the given id is found.", "NotFoundError");
  };

  it("still turns the view on a drag", async () => {
    const room = await page();
    const { Room } = await import("../src/room");
    const turned = vi.spyOn(Room.prototype, "setOrbit");
    room.element("stage").setPointerCapture = noActivePointer;
    room.fire("stage", "pointerdown", { pointerId: 1, clientX: 100, clientY: 100 });
    room.fire("stage", "pointermove", { pointerId: 1, clientX: 300, clientY: 100 });
    expect(turned).toHaveBeenCalled();
  });

  it.each(["stage", "ptt"])("is asked to keep sending to %s", async (id) => {
    const room = await page({}, { SpeechRecognition: SilentRecognition });
    const captured = vi.fn();
    room.element(id).setPointerCapture = captured;
    room.fire(id, "pointerdown", { pointerId: 7, clientX: 100, clientY: 100 });
    expect(captured).toHaveBeenCalledWith(7);
  });

  it.each(["stage", "ptt"])("does not hide any other fault from %s", async (id) => {
    const listening = vi.spyOn(FakeElement.prototype, "addEventListener");
    const room = await page({}, { SpeechRecognition: SilentRecognition });
    const target = room.element(id);
    const pressed = listening.mock.calls.filter((call, index) => call[0] === "pointerdown" && listening.mock.contexts[index] === target).map((call) => call[1] as (event: unknown) => void);
    target.setPointerCapture = () => {
      throw new TypeError("broken");
    };
    const event = { pointerId: 1, clientX: 100, clientY: 100, button: 0, isPrimary: true, preventDefault: () => {} };
    expect(() => pressed.forEach((listener) => listener(event))).toThrow("broken");
  });

  it("still starts and ends hold to talk", async () => {
    const calls: string[] = [];
    const room = await page({}, {
      SpeechRecognition: class {
        start(): void {
          calls.push("start");
        }
        stop(): void {
          calls.push("stop");
        }
        abort(): void {}
      },
    });
    room.element("ptt").setPointerCapture = noActivePointer;
    room.fire("ptt", "pointerdown", { pointerId: 1 });
    room.fire("ptt", "pointerup", { pointerId: 1 });
    expect(calls).toEqual(["start", "stop"]);
  });
});

describe("the microphone in the desktop app", () => {
  class Recognition {
    onaudiostart: (() => void) | null = null;
    start(): void {
      this.onaudiostart?.();
    }
    stop(): void {}
    abort(): void {}
  }
  class RefusedRecognition {
    onerror: ((event: { error: string }) => void) | null = null;
    onend: (() => void) | null = null;
    start(): void {
      this.onerror?.({ error: "not-allowed" });
      this.onend?.();
    }
    stop(): void {}
    abort(): void {}
  }
  const desktop = (keeps: boolean) => ({
    SpeechRecognition: Recognition,
    ArtyBoxShell: { ask: () => "typed-key", openServer: async () => null, saveKey: async () => keeps },
  });

  it.each([
    ["hands-free", () => seen.voice!.onWorking()],
    ["hold to talk", (room: Awaited<ReturnType<typeof page>>) => room.fire("ptt", "pointerdown", { pointerId: 1 })],
  ])("says before the window is hidden that the chat will be lost after %s", async (_name, useMicrophone) => {
    const room = await page({}, desktop(true));
    expect(room.element("handsfree-note").textContent).toBe("");
    useMicrophone(room);
    expect(room.element("handsfree-note").textContent).toBe("Closing or minimising this window now starts the chat afresh, because the microphone was used.");
    expect(room.element("handsfree-note").hidden).toBe(false);
  });

  it("says that the key goes too when the computer cannot keep it", async () => {
    const room = await page({}, desktop(false));
    seen.voice!.onWorking();
    expect(room.element("handsfree-note").textContent).toBe("Closing or minimising this window now loses the chat and the key, because the microphone was used.");
  });

  it("says nothing of the kind when hold to talk is refused the microphone", async () => {
    const room = await page({}, { ...desktop(true), SpeechRecognition: RefusedRecognition });
    room.fire("ptt", "pointerdown", { pointerId: 1 });
    expect(room.element("handsfree-note").textContent).toBe("");
  });

  it("says nothing of the kind before the microphone is heard from", async () => {
    const room = await page({}, { ...desktop(true), SpeechRecognition: SilentRecognition });
    room.fire("ptt", "pointerdown", { pointerId: 1 });
    expect(room.element("handsfree-note").textContent).toBe("");
  });

  it("says nothing of the kind in a browser", async () => {
    const room = await page({}, { SpeechRecognition: Recognition });
    seen.voice!.onWorking();
    room.fire("ptt", "pointerdown", { pointerId: 1 });
    expect(room.element("handsfree-note").textContent).toBe("");
  });
});

describe("the film panel and the job helper", () => {
  it("sets up the film panel first, so that the film is in place when the job list is measured", async () => {
    seen.panels.length = 0;
    await page();
    expect(seen.panels).toEqual(["film panel", "job helper"]);
  });
});

describe("moving from the menu", () => {
  it("offers the movement buttons only while the director is on", async () => {
    const room = await page();
    expect(room.element("moves").hidden).toBe(true);
    room.toggle("auto-camera", true);
    expect(room.element("moves").hidden).toBe(false);
    room.press("move-closer");
    room.run(3);
    expect(room.spot().z).toBeGreaterThan(0);
    room.toggle("auto-camera", false);
    expect(room.element("moves").hidden).toBe(true);
    expect(room.spot()).toEqual({ x: 0, z: 0 });
  });

  it("disables them in portrait mode and says why", async () => {
    const room = await page(DIRECTED);
    const buttons = ["move-closer", "move-back", "move-wander", "move-return"];
    expect(buttons.map((id) => room.element(id).disabled)).toEqual([false, false, false, false]);
    expect(room.element("moves-note").textContent).toBe("");
    room.toggle("portrait-mode", true);
    expect(buttons.map((id) => room.element(id).disabled)).toEqual([true, true, true, true]);
    expect(room.element("moves-note").textContent).toBe("Moving is unavailable in portrait mode.");
    room.toggle("portrait-mode", false);
    expect(room.element("move-back").disabled).toBe(false);
  });

  it("sends the character home as soon as reduced motion is switched on", async () => {
    const room = await page(DIRECTED);
    room.press("move-closer");
    room.run(3);
    room.toggle("reduced-motion", true);
    expect(room.spot()).toEqual({ x: 0, z: 0 });
  });
});

describe("the page inside the desktop app", () => {
  const TYPED_KEY = "made-up-key";
  const ADDRESS = "https://brain.example";
  const STORED = { "artybox.base-url": ADDRESS, "artybox.server": "plain", "artybox.model": "plain-7b" };

  function desktop(changes: object = {}) {
    return { ask: vi.fn(() => TYPED_KEY), openServer: vi.fn(async (): Promise<string | null> => null), saveKey: vi.fn(async () => true), ...changes };
  }

  it("hands a typed key to the app and never to the page's own storage", async () => {
    const bridge = desktop();
    const room = await page(STORED, { ArtyBoxShell: bridge });
    expect(bridge.openServer).toHaveBeenCalledWith(ADDRESS);
    expect(bridge.saveKey).toHaveBeenCalledWith(ADDRESS, TYPED_KEY);
    expect(sessionStorage.getItem("artybox.api-key")).toBeNull();
    expect(localStorage.getItem("artybox.api-key")).toBeNull();
    expect(room.element("notice").textContent).not.toContain("no safe place");
  });

  it("keeps saying that the key was not kept next to the other connection notices", async () => {
    const room = await page(STORED, { ArtyBoxShell: desktop({ saveKey: async () => false }) });
    await vi.waitFor(() => expect(room.element("notice").textContent).toContain("Plain chat server mode"));
    expect(room.element("notice").textContent).toContain("no safe place for the key");
    expect(room.element("notice").textContent.split("no safe place")).toHaveLength(2);
  });

  it("says so once when the app does not allow the server, and does not ask for it at the next start", async () => {
    const bridge = desktop({ openServer: vi.fn(async () => Promise.reject(new Error("not allowed"))) });
    const room = await page(STORED, { ArtyBoxShell: bridge });
    expect(room.element("notice").textContent).toContain("until you allow it");
    expect(bridge.openServer).toHaveBeenCalledOnce();
    expect(bridge.ask).not.toHaveBeenCalled();
    expect(localStorage.getItem("artybox.base-url")).toBeNull();
  });

  it("leaves the app's functions alone in a hosted build", async () => {
    vi.stubEnv("VITE_ARTYBOX_HOSTED", "1");
    const bridge = desktop();
    await page(STORED, { ArtyBoxShell: bridge, history: { replaceState: () => {} }, location: { search: "", hash: "", pathname: "/", origin: "http://room.test" } });
    for (const call of Object.values(bridge)) expect(call).not.toHaveBeenCalled();
  });
});

describe("photo mode beside the director, the walk and the film", () => {
  async function posing(stored: Record<string, string> = DIRECTED) {
    vi.stubGlobal("HTMLElement", class {});
    return page(stored);
  }

  it("holds a walking character and the film's movements until it is closed", async () => {
    const room = await posing();
    room.type("walk around");
    room.run(2);
    room.press("photo-open");
    const held = room.spot();
    const animated = seen.animated;
    room.run(3);
    expect(held).not.toEqual({ x: 0, z: 0 });
    expect(room.spot()).toEqual(held);
    expect(seen.animated).toBe(animated);
    room.press("photo-close");
    room.run(3);
    expect(room.spot()).not.toEqual(held);
    expect(seen.animated).toBeGreaterThan(animated);
  });

  it("keeps the shot it was opened on and leaves the director running afterwards", async () => {
    const room = await posing();
    room.run(3);
    room.press("photo-open");
    room.run(UNTIL_FULL_SHOT);
    expect(room.pressed("camera-toggle")).toBe("false");
    room.press("photo-close");
    expect(room.pressed("camera-director")).toBe("true");
    room.run(UNTIL_FULL_SHOT);
    expect(room.pressed("camera-toggle")).toBe("true");
  });
});
