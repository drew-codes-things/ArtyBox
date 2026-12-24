export const PET_WALK_PIXELS_PER_SECOND = 40;
export const LONGEST_STEP_MS = 250;
const MS_PER_SECOND = 1000;
const TO_THE_RIGHT = 1;
const TO_THE_LEFT = -1;
const ROUNDING_PIXELS = 2;

export function startWalk(bounds) {
  return { x: bounds.x, direction: TO_THE_RIGHT };
}

export function walkOn(walk, bounds, area, elapsedMs) {
  const stepMs = Math.max(0, Math.min(elapsedMs, LONGEST_STEP_MS));
  const leftEnd = area.x;
  const rightEnd = Math.max(leftEnd, area.x + area.width - bounds.width);
  const x = walk.x + (walk.direction * PET_WALK_PIXELS_PER_SECOND * stepMs) / MS_PER_SECOND;
  if (x >= rightEnd) return { x: rightEnd, direction: TO_THE_LEFT };
  if (x <= leftEnd) return { x: leftEnd, direction: TO_THE_RIGHT };
  return { x, direction: walk.direction };
}

export function walkingBounds(walk, bounds, area) {
  return { x: Math.round(walk.x), y: area.y + area.height - bounds.height, width: bounds.width, height: bounds.height };
}

export function wasMoved(from, to) {
  return Math.abs(from.x - to.x) > ROUNDING_PIXELS || Math.abs(from.y - to.y) > ROUNDING_PIXELS;
}
