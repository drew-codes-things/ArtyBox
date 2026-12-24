import { CHANNELS_PER_POINT, SAMPLE_GRID } from "../flashguard";

const DOTS_PER_POINT = 4;
const WIDTH = SAMPLE_GRID.columns * DOTS_PER_POINT;
const HEIGHT = SAMPLE_GRID.rows * DOTS_PER_POINT;
const OPAQUE = 255;
const POINT_COUNT = SAMPLE_GRID.columns * SAMPLE_GRID.rows;

export class CaptionInk {
  private readonly points = new Uint8Array(POINT_COUNT * CHANNELS_PER_POINT);
  private pen: CanvasRenderingContext2D | null = null;
  private drawnFor = "";

  constructor(private readonly caption: HTMLElement) {}

  over(under: Uint8Array): Uint8Array {
    if (this.caption.hidden) return under;
    this.redraw();
    const { points } = this;
    for (let at = 0; at < points.length; at += CHANNELS_PER_POINT) {
      const uncovered = 1 - points[at + CHANNELS_PER_POINT - 1]! / OPAQUE;
      for (let channel = at; channel < at + CHANNELS_PER_POINT; channel += 1) under[channel] = Math.min(OPAQUE, points[channel]! + Math.round(under[channel]! * uncovered));
    }
    return under;
  }

  private redraw(): void {
    const { caption } = this;
    const key = JSON.stringify([caption.textContent, caption.dataset.place, caption.style.getPropertyValue("--caption-scale"), window.innerWidth, window.innerHeight]);
    if (key === this.drawnFor) return;
    this.drawnFor = key;
    this.pen ??= this.newPen();
    this.pen.resetTransform();
    this.pen.clearRect(0, 0, WIDTH, HEIGHT);
    this.pen.scale(WIDTH / window.innerWidth, HEIGHT / window.innerHeight);
    this.pen.save();
    this.drawCaption(this.pen);
    this.pen.restore();
    this.pickPoints(this.pen.getImageData(0, 0, WIDTH, HEIGHT).data);
  }

  private newPen(): CanvasRenderingContext2D {
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const pen = canvas.getContext("2d", { willReadFrequently: true });
    if (!pen) throw new Error("the caption could not be checked for flashes: no 2D canvas");
    return pen;
  }

  private drawCaption(pen: CanvasRenderingContext2D): void {
    const box = this.caption.getBoundingClientRect();
    const style = getComputedStyle(this.caption);
    pen.beginPath();
    pen.rect(box.left, box.top, box.width, box.height);
    pen.clip();
    pen.fillStyle = style.backgroundColor;
    pen.fillRect(box.left, box.top, box.width, box.height);
    pen.fillStyle = style.color;
    pen.font = `${style.fontSize} ${style.fontFamily}`;
    this.drawLetters(pen, box);
  }

  private drawLetters(pen: CanvasRenderingContext2D, box: DOMRect): void {
    const text = this.caption.firstChild;
    if (!text) return;
    const rise = pen.measureText("x").fontBoundingBoxAscent;
    const range = document.createRange();
    let end = text.textContent!.length;
    for (const letter of [...text.textContent!].reverse()) {
      const start = end - letter.length;
      range.setStart(text, start);
      range.setEnd(text, end);
      end = start;
      const place = range.getBoundingClientRect();
      if (place.height > 0 && place.bottom < box.top) return;
      if (letter.trim() !== "") pen.fillText(letter, place.left, place.top + rise);
    }
  }

  private pickPoints(dots: Uint8ClampedArray): void {
    for (let point = 0; point < POINT_COUNT; point += 1) {
      const column = (point % SAMPLE_GRID.columns) * DOTS_PER_POINT + (point % DOTS_PER_POINT);
      const row = Math.floor(point / SAMPLE_GRID.columns) * DOTS_PER_POINT + (Math.floor(point / DOTS_PER_POINT) % DOTS_PER_POINT);
      const from = (row * WIDTH + column) * CHANNELS_PER_POINT;
      const opacity = dots[from + CHANNELS_PER_POINT - 1]!;
      const to = point * CHANNELS_PER_POINT;
      for (let channel = 0; channel < CHANNELS_PER_POINT - 1; channel += 1) this.points[to + channel] = Math.round((dots[from + channel]! * opacity) / OPAQUE);
      this.points[to + CHANNELS_PER_POINT - 1] = opacity;
    }
  }
}
