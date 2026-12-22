import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../src/mirror/settings";
import { installFakeDom } from "./helpers/fake-dom";

const seen = vi.hoisted(() => ({ sizes: 0, fill: 0, camera: 0, rules: [] as unknown[] }));

vi.mock("three", async (original) => ({
  ...(await original<typeof import("three")>()),
  WebGLRenderer: class {
    setSize(): void {
      seen.sizes += 1;
    }
    render(scene: THREE.Scene, camera: THREE.Camera): void {
      scene.traverse((object) => {
        if (object.userData.role === "fill") seen.fill = (object as THREE.Light).intensity;
      });
      seen.camera = camera.position.z;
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
      applyVisibilityRules = (rules: unknown) => void seen.rules.push(rules);
      dispose(): void {}
    },
  };
});

class FakeEventSource extends EventTarget {
  static readonly CLOSED = 2;
  static latest: FakeEventSource;
  readyState = 1;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    super();
    FakeEventSource.latest = this;
  }
  close(): void {}
}

const live = { v: 1, visible: true, model: "m-1", rules: null, items: [], bones: {}, hips: [0, 0, 0], expressions: {}, waving: false, caption: "Hello", settings: DEFAULT_SETTINGS };
const rules = (name: string) => ({ showMeshes: [], hideMeshes: [name], showMaterials: [], hideMaterials: [], matchNodeNames: false });
const lit = (intensity: number) => ({ fill: { color: [1, 1, 1], intensity, position: [0, 1, 0] } });
const FRAME_MS = 16;

let dom: ReturnType<typeof installFakeDom>;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  dom = installFakeDom();
  Object.assign(seen, { sizes: 0, fill: 0, camera: 0, rules: [] });
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal("requestAnimationFrame", (callback: (now: number) => void) => setTimeout(() => callback(performance.now()), FRAME_MS));
  vi.stubGlobal("cancelAnimationFrame", (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle));
  vi.stubGlobal("fetch", async () => new Response("model"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function open() {
  await import("../src/mirror/view");
  const send = (scene: unknown): void => FakeEventSource.latest.onmessage!({ data: JSON.stringify(scene) });
  const character = dom.element("character");
  const settle = async (scene: unknown = live): Promise<void> => {
    send(scene);
    await vi.advanceTimersByTimeAsync(1200);
  };
  return { send, character, settle };
}

async function changesIn(seconds: number, everyMs: number, step: (turn: number) => void, picture: () => unknown): Promise<number[]> {
  const times: number[] = [];
  let shown = picture();
  for (let passed = 0; passed < seconds * 1000; passed += FRAME_MS) {
    if (passed % everyMs < FRAME_MS) step(Math.floor(passed / everyMs));
    await vi.advanceTimersByTimeAsync(FRAME_MS);
    if (picture() !== shown) {
      shown = picture();
      times.push(passed);
    }
  }
  return times;
}

function expectAtMost(times: number[], inAnySecond: number): void {
  for (let index = inAnySecond; index < times.length; index += 1) expect(times[index]! - times[index - inAnySecond]!).toBeGreaterThanOrEqual(1000 - FRAME_MS);
}

describe("how often the stream picture changes its look", () => {
  it.each([
    ["outfit", (turn: number) => ({ ...live, rules: rules(`part-${turn % 2}`) }), () => JSON.stringify(seen.rules.at(-1))],
    ["camera view", (turn: number) => ({ ...live, settings: { ...DEFAULT_SETTINGS, view: turn % 2 ? "full" : "close" } }), () => seen.camera.toFixed(3)],
    ["size", (turn: number) => ({ ...live, settings: { ...DEFAULT_SETTINGS, size: turn % 2 ? 50 : 100 } }), () => seen.sizes],
    ["light jump", (turn: number) => ({ ...live, lights: lit(turn % 2 ? 2 : 0.2) }), () => seen.fill],
  ])("is at most three a second for the %s", async (_name, scene, picture) => {
    const { send, settle } = await open();
    await settle();
    const times = await changesIn(3, 100, (turn) => send(scene(turn)), picture);
    expect(times.length).toBeGreaterThan(4);
    expectAtMost(times, 3);
  });

  it("is at most three a second when the source is resized on every frame", async () => {
    const { send, settle } = await open();
    await settle();
    const times = await changesIn(3, FRAME_MS, (turn) => {
      Object.assign(dom.window, { innerWidth: 800 + (turn % 2) * 200 });
      send(live);
    }, () => seen.sizes);
    expectAtMost(times, 3);
  });

  it("follows a slow light fade frame by frame", async () => {
    const { send, settle } = await open();
    await settle({ ...live, lights: lit(1) });
    const times = await changesIn(1, 50, (turn) => send({ ...live, lights: lit(1 + turn * 0.005) }), () => seen.fill);
    expect(times.length).toBeGreaterThan(10);
  });

  it("hides at once and reappears at most three times a second", async () => {
    const { send, character, settle } = await open();
    await settle();
    send({ v: 1, visible: false });
    expect(character.hidden).toBe(true);
    const times = await changesIn(3, 100, (turn) => send(turn % 2 ? live : { v: 1, visible: false }), () => character.hidden);
    expect(times.length).toBeGreaterThan(4);
    expectAtMost(times, 6);
  });
});
