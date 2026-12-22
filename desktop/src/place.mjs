export const DEFAULT_SIZE = Object.freeze({ width: 1100, height: 800 });
export const MIN_SIZE = Object.freeze({ width: 360, height: 480 });
const GRAB_WIDTH = 120;
const TITLE_HEIGHT = 32;

const isWhole = (value) => Number.isSafeInteger(value);

export function parseBounds(value) {
  if (value === null || typeof value !== "object") return null;
  const { x, y, width, height } = value;
  if (![x, y, width, height].every(isWhole) || width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

function overlap(start, length, areaStart, areaLength) {
  return Math.min(start + length, areaStart + areaLength) - Math.max(start, areaStart);
}

function canBeGrabbed(bounds, area) {
  const titleInside = bounds.y >= area.y && bounds.y + TITLE_HEIGHT <= area.y + area.height;
  return titleInside && overlap(bounds.x, bounds.width, area.x, area.width) >= GRAB_WIDTH;
}

const clamp = (value, low, high) => Math.max(low, Math.min(value, high));

export function placeWindow(saved, workAreas) {
  const bounds = parseBounds(saved);
  if (bounds === null) return { ...DEFAULT_SIZE };
  const area = workAreas.find((candidate) => canBeGrabbed(bounds, candidate));
  if (area === undefined) return { ...DEFAULT_SIZE };
  return {
    x: bounds.x,
    y: bounds.y,
    width: clamp(bounds.width, MIN_SIZE.width, Math.max(MIN_SIZE.width, area.width)),
    height: clamp(bounds.height, MIN_SIZE.height, Math.max(MIN_SIZE.height, area.height)),
  };
}
