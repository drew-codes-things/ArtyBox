import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHANNELS_PER_POINT, SAMPLE_GRID } from "../src/flashguard";
import { CaptionInk } from "../src/mirror/captionink";

const WINDOW = { innerWidth: 640, innerHeight: 480 };
const BOX = { left: 0, top: 240, width: 640, height: 240 };
const PAPER = [12, 14, 32, 255];
const SCENE = [200, 100, 50, 255];

class FakePen {
  fillStyle = "";
  font = "";
  readonly written: string[] = [];
  private scaled = { x: 1, y: 1 };
  private readonly pixels: Uint8ClampedArray;

  constructor(private readonly width: number, height: number) {
    this.pixels = new Uint8ClampedArray(width * height * CHANNELS_PER_POINT);
  }

  resetTransform(): void {}
  clearRect(): void {
    this.pixels.fill(0);
  }
  scale(x: number, y: number): void {
    this.scaled = { x, y };
  }
  save(): void {}
  restore(): void {}
  beginPath(): void {}
  rect(): void {}
  clip(): void {}
  measureText = () => ({ fontBoundingBoxAscent: 10 });
  fillText(letter: string): void {
    this.written.push(letter);
  }
  fillRect(left: number, top: number, width: number, height: number): void {
    const colour = this.fillStyle.split(",").map(Number);
    for (let y = Math.round(top * this.scaled.y); y < Math.round((top + height) * this.scaled.y); y += 1) {
      for (let x = Math.round(left * this.scaled.x); x < Math.round((left + width) * this.scaled.x); x += 1) this.pixels.set(colour, (y * this.width + x) * CHANNELS_PER_POINT);
    }
  }
  getImageData = () => ({ data: this.pixels });
}

let pen: FakePen;

beforeEach(() => {
  vi.stubGlobal("window", WINDOW);
  vi.stubGlobal("getComputedStyle", () => ({ backgroundColor: PAPER.join(), color: "255,255,255,255", fontSize: "20px", fontFamily: "serif" }));
  vi.stubGlobal("document", {
    createElement: () => {
      const canvas = { width: 0, height: 0, getContext: () => (pen = new FakePen(canvas.width, canvas.height)) };
      return canvas;
    },
    createRange: () => ({ setStart: () => undefined, setEnd: () => undefined, getBoundingClientRect: () => BOX }),
  });
});
afterEach(() => vi.unstubAllGlobals());

const newCaption = (hidden: boolean) => ({ hidden, textContent: "Hi", firstChild: { textContent: "Hi" }, dataset: { place: "bottom" }, style: { getPropertyValue: () => "1" }, getBoundingClientRect: () => BOX }) as unknown as HTMLElement;
const scene = (): Uint8Array => Uint8Array.from({ length: SAMPLE_GRID.columns * SAMPLE_GRID.rows * CHANNELS_PER_POINT }, (_, at) => SCENE[at % CHANNELS_PER_POINT]!);

describe("the caption in the picture that is checked", () => {
  it("covers the points under it and leaves the others", () => {
    const points = new CaptionInk(newCaption(false)).over(scene());
    const half = points.length / 2;
    const isAll = (part: Uint8Array, colour: readonly number[]): boolean => part.every((value, at) => value === colour[at % CHANNELS_PER_POINT]);
    expect(isAll(points.subarray(0, half), SCENE)).toBe(true);
    expect(isAll(points.subarray(half), PAPER)).toBe(true);
    expect(pen.written.sort()).toEqual(["H", "i"]);
  });

  it("changes nothing while it is hidden", () => {
    expect(new CaptionInk(newCaption(true)).over(scene())).toEqual(scene());
  });
});
