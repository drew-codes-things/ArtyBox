import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Room } from "../src/room";
import { canvas, paint, type Colour } from "./helpers/fake-frame";
import { flashesTooMuch } from "./helpers/flash-judge";

const next = vi.hoisted(() => ({ colour: [0, 0, 0] as Colour }));

vi.mock("../src/renderedframe", () => import("./helpers/fake-frame"));

vi.mock("three", async (original) => ({
  ...(await original<typeof import("three")>()),
  WebGLRenderer: class {
    readonly domElement: HTMLCanvasElement;
    constructor({ canvas: element }: { canvas: HTMLCanvasElement }) {
      this.domElement = element;
    }
    setPixelRatio(): void {}
    setClearColor(): void {}
    setSize(): void {
      canvas.pixels = paint(() => null);
    }
    render(): void {
      canvas.pixels = paint(() => next.colour);
    }
    dispose(): void {}
  },
}));

const RATE = 30;
const WHITE: Colour = [255, 255, 255];
const BLACK: Colour = [0, 0, 0];

beforeEach(() => {
  vi.stubGlobal("window", { innerWidth: 1920, innerHeight: 1440, devicePixelRatio: 1, visualViewport: null });
  next.colour = BLACK;
});
afterEach(() => vi.unstubAllGlobals());

const build = (): Room => new Room({ style: {} } as HTMLCanvasElement, false, "starry");

function play(room: Room, seconds: number, colourAt: (frame: number) => Colour, before = (): void => undefined) {
  const pictures: Uint8Array[] = [];
  const drawn: boolean[] = [];
  for (let frame = 0; frame < seconds * RATE; frame += 1) {
    before();
    next.colour = colourAt(frame);
    drawn.push(room.render(1 / RATE));
    pictures.push(canvas.pixels);
  }
  return { pictures, drawn };
}

const flicker = (frame: number): Colour => (frame % 2 === 0 ? WHITE : BLACK);

describe("what the room leaves on the canvas", () => {
  it("never flashes, whatever the scene draws", () => {
    const { pictures, drawn } = play(build(), 2, flicker);
    expect(flashesTooMuch(pictures, RATE)).toBe(false);
    expect(drawn).toContain(false);
  });

  it("never flashes while the window is resized on every frame", () => {
    const room = build();
    const { pictures } = play(room, 2, flicker, () => room.resize());
    expect(flashesTooMuch(pictures, RATE)).toBe(false);
  });

  it("moves a fifth of the way to a picture it holds back when that is safe", () => {
    const greys = [...Array.from({ length: 21 }, (_, frame) => (frame % 6 < 3 ? 0 : 255)), 90];
    const { pictures, drawn } = play(build(), greys.length / RATE, (frame) => [greys[frame]!, greys[frame]!, greys[frame]!]);
    expect(drawn.at(-1)).toBe(false);
    expect([pictures.at(-2)![0], pictures.at(-1)![0]]).toEqual([0, 18]);
  });

  it("draws every frame of a calm scene", () => {
    const { drawn } = play(build(), 2, (frame) => [frame, frame, frame]);
    expect(drawn).not.toContain(false);
  });

  it("takes a photo only of a picture that is shown", () => {
    const room = build();
    const { drawn } = play(room, 16 / RATE, flicker);
    expect(drawn.at(-1)).toBe(false);
    const encode = vi.fn();
    Object.assign(room, { pictureOnCanvas: encode });
    void room.snapshot();
    next.colour = BLACK;
    while (!room.render(1 / RATE)) expect(encode).not.toHaveBeenCalled();
    expect(encode).toHaveBeenCalledTimes(1);
  });
});
