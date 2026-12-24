export const PET_SIZE = Object.freeze({ width: 280, height: 420 });
export const PET_MIN_SIZE = Object.freeze({ width: 160, height: 240 });
export const PET_MAX_SIZE = Object.freeze({ width: 640, height: 960 });

const clamp = (value, low, high) => Math.max(low, Math.min(value, high));

function parsePetBounds(value) {
  if (value === null || typeof value !== "object") return null;
  const { x, y, width, height } = value;
  if (![x, y, width, height].every(Number.isSafeInteger) || width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

function fitLength(length, low, high, room) {
  return Math.min(clamp(length, low, high), room);
}

function fitSize({ width, height }, area) {
  return {
    width: fitLength(width, PET_MIN_SIZE.width, PET_MAX_SIZE.width, area.width),
    height: fitLength(height, PET_MIN_SIZE.height, PET_MAX_SIZE.height, area.height),
  };
}

function sharedLength(start, length, areaStart, areaLength) {
  return Math.max(0, Math.min(start + length, areaStart + areaLength) - Math.max(start, areaStart));
}

function sharedSpace(bounds, area) {
  return sharedLength(bounds.x, bounds.width, area.x, area.width) * sharedLength(bounds.y, bounds.height, area.y, area.height);
}

export function petArea(bounds, workAreas) {
  const shared = workAreas.map((area) => sharedSpace(bounds, area));
  const most = Math.max(0, ...shared);
  return most === 0 ? null : workAreas[shared.indexOf(most)];
}

function homeCorner(size, area) {
  const fitted = fitSize(size, area);
  return { x: area.x + area.width - fitted.width, y: area.y + area.height - fitted.height, ...fitted };
}

export function placePet(saved, workAreas) {
  const [mainArea] = workAreas;
  if (mainArea === undefined) return { ...PET_SIZE };
  const bounds = parsePetBounds(saved);
  if (bounds === null) return homeCorner(PET_SIZE, mainArea);
  const area = petArea(bounds, workAreas);
  if (area === null) return homeCorner(bounds, mainArea);
  const size = fitSize(bounds, area);
  return {
    x: clamp(bounds.x, area.x, area.x + area.width - size.width),
    y: clamp(bounds.y, area.y, area.y + area.height - size.height),
    ...size,
  };
}
