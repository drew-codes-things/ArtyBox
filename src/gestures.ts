import { rotateByDrag, zoomByPinch, zoomByWheel, type OrbitState } from "./orbit";

interface Point {
  x: number;
  y: number;
}

interface PinchStart {
  distance: number;
  zoom: number;
}

const WHEEL_LINE_PIXELS = 16;
const WHEEL_PAGE_PIXELS = 400;
const DOM_DELTA_LINE = 1;
const DOM_DELTA_PAGE = 2;
const PINCH_POINTERS = 2;

function distanceBetween(first: Point, second: Point): number {
  return Math.hypot(first.x - second.x, first.y - second.y);
}

export function wheelPixels(deltaY: number, deltaMode: number): number {
  if (deltaMode === DOM_DELTA_LINE) return deltaY * WHEEL_LINE_PIXELS;
  if (deltaMode === DOM_DELTA_PAGE) return deltaY * WHEEL_PAGE_PIXELS;
  return deltaY;
}

export class GestureTracker {
  private readonly pointers = new Map<number, Point>();
  private pinchStart: PinchStart | null = null;

  constructor(
    private readonly read: () => OrbitState,
    private readonly viewHeight: () => number,
  ) {}

  get active(): boolean {
    return this.pointers.size > 0;
  }

  down(id: number, x: number, y: number): void {
    this.pointers.set(id, { x, y });
    this.pinchStart = this.pointers.size === PINCH_POINTERS ? this.startPinch() : null;
  }

  move(id: number, x: number, y: number): OrbitState | null {
    const previous = this.pointers.get(id);
    if (!previous) return null;
    this.pointers.set(id, { x, y });
    if (this.pointers.size === PINCH_POINTERS) return this.pinch();
    if (this.pointers.size !== 1) return null;
    return rotateByDrag(this.read(), x - previous.x, y - previous.y, this.viewHeight());
  }

  up(id: number): void {
    this.pointers.delete(id);
    this.pinchStart = this.pointers.size === PINCH_POINTERS ? this.startPinch() : null;
  }

  wheel(deltaY: number, deltaMode: number): OrbitState {
    return zoomByWheel(this.read(), wheelPixels(deltaY, deltaMode));
  }

  private points(): Point[] {
    return [...this.pointers.values()];
  }

  private startPinch(): PinchStart {
    const [first, second] = this.points();
    return { distance: distanceBetween(first, second), zoom: this.read().zoom };
  }

  private pinch(): OrbitState | null {
    if (!this.pinchStart) return null;
    const [first, second] = this.points();
    return zoomByPinch(this.read(), this.pinchStart.zoom, this.pinchStart.distance, distanceBetween(first, second));
  }
}
