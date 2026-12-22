export type TouchArea = "head" | "arm" | "body";
export type TouchSide = "left" | "right" | null;

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface BodyShape {
  area: TouchArea;
  side: TouchSide;
  from: ScreenPoint;
  to: ScreenPoint;
  radius: number;
}

export interface Touched {
  area: TouchArea;
  side: TouchSide;
}

const AREA_PRIORITY: readonly TouchArea[] = ["head", "arm", "body"];

function distanceToSegment(point: ScreenPoint, from: ScreenPoint, to: ScreenPoint): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const lengthSquared = dx * dx + dy * dy;
  const along = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - from.x) * dx + (point.y - from.y) * dy) / lengthSquared));
  return Math.hypot(point.x - from.x - along * dx, point.y - from.y - along * dy);
}

export function areaAt(point: ScreenPoint, shapes: readonly BodyShape[]): Touched | null {
  for (const area of AREA_PRIORITY) {
    let best: { shape: BodyShape; reach: number } | null = null;
    for (const shape of shapes) {
      if (shape.area !== area || shape.radius <= 0) continue;
      const reach = distanceToSegment(point, shape.from, shape.to) / shape.radius;
      if (reach <= 1 && (!best || reach < best.reach)) best = { shape, reach };
    }
    if (best) return { area, side: best.shape.side };
  }
  return null;
}
