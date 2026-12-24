import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Room } from "../src/room";
import { hasVisiblePixels, takePicture } from "../src/photo";

const gl = vi.hoisted(() => ({ lost: false, clears: [] as [unknown, number][], renders: 0 }));

vi.mock("../src/renderedframe", () => import("./helpers/fake-frame"));

vi.mock("three", async (original) => ({
  ...(await original<typeof import("three")>()),
  WebGLRenderer: class {
    domElement: unknown;
    constructor(options: { canvas: unknown }) {
      this.domElement = options.canvas;
    }
    setPixelRatio(): void {}
    setSize(): void {}
    setViewport(): void {}
    setClearColor(color: unknown, alpha: number): void {
      gl.clears.push([color, alpha]);
    }
    getContext() {
      return { isContextLost: () => gl.lost };
    }
    render(): void {
      gl.renders += 1;
    }
    dispose(): void {}
  },
}));

let pixels: number[] | null;

beforeEach(() => {
  gl.lost = false;
  gl.clears.length = 0;
  gl.renders = 0;
  pixels = [0, 0, 0, 255];
  vi.stubGlobal("window", { devicePixelRatio: 1, innerWidth: 800, innerHeight: 600 });
  vi.stubGlobal("document", {
    createElement: () => {
      let copied = false;
      const context = {
        drawImage: () => void (copied = true),
        getImageData: () => ({ data: copied ? pixels : [0, 0, 0, 0] }),
      };
      return { width: 0, height: 0, getContext: () => (pixels ? context : null) };
    },
  });
});

afterEach(() => vi.unstubAllGlobals());

function room() {
  const canvas = { width: 1, height: 1, style: {} as Record<string, string>, toBlob: vi.fn((done: (blob: Blob) => void) => done(new Blob(["png"]))) };
  return { canvas, room: new Room(canvas as unknown as HTMLCanvasElement, false, "starry") };
}

function drawnPicture(view: Room): Promise<Blob> {
  const picture = view.snapshot();
  view.render(0);
  return picture;
}

describe("the picture taken from the view", () => {
  it("is drawn, checked and encoded", async () => {
    const { room: view, canvas } = room();
    await expect(drawnPicture(view)).resolves.toBeInstanceOf(Blob);
    expect(gl.renders).toBe(1);
    expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), "image/png");
  });

  it("is refused after the graphics context was lost", async () => {
    const { room: view, canvas } = room();
    gl.lost = true;
    await expect(drawnPicture(view)).rejects.toThrow("lost its graphics context");
    expect(canvas.toBlob).not.toHaveBeenCalled();
  });

  it("is refused when nothing in it can be seen", async () => {
    const { room: view, canvas } = room();
    pixels = [9, 9, 9, 0, 9, 9, 9, 0];
    await expect(drawnPicture(view)).rejects.toThrow("came out empty");
    expect(canvas.toBlob).not.toHaveBeenCalled();
  });

  it("is refused when it cannot be checked", async () => {
    pixels = null;
    await expect(drawnPicture(room().room)).rejects.toThrow("could not be checked");
  });

  it("is refused when the browser gives back no image", async () => {
    await expect(takePicture({ contextLost: () => false, pixels: () => [0, 0, 0, 1], encode: async () => null })).rejects.toThrow("returned no image");
  });

  it("counts a single visible pixel by its opacity alone", () => {
    expect(hasVisiblePixels([0, 0, 0, 0, 0, 0, 0, 1])).toBe(true);
    expect(hasVisiblePixels([255, 255, 255, 0])).toBe(false);
  });
});

describe("a picture asked for while a new look is held back", () => {
  it("waits for the newest look instead of drawing past the limit", async () => {
    const { room: view } = room();
    for (const look of [1, 2, 3]) view.render(0.1, true, look);
    const taken = vi.fn();
    void view.snapshot().then(taken);
    expect(view.render(0.1, true, 4)).toBe(false);
    await Promise.resolve();
    expect([gl.renders, taken.mock.calls.length]).toEqual([3, 0]);
    expect(view.render(1, true, 5)).toBe(true);
    await vi.waitFor(() => expect(taken).toHaveBeenCalledWith(expect.any(Blob)));
    expect(gl.renders).toBe(4);
  });

  it("is given up when photo mode is left first", async () => {
    const { room: view } = room();
    const picture = view.snapshot();
    view.dropPictures();
    view.render(0);
    await expect(picture).rejects.toThrow("closed before the picture was drawn");
  });
});

describe("photo backdrops", () => {
  it("are new looks, and only three of them are drawn in a second", () => {
    const { room: view } = room();
    const drawn: number[] = [];
    for (let frame = 0; frame < 180; frame += 1) {
      if (frame % 6 === 0) view.setPhotoBackdrop(frame % 12 === 0 ? "plain" : "clear", "#ffffff");
      if (view.render(1 / 60) && drawn.at(-1) !== gl.clears.length) drawn.push(gl.clears.length);
    }
    expect(drawn.length).toBeGreaterThan(5);
    expect(drawn.length).toBeLessThanOrEqual(9);
  });

  it("clears to the chosen colour, to nothing, or to the scene's colour", () => {
    const { room: view } = room();
    const scene = view.appliedBackground.clearColor;
    view.setPhotoBackdrop("plain", "#112233");
    expect(gl.clears.at(-1)).toEqual(["#112233", 1]);
    view.setPhotoBackdrop("clear", "#112233");
    expect(gl.clears.at(-1)).toEqual([scene, 0]);
    view.setPhotoBackdrop("scene", "#112233");
    expect(gl.clears.at(-1)).toEqual([scene, 1]);
  });

  it("hides the scenery for anything but the scene", () => {
    const { room: view } = room();
    const visible = () => view.scene.children.flatMap((group) => group.children).filter((child) => child.visible).length;
    const all = visible();
    view.setPhotoBackdrop("plain", "#112233");
    expect(visible()).toBeLessThan(all);
    view.setPhotoBackdrop("scene", "#112233");
    expect(visible()).toBe(all);
    view.setPhotoBackdrop("clear", "#112233");
    expect(visible()).toBeLessThan(all);
  });

  it("restores full opacity when the background changes", () => {
    const { room: view } = room();
    view.setPhotoBackdrop("clear", "#112233");
    view.setBackground("starry");
    expect(gl.clears.at(-1)![1]).toBe(1);
  });
});
