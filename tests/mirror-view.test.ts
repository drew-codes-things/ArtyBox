import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STALE_AFTER_MS } from "../src/mirror/message";
import { DEFAULT_SETTINGS } from "../src/mirror/settings";
import { installFakeDom } from "./helpers/fake-dom";

const drawn = vi.hoisted(() => ({ scenes: [] as unknown[], disposed: 0 }));

vi.mock("../src/renderedframe", () => import("./helpers/fake-frame"));
vi.mock("../src/mirror/captionink", () => import("./helpers/fake-ink"));

vi.mock("three", async (original) => ({
  ...(await original<typeof import("three")>()),
  WebGLRenderer: class {
    setSize(): void {}
    render(scene: unknown): void {
      drawn.scenes.push(scene);
    }
  },
}));

vi.mock("../src/avatar", async () => {
  const { Group } = await vi.importActual<typeof import("three")>("three");
  return {
    Avatar: class {
      root = new Group();
      vrm: unknown = null;
      modelGeneration = 0;
      reserveLoad = () => 1;
      loadFromFile = async () => {
        this.vrm = { humanoid: { getNormalizedBoneNode: () => null }, scene: new Group(), update: () => undefined };
        return true;
      };
      headHeight = () => 1.4;
      bodyHeight = () => 1.6;
      verticalExtent = () => ({ bottom: 0, top: 1.7 });
      applyVisibilityRules = () => undefined;
      dispose(): void {
        drawn.disposed += 1;
      }
    },
  };
});

class FakeEventSource extends EventTarget {
  static readonly CLOSED = 2;
  static opened: FakeEventSource[] = [];
  readyState = 1;
  closed = false;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(readonly url: string) {
    super();
    FakeEventSource.opened.push(this);
  }

  close(): void {
    this.closed = true;
    this.readyState = FakeEventSource.CLOSED;
  }

  send(scene: unknown): void {
    this.onmessage?.({ data: JSON.stringify(scene) });
  }

  fail(readyState: number): void {
    this.readyState = readyState;
    this.onerror?.();
  }
}

const live = { v: 1, visible: true, model: "m-1", rules: null, items: [], bones: {}, hips: [0, 0, 0], expressions: {}, waving: false, caption: "Hello", settings: DEFAULT_SETTINGS };

let dom: ReturnType<typeof installFakeDom>;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  dom = installFakeDom();
  FakeEventSource.opened = [];
  drawn.scenes = [];
  drawn.disposed = 0;
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal("requestAnimationFrame", (callback: (now: number) => void) => setTimeout(() => callback(performance.now()), 16));
  vi.stubGlobal("cancelAnimationFrame", (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle));
  vi.stubGlobal("fetch", async () => new Response("model"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function open() {
  await import("../src/mirror/view");
  const [character, caption, help] = ["character", "caption", "help"].map(dom.element);
  const source = () => FakeEventSource.opened.at(-1)!;
  const show = async (scene: unknown = live): Promise<void> => {
    source().send(scene);
    await vi.advanceTimersByTimeAsync(100);
  };
  const blank = () => character!.hidden && caption!.hidden && caption!.textContent === "";
  return { character: character!, caption: caption!, help: help!, source, show, blank };
}

describe("the output view", () => {
  it("draws the character and caption, then blanks a picture that stops arriving", async () => {
    const { caption, show, blank } = await open();
    await show();
    expect(blank()).toBe(false);
    expect(caption.textContent).toBe("Hello");
    await vi.advanceTimersByTimeAsync(STALE_AFTER_MS);
    expect(blank()).toBe(true);
  });

  it("lights the character the way the room does", async () => {
    const { show } = await open();
    const fill = { color: [0.2, 0.3, 0.4], intensity: 1.7, position: [0, 0, 0] };
    const rim = { color: [0.9, 0.1, 0.2], intensity: 0.5, position: [1, 2, -1] };
    await show({ ...live, lights: { fill, rim } });
    const lights: Record<string, THREE.Light> = {};
    (drawn.scenes.at(-1) as THREE.Scene).traverse((object) => {
      if (object.userData.role) lights[object.userData.role as string] = object as THREE.Light;
    });
    expect(lights.fill!.color.toArray()).toEqual(fill.color);
    expect(lights.fill!.intensity).toBe(1.7);
    expect(lights.rim!.position.toArray()).toEqual(rim.position);
  });

  it("blanks while the link is broken and lets the browser reconnect", async () => {
    const { show, source, blank, help } = await open();
    await show();
    source().fail(0);
    expect(blank()).toBe(true);
    expect(help.textContent).toBe("");
    expect(FakeEventSource.opened).toHaveLength(1);
  });

  it.each([
    ["is refused", (source: FakeEventSource) => source.fail(FakeEventSource.CLOSED), "A hosted copy cannot stream."],
    ["is full", (source: FakeEventSource) => source.dispatchEvent(new Event("full")), "Use one browser source per scene"],
  ])("says why when the view %s, then tries again slowly", async (_label, refuse, words) => {
    const { source, help, show, blank } = await open();
    await show();
    const first = source();
    refuse(first);
    expect(blank()).toBe(true);
    expect(first.closed).toBe(true);
    expect(help.hidden).toBe(false);
    expect(help.textContent).toContain(words);
    await vi.advanceTimersByTimeAsync(9000);
    expect(FakeEventSource.opened).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(FakeEventSource.opened).toHaveLength(2);
    await show();
    expect(help.hidden).toBe(true);
    expect(blank()).toBe(false);
  });

  it("says on the page that a hosted copy cannot stream", async () => {
    vi.stubEnv("VITE_ARTYBOX_HOSTED", "1");
    const { help } = await open();
    expect(help.hidden).toBe(false);
    expect(help.textContent).toContain("a hosted copy of ArtyBox cannot stream");
    expect(FakeEventSource.opened).toHaveLength(0);
  });

  it("hangs up and lets the character go when the page ends", async () => {
    const { source, show, blank } = await open();
    await show();
    dom.window.dispatch("pagehide");
    expect(source().closed).toBe(true);
    expect(drawn.disposed).toBe(1);
    expect(blank()).toBe(true);
  });
});
