import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Room } from "../src/room";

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

function keyLight(room: Room): number {
  let intensity = 0;
  room.scene.traverse((object) => {
    if (object.userData.role === "key") intensity = (object as THREE.Light).intensity;
  });
  return intensity;
}

function weatherCount(room: Room): number {
  return room.scene.children.filter((child) => child.name === "scenery").length;
}

function render(room: Room, seconds: number): void {
  for (let elapsed = 0; elapsed < seconds; elapsed += 0.05) room.render(0.05);
}

describe("room scenery", () => {
  beforeEach(() => vi.stubGlobal("window", { innerWidth: 1000, innerHeight: 800, devicePixelRatio: 1, visualViewport: null }));
  afterEach(() => vi.unstubAllGlobals());

  const build = (): Room => new Room({ style: {} } as HTMLCanvasElement, false, "starry");

  it("follows the mood once set to automatic", () => {
    const room = build();
    room.setMood("sad");
    render(room, 3);
    expect(weatherCount(room)).toBe(0);
    room.setScenery("auto");
    render(room, 3);
    expect(weatherCount(room)).toBe(1);
    room.dispose();
    expect(weatherCount(room)).toBe(0);
  });

  it("keeps the weather across a background switch and restores the new lights when turned off", () => {
    const room = build();
    const clean = keyLight(room);
    room.setScenery("rain");
    render(room, 3);
    room.setBackground("cosy");
    render(room, 3);
    expect(weatherCount(room)).toBe(1);
    expect(keyLight(room)).toBeLessThan(clean);
    room.setScenery("off");
    render(room, 3);
    expect(keyLight(room)).toBe(clean);
    expect(weatherCount(room)).toBe(0);
  });

  function weatherShown(room: Room): boolean[] {
    return room.scene.children.filter((child) => child.name === "scenery").map((child) => child.visible);
  }

  it.each(["plain", "clear"] as const)("keeps falling weather out of a %s photo backdrop, then shows it again", (backdrop) => {
    const room = build();
    room.setScenery("snow");
    render(room, 3);
    room.setPhotoBackdrop(backdrop, "#112233");
    expect(weatherShown(room)).toEqual([false]);
    room.setScenery("rain");
    render(room, 3);
    expect(weatherShown(room)).toEqual([false]);
    room.setPhotoBackdrop("scene", "#112233");
    expect(weatherShown(room)).toEqual([true]);
  });
});
