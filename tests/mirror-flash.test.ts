import type * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BONE_NAMES } from "../src/mirror/message";
import { DEFAULT_SETTINGS } from "../src/mirror/settings";
import { installFakeDom } from "./helpers/fake-dom";
import type { Colour } from "./helpers/fake-frame";
import { flashesTooMuch, measure } from "./helpers/flash-judge";

const stage = vi.hoisted(() => ({ turned: 0, items: 0, isStriped: false }));

vi.mock("../src/renderedframe", () => import("./helpers/fake-frame"));
vi.mock("../src/mirror/captionink", () => import("./helpers/fake-ink"));

vi.mock("three", async (original) => ({
  ...(await original<typeof import("three")>()),
  WebGLRenderer: class {
    setSize(): void {
      canvas.pixels = paint(() => null);
    }
    render(scene: THREE.Scene): void {
      canvas.pixels = paint(pictureOf(scene));
    }
  },
}));

vi.mock("../src/avatar", async () => {
  const { Group, Quaternion } = await vi.importActual<typeof import("three")>("three");
  return {
    Avatar: class {
      root = new Group();
      vrm: unknown = null;
      modelGeneration = 0;
      reserveLoad = () => 1;
      loadFromFile = async () => {
        const bones = new Map(BONE_NAMES.map((name) => [name, new Group()]));
        const upright = new Quaternion();
        this.vrm = {
          humanoid: { getNormalizedBoneNode: (name: string) => bones.get(name) },
          scene: new Group(),
          update: () => {
            stage.turned = [...bones.values()].reduce((sum, { quaternion }) => sum + Math.sign(quaternion.z) * quaternion.angleTo(upright), 0);
          },
        };
        return true;
      };
      headHeight = () => 1.4;
      bodyHeight = () => 1.6;
      verticalExtent = () => ({ bottom: 0, top: 1.7 });
      applyVisibilityRules = () => undefined;
      loadItemScene = async () => new Group();
      attachItem = () => {
        stage.items += 1;
        return true;
      };
      detachItem = () => undefined;
      dispose(): void {}
    },
  };
});

class FakeEventSource extends EventTarget {
  static readonly CLOSED = 2;
  static latest: FakeEventSource;
  readyState = 1;
  onmessage: ((event: { data: string }) => void) | null = null;
  constructor() {
    super();
    FakeEventSource.latest = this;
  }
  close(): void {}
}

const RATE = 30;
const FRAME_MS = 1000 / RATE;
const COLUMNS_PER_RADIAN = 25;
const STRIPE_COLUMNS = 9;
const ITEM_GAP_MS = 62;
const WHITE: Colour = [255, 255, 255];
const BLACK: Colour = [0, 0, 0];
const DARK = { color: BLACK, intensity: 0, position: [0, 0, 1] };
const live = { v: 1, visible: true, model: "m-1", rules: null, items: [], bones: {}, hips: [0, 0, 0], expressions: {}, waving: false, caption: "", settings: DEFAULT_SETTINGS, lights: { fill: DARK, key: DARK, rim: DARK } };

let dom: ReturnType<typeof installFakeDom>;
let canvas: (typeof import("./helpers/fake-frame"))["canvas"];
let paint: (typeof import("./helpers/fake-frame"))["paint"];

function screenValue(light: number): number {
  const seen = Math.min(1, Math.max(0, light));
  return Math.round(255 * (seen <= 0.0031308 ? seen * 12.92 : 1.055 * seen ** (1 / 2.4) - 0.055));
}

function litColour(scene: THREE.Scene): Colour {
  const lights = scene.children.filter((child): child is THREE.Light => ["fill", "key"].includes(child.userData.role as string));
  const channel = (name: "r" | "g" | "b"): number => screenValue(lights.reduce((sum, { color, intensity }) => sum + color[name] * intensity, 0) / Math.PI);
  return [channel("r"), channel("g"), channel("b")];
}

function pictureOf(scene: THREE.Scene): (column: number) => Colour {
  if (stage.items > 0) return () => (stage.items % 2 === 0 ? BLACK : WHITE);
  if (!stage.isStriped) return () => litColour(scene);
  const shift = stage.turned * COLUMNS_PER_RADIAN;
  return (column) => (Math.floor((column + shift) / STRIPE_COLUMNS) % 2 === 0 ? WHITE : BLACK);
}

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  dom = installFakeDom();
  Object.assign(stage, { turned: 0, items: 0, isStriped: false });
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal("requestAnimationFrame", (callback: (now: number) => void) => setTimeout(() => callback(performance.now()), FRAME_MS));
  vi.stubGlobal("cancelAnimationFrame", (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle));
  vi.stubGlobal("fetch", async () => new Response("model"));
  ({ canvas, paint } = (await import("../src/renderedframe")) as unknown as typeof import("./helpers/fake-frame"));
  canvas.pixels = paint(() => null);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function open(first: object = {}) {
  await import("../src/mirror/view");
  const { CaptionInk } = await import("./helpers/fake-ink");
  const [character, caption] = ["character", "caption"].map(dom.element);
  const ink = new CaptionInk(caption!);
  const send = (change: object): void => FakeEventSource.latest.onmessage!({ data: JSON.stringify({ ...live, ...change }) });
  const screen = (): Uint8Array => ink.over(character!.hidden ? paint(() => null) : canvas.pixels.slice());
  const record = async (frames: number, sceneAt: (frame: number) => object): Promise<Uint8Array[]> => {
    const pictures: Uint8Array[] = [];
    for (let frame = 0; frame < frames; frame += 1) {
      send(sceneAt(frame));
      await vi.advanceTimersByTimeAsync(FRAME_MS);
      pictures.push(screen());
    }
    return pictures;
  };
  await record(RATE * 1.5, () => first);
  return { character: character!, caption: caption!, screen, record };
}

