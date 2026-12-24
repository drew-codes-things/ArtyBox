import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { edgeFraming } from "../src/framing";
import { Room } from "../src/room";
import { keepHeadInFrame, shotFraming, type Figure } from "../src/shotframing";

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
    render(): void {}
    dispose(): void {}
  },
}));

const FIGURE: Figure = { footY: 0, hipsY: 0.85, headY: 1.35, topY: 1.63, headHalfWidth: 0.13, bodyHeight: 1.6 };
const LENS = { fov: 28, aspect: 1.25, topInset: 0.12 };

describe("the directed camera", () => {
  beforeEach(() => vi.stubGlobal("window", { innerWidth: 1000, innerHeight: 800, devicePixelRatio: 1, visualViewport: null }));
  afterEach(() => vi.unstubAllGlobals());

  const build = (reducedMotion = true): Room => {
    const room = new Room({ style: {} } as HTMLCanvasElement, reducedMotion, "starry");
    room.setSubject(FIGURE);
    room.setTopInset(LENS.topInset);
    return room;
  };

  it.each(["face", "full"] as const)("frames the %s shot and reports it on the full length control", (shot) => {
    const room = build();
    room.setShot(shot);
    room.render(0.1);
    const view = shotFraming(shot, FIGURE, LENS);
    expect(room.camera.position.z).toBeCloseTo(view.distance, 6);
    expect(room.camera.position.y).toBeCloseTo(view.lookY, 6);
    expect(room.mode()).toBe(shot === "full" ? "full" : "close");
  });

  it("keeps the head of a walked character in frame", () => {
    const room = build();
    room.setShot("face");
    const spot = { x: 0.45, z: 0.4 };
    room.setSpot(spot);
    room.render(0.1);
    const view = shotFraming("face", FIGURE, LENS);
    const home = { x: 0, y: view.lookY, z: view.distance, lookY: view.lookY };
    const expected = keepHeadInFrame(home, FIGURE, spot, LENS);
    expect(expected.x).not.toBeCloseTo(0, 2);
    expect(room.camera.position.x).toBeCloseTo(expected.x, 6);
    expect(room.camera.position.z).toBeCloseTo(expected.z, 6);
  });

  it("stands the character on the bottom edge", () => {
    const room = build();
    room.frame(1.35, 1.6, { bottom: 0, top: 1.63 });
    room.standOnTheEdge();
    room.render(0.1);
    const view = edgeFraming(0, 1.63, LENS.fov, LENS.aspect);
    expect(room.camera.position.y).toBeCloseTo(view.lookY, 6);
    expect(room.camera.position.z).toBeCloseTo(view.distance, 6);
  });

  it("glides to a directed shot more slowly than it follows the person", () => {
    const share = (directed: boolean): number => {
      const room = build(false);
      const from = room.camera.position.clone();
      if (directed) room.setShot("full");
      else room.setCameraMode("full");
      room.render(0.5);
      const moved = room.camera.position.distanceTo(from);
      for (let frame = 0; frame < 400; frame += 1) room.render(0.1);
      return moved / room.camera.position.distanceTo(from);
    };
    expect(share(true)).toBeCloseTo(1 - Math.exp(-1.4 * 0.5), 3);
    expect(share(false)).toBeCloseTo(1 - Math.exp(-3.5 * 0.5), 3);
  });
});
