export interface PointerSample {
  id: number;
  x: number;
  y: number;
  time: number;
  type: string;
  button: number;
}

export const TAP_MAX_MS = 600;
const MOUSE_SLOP_PIXELS = 6;
const FINGER_SLOP_PIXELS = 12;

export class TapTracker {
  private readonly starts = new Map<number, PointerSample>();
  private spoiled = false;

  down(sample: PointerSample): void {
    if (this.starts.size === 0) this.spoiled = sample.button !== 0;
    else this.spoiled = true;
    this.starts.set(sample.id, sample);
  }

  move(sample: PointerSample): void {
    const start = this.starts.get(sample.id);
    if (!start) return;
    const slop = start.type === "mouse" ? MOUSE_SLOP_PIXELS : FINGER_SLOP_PIXELS;
    if (Math.hypot(sample.x - start.x, sample.y - start.y) > slop) this.spoiled = true;
  }

  up(sample: PointerSample): { x: number; y: number } | null {
    this.move(sample);
    const start = this.starts.get(sample.id);
    if (!start) return null;
    this.starts.delete(sample.id);
    if (this.spoiled || sample.time - start.time > TAP_MAX_MS) return null;
    return { x: sample.x, y: sample.y };
  }

  cancel(id: number): void {
    if (this.starts.delete(id)) this.spoiled = true;
  }
}
