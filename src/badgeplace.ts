export interface HeadOnScreen {
  x: number;
  y: number;
  radius: number;
}

export interface ViewBounds {
  width: number;
  height: number;
  topAt(left: number): number;
}

export interface BadgeSpot {
  x: number;
  y: number;
}

const HEAD_GAP = 8;
const EDGE_MARGIN = 8;

function within(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function placeBadge(head: HeadOnScreen, size: number, bounds: ViewBounds): BadgeSpot {
  const lowest = bounds.height - size - EDGE_MARGIN;
  const rightmost = bounds.width - size - EDGE_MARGIN;
  const above = head.y - head.radius - HEAD_GAP - size;
  const centred = within(head.x - size / 2, EDGE_MARGIN, rightmost);
  if (above >= bounds.topAt(centred)) return { x: centred, y: Math.min(above, lowest) };
  const beside = (x: number): BadgeSpot => ({ x, y: within(head.y - head.radius, bounds.topAt(x), lowest) });
  const toRight = head.x + head.radius + HEAD_GAP;
  if (toRight <= rightmost) return beside(Math.max(EDGE_MARGIN, toRight));
  const toLeft = head.x - head.radius - HEAD_GAP - size;
  if (toLeft >= EDGE_MARGIN) return beside(Math.min(rightmost, toLeft));
  return { x: rightmost, y: bounds.topAt(rightmost) };
}