const light = (color: Colour | [number, number, number], intensity: number, position = [0, 0, 1]) => ({ color, intensity, position });
const turn = (angle: number) => [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)];
const trunk = ["hips", "spine", "chest", "upperChest", "neck", "head"];
const turned = (names: string[], angle: number) => ({ bones: Object.fromEntries(names.map((name) => [name, turn(angle)])) });
const CANCELLING: [number, number, number] = [0, 10, -99.06];
const BLOCK_LINES = `${"\u2588".repeat(59)}\n${"\n".repeat(20)}`.repeat(200);
const captionAt = (frame: number): string => BLOCK_LINES.slice(frame * 20, frame * 20 + 600);

describe("what the stream page puts on the screen", () => {
  it.each([
    ["light between red and magenta", { fill: light([1, 0, 0], 3) }, { fill: light([1, 0, 1], 3) }],
    ["light between a pure and a mixed dim red", { fill: light([0.35, 0, 0], 3) }, { fill: light([0.35, 0.13, 0], 3) }],
    ["light whose colours cancel out in the sum", { key: light(CANCELLING, 1), fill: light(CANCELLING, 1) }, { key: DARK, fill: DARK }],
    ["a key light without a direction", { key: light([1, 1, 1], 6, [0, 0, 0]) }, { key: light([1, 1, 1], 0, [0, 0, 0]) }],
  ])("does not flash with %s", async (_name, one, other) => {
    const { record } = await open({ lights: { ...live.lights, ...one } });
    const pictures = await record(RATE * 2, (frame) => ({ lights: { ...live.lights, ...(frame % 2 === 0 ? other : one) } }));
    expect(flashesTooMuch(pictures, RATE)).toBe(false);
  });

  it.each([
    ["six joints of the trunk", trunk, 0.07],
    ["one upper arm", ["leftUpperArm"], 0.195],
  ])("does not flash when small turns of %s add up", async (_name, names, angle) => {
    stage.isStriped = true;
    const { record } = await open(turned(names, angle));
    const pictures = await record(RATE * 2, (frame) => turned(names, frame % 2 === 0 ? -angle : angle));
    expect(flashesTooMuch(pictures, RATE)).toBe(false);
  });

  it("does not flash with a long caption of solid and empty lines that runs by", async () => {
    const { record } = await open({ caption: captionAt(0) });
    const pictures = await record(RATE * 2, (frame) => ({ caption: captionAt(frame + 1) }));
    expect(flashesTooMuch(pictures, RATE)).toBe(false);
  });

  it("does not flash when sixteen items that fill the view arrive one by one", async () => {
    const { record } = await open();
    vi.stubGlobal("fetch", async (url: string) => {
      await new Promise((resolve) => setTimeout(resolve, ITEM_GAP_MS * Number(url.split("-").at(-1))));
      return new Response("item");
    });
    const items = Array.from({ length: 16 }, (_, index) => ({ asset: `item-${index}`, attach: { bone: "head", position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 } }));
    const pictures = await record(RATE * 2, () => ({ items }));
    expect(stage.items).toBe(16);
    expect(flashesTooMuch(pictures, RATE)).toBe(false);
  });
});

describe("a frame that is held back on the stream page", () => {
  const lit = (isBright: boolean) => ({ lights: { ...live.lights, fill: light(isBright ? [1, 0, 0] : [1, 0, 1], 3) } });

  it("leaves the last safe character, caption and place on the screen", async () => {
    const { record, screen, character, caption } = await open({ ...lit(true), caption: "Hello" });
    const settings = { ...DEFAULT_SETTINGS, size: 50, captionPlace: "top" };
    await record(8, (frame) => lit(frame % 2 === 1));
    const before = [character.style.width, caption.textContent, caption.dataset.place];
    const picture = screen();
    const wasHeld = await record(2, (frame) => ({ ...lit(frame % 2 === 1), caption: "Something else", settings }));
    expect(wasHeld.every((shown) => Buffer.from(shown).equals(picture))).toBe(true);
    expect([character.style.width, caption.textContent, caption.dataset.place]).toEqual(before);
  });

  it("gives way to the newest one within a second", async () => {
    const { record, caption, screen } = await open(lit(true));
    await record(20, (frame) => lit(frame % 2 === 1));
    await record(RATE + 1, () => ({ ...lit(true), caption: "Bye" }));
    expect(caption.textContent).toBe("Bye");
    expect([...screen().slice(0, 4)]).toEqual([screenValue(3 / Math.PI), 0, 0, 255]);
  });

  it("does not bring a hidden character back when that would be one flash too many", async () => {
    const { record, character } = await open(lit(true));
    await record(6, (frame) => lit(frame % 2 === 1));
    await record(1, () => ({ visible: false }));
    await record(2, () => lit(true));
    expect(character.hidden).toBe(true);
    await record(RATE + 1, () => lit(true));
    expect(character.hidden).toBe(false);
  });

  it("stays away while a character that comes and goes would flash", async () => {
    const { record, character } = await open(lit(true));
    const pictures = await record(RATE * 2, (frame) => ({ ...lit(true), visible: frame % 4 < 2 }));
    const fullFlashes = Math.max(...measure(pictures, RATE).map(({ area }) => area));
    expect(fullFlashes).toBeLessThanOrEqual(3);
    await record(RATE + 1, () => lit(true));
    expect(character.hidden).toBe(false);
  });
});
