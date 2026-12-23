import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BackgroundId } from "../src/backgrounds";
import { Room } from "../src/room";

const log = vi.hoisted(() => [] as ("size" | "draw")[]);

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
    setSize(): void {
      log.push("size");
    }
    render(): void {
      log.push("draw");
    }
    dispose(): void {}
  },
}));

const FRAME = 1 / 60;
const SCENES: BackgroundId[] = ["beach", "starry"];

const build = (): Room => new Room({ style: {} } as HTMLCanvasElement, false, "starry");

function drawnChanges(frames: number, step: (room: Room, frame: number) => number, realSeconds = FRAME): number[] {
  const room = build();
  const changed: number[] = [];
  let shown: string | null = null;
  for (let frame = 0; frame < frames; frame += 1) {
    const look = step(room, frame);
    const drawn = room.render(Math.min(0.1, realSeconds), true, look, realSeconds);
    const picture = `${room.appliedBackground.id}:${look}`;
    if (drawn && picture !== shown) {
      changed.push(frame * realSeconds);
      shown = picture;
    }
  }
  return changed;
}

function expectAtMostThreeASecond(times: number[]): void {
  for (let index = 3; index < times.length; index += 1) expect(times[index]! - times[index - 3]!).toBeGreaterThanOrEqual(1 - 1e-9);
}

const switchScene = (room: Room, frame: number): void => {
  if (frame % 6 === 0) room.setBackground(SCENES[(frame / 6) % 2]!);
};

describe("what the room draws", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { innerWidth: 1000, innerHeight: 800, devicePixelRatio: 1, visualViewport: null });
    log.length = 0;
  });
  afterEach(() => vi.unstubAllGlobals());

  it("holds back a background switched ten times a second", () => {
    const times = drawnChanges(360, (room, frame) => {
      switchScene(room, frame);
      return 0;
    });
    expect(times.length).toBeGreaterThan(8);
    expectAtMostThreeASecond(times);
  });

  it("holds back a character look changed ten times a second", () => {
    const times = drawnChanges(360, (_room, frame) => Math.floor(frame / 6));
    expect(times.length).toBeGreaterThan(8);
    expectAtMostThreeASecond(times);
  });

  it("holds looks back while the window is resized on every frame", () => {
    const times = drawnChanges(360, (room, frame) => {
      switchScene(room, frame);
      room.resize();
      return 0;
    });
    expect(times.length).toBeGreaterThan(8);
    expectAtMostThreeASecond(times);
  });

  it("clears the canvas only right before drawing on it", () => {
    drawnChanges(360, (room, frame) => {
      switchScene(room, frame);
      room.resize();
      return 0;
    });
    expect(log).toContain("size");
    log.forEach((entry, index) => {
      if (entry === "size") expect(log[index + 1]).toBe("draw");
    });
  });

  it("sizes the canvas once for one resize", () => {
    const room = build();
    room.render(FRAME);
    room.resize();
    room.render(FRAME);
    room.render(FRAME);
    expect(log).toEqual(["size", "draw", "size", "draw", "draw"]);
  });

  it.each([2, 5])("never holds a picture much over a second at %i frames a second", (rate) => {
    const times = drawnChanges(rate * 20, (_room, frame) => frame, 1 / rate);
    const waits = times.slice(1).map((time, index) => time - times[index]!);
    expect(Math.max(...waits)).toBeLessThanOrEqual(1 + 1e-9);
  });

  it("spends nothing on a frame that is not drawn", () => {
    const room = build();
    for (const look of [1, 2, 3, 4]) expect(room.render(FRAME, false, look)).toBe(false);
    for (const look of [5, 6, 7]) expect(room.render(FRAME, true, look)).toBe(true);
  });

  it("keeps drawing every frame in the room view, but tells the page to hold its own parts back", () => {
    const room = build();
    room.enterPassthrough();
    log.length = 0;
    expect([1, 2, 3, 4].map((look) => room.render(FRAME, true, look))).toEqual([true, true, true, false]);
    expect(log).toEqual(["draw", "draw", "draw", "draw"]);
    expect(room.render(1, true, 5)).toBe(true);
  });
});
