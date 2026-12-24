import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../src/mirror/settings";
import { giveRoomOnABusyMachine } from "./helpers/busy-machine";
import { installFakeDom } from "./helpers/fake-dom";

giveRoomOnABusyMachine();

const seen = vi.hoisted(() => ({ sizes: 0, fill: 0, camera: 0, rules: [] as unknown[], lights: "", pose: "", items: "", loads: 0 }));

vi.mock("../src/renderedframe", () => import("./helpers/fake-frame"));
vi.mock("../src/mirror/captionink", () => import("./helpers/fake-ink"));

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
      const lights = scene.children.filter((child): child is THREE.Light => child.userData.role !== undefined);
      seen.lights = JSON.stringify(lights.map(({ color, intensity, position }) => [color.toArray(), intensity, position.toArray()]));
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
        seen.loads += 1;
        const hips = new Group();
        const face: Record<string, number> = {};
        const notePose = () => void (seen.pose = JSON.stringify([hips.position.toArray(), hips.quaternion.toArray(), Object.entries(face).filter(([, value]) => value > 0)]));
        this.vrm = {
          humanoid: { getNormalizedBoneNode: (name: string) => (name === "hips" ? hips : null) },
          expressionManager: { setValue: (name: string, value: number) => void (face[name] = value) },
          scene: new Group(),
          update: notePose,
        };
        return true;
      };
      headHeight = () => 1.4;
      bodyHeight = () => 1.6;
      verticalExtent = () => ({ bottom: 0, top: 1.7 });
      applyVisibilityRules = (rules: unknown) => void seen.rules.push(rules);
      loadItemScene = async () => new Group();
      attachItem = (id: string) => {
        seen.items += `+${id}`;
        return true;
      };
      detachItem = (id: string) => void (seen.items += `-${id}`);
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
const key = (color: number, intensity: number) => ({ key: { color: [color, color, color], intensity, position: [0, 0, 1] } });
const item = { asset: "hat-1", attach: { bone: "head", position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 } };
const captioned = (settings: object) => ({ ...live, settings: { ...DEFAULT_SETTINGS, ...settings } });
const captionShown = () => {
  const caption = dom.element("caption");
  return JSON.stringify([caption.hidden, caption.textContent, caption.dataset]);
};
const FRAME_MS = 16;

let dom: ReturnType<typeof installFakeDom>;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  dom = installFakeDom();
  Object.assign(seen, { sizes: 0, fill: 0, camera: 0, rules: [], lights: "", pose: "", items: "", loads: 0 });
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
    ["light of a strong colour", (turn: number) => ({ ...live, lights: key(100, turn % 2 ? 0.019 : 0) }), () => seen.lights],
    ["light a third brighter", (turn: number) => ({ ...live, lights: key(1, turn % 2 ? 1.6 : 1.2) }), () => seen.lights],
    ["hips", (turn: number) => ({ ...live, hips: [turn % 2 ? 50 : 0, 0, 0] }), () => seen.pose],
    ["turn of the body", (turn: number) => ({ ...live, bones: { hips: turn % 2 ? [0, 1, 0, 0] : [0, 0, 0, 1] } }), () => seen.pose],
    ["face", (turn: number) => ({ ...live, expressions: { happy: turn % 2 } }), () => seen.pose],
    ["caption text", (turn: number) => ({ ...live, caption: turn % 2 ? "Hello" : "Something else" }), captionShown],
    ["caption coming and going", (turn: number) => ({ ...live, caption: turn % 2 ? "Hello" : "" }), captionShown],
    ["caption switch", (turn: number) => captioned({ captions: turn % 2 === 0 }), captionShown],
    ["caption place", (turn: number) => captioned({ captionPlace: turn % 2 ? "top" : "bottom" }), captionShown],
    ["items", (turn: number) => ({ ...live, items: turn % 2 ? [item] : [] }), () => seen.items.split("-").length],
    ["character", (turn: number) => ({ ...live, model: `m-${turn % 2}` }), () => seen.loads],
  ])("is at most three a second for the %s", async (_name, scene, picture) => {
    const { send, settle } = await open();
    await settle();
    const times = await changesIn(3, 100, (turn) => send(scene(turn)), picture);
    expect(times.length).toBeGreaterThan(4);
    expectAtMost(times, 3);
  });

  it("is at most three a second for everything together", async () => {
    const { send, settle } = await open();
    await settle();
    const steps = [
      (turn: number) => ({ rules: rules(`part-${turn}`) }),
      (turn: number) => ({ hips: [turn, 0, 0] }),
      (turn: number) => ({ caption: `Sentence ${turn}` }),
      (turn: number) => ({ lights: key(1, turn % 8 < 4 ? 3 : 0) }),
    ];
    let scene: object = live;
    const times = await changesIn(3, 50, (turn) => {
      scene = { ...scene, ...steps[turn % steps.length]!(turn) };
      send(scene);
    }, () => [JSON.stringify(seen.rules.at(-1)), seen.pose, captionShown(), seen.lights].join());
    expect(times.length).toBeGreaterThan(4);
    expectAtMost(times, 3);
  });

  it("shows the outfit, the pose, the light and the caption that came last", async () => {
    const { send, settle } = await open();
    await settle();
    for (let turn = 0; turn < 9; turn += 1) {
      send({ ...live, rules: rules(`part-${turn}`), hips: [turn, 0, 0], caption: `Sentence ${turn}`, lights: key(1, turn) });
      await vi.advanceTimersByTimeAsync(50);
    }
    await vi.advanceTimersByTimeAsync(1000);
    expect(seen.rules.at(-1)).toEqual(rules("part-8"));
    expect(seen.pose).toContain("[8,0,0]");
    expect(captionShown()).toContain("Sentence 8");
    expect(seen.lights).toContain("[[1,1,1],8,[0,0,1]]");
  });

  it("follows a moving body and a spoken caption while an outfit waits", async () => {
    const { send, settle } = await open();
    await settle();
    const times = await changesIn(1, 48, (turn) => send({ ...live, rules: rules(`part-${turn}`), hips: [turn * 0.01, 0, 0], caption: `Hello${" you".repeat(turn)}` }), () => seen.pose + captionShown());
    expect(times.length).toBeGreaterThan(15);
  });

  it("allows a movement only the time since the last one it showed", async () => {
    const { send, settle } = await open();
    await settle();
    const times = await changesIn(2, FRAME_MS, (turn) => send({ ...live, hips: [(turn % 2) * 0.03, 0, 0] }), () => seen.pose);
    expect(times.length).toBeGreaterThan(4);
    expect(times.length).toBeLessThan(45);
  });

  it("starts that time again with a new look", async () => {
    const { send, settle } = await open();
    await settle();
    const poses: string[] = [];
    for (const place of [1, 2, 3, 3.03]) {
      send({ ...live, hips: [place, 0, 0] });
      await vi.advanceTimersByTimeAsync(FRAME_MS);
      poses.push(seen.pose);
    }
    expect(poses.map((pose) => JSON.parse(pose)[0][0])).toEqual([1, 2, 3, 3]);
  });

  it("follows a slow turn of a joint that every other scene leaves out", async () => {
    const { send, settle } = await open();
    const bent = (angle: number) => ({ ...live, bones: { hips: [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)] } });
    await settle(bent(0));
    const times = await changesIn(1, 50, (turn) => send(turn % 2 ? bent(turn * 0.01) : live), () => seen.pose);
    expect(times.length).toBeGreaterThan(7);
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
