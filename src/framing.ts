export const REFERENCE_BODY_HEIGHT = 1.6;
export const CROWN_ABOVE_HEAD_BONE = 0.28;
export const CHIN_BELOW_HEAD_BONE = 0.02;
export const TOP_MARGIN = 0.07;
export const BOTTOM_REACH = 0.31;
export const CAMERA_RISE = 0.02;
const MIN_SCALE = 0.5;
const ASPECT_FIT = 1.2;
const HEAD_HEIGHT_SHARE = 0.9;
export const FULL_LENGTH_TOP_INSET = 0.12;
export const FULL_LENGTH_BOTTOM_INSET = 0.28;
export const FULL_LENGTH_MARGIN = 0.06;
export const FULL_LENGTH_WIDTH_SHARE = 0.7;

export interface CloseUpFraming {
  lookY: number;
  cameraY: number;
  distance: number;
  waveDistance: number;
  visibleTop: number;
  visibleBottom: number;
  crown: number;
  chin: number;
}

export const WAVE_EASE_IN_SECONDS = 0.3;
export const WAVE_EASE_OUT_SECONDS = 0.5;
const WAVE_REACH_SHARE = 0.36;
const WAVE_HAND_FRAME_SHARE = 0.95;

export function closeUpFraming(headY: number, bodyHeight: number, fovDegrees: number, aspect: number): CloseUpFraming {
  const scale = Math.max(MIN_SCALE, bodyHeight / REFERENCE_BODY_HEIGHT);
  const crown = headY + CROWN_ABOVE_HEAD_BONE * scale;
  const chin = headY - CHIN_BELOW_HEAD_BONE * scale;
  const visibleTop = crown + TOP_MARGIN * scale;
  const visibleBottom = headY - BOTTOM_REACH * scale;
  const span = visibleTop - visibleBottom;
  const halfFov = (fovDegrees / 2) * (Math.PI / 180);
  const distance = span / 2 / Math.tan(halfFov) / Math.min(1, aspect * ASPECT_FIT);
  const waveDistance = Math.max(distance, (WAVE_REACH_SHARE * bodyHeight) / WAVE_HAND_FRAME_SHARE / Math.tan(halfFov) / aspect);
  const lookY = (visibleTop + visibleBottom) / 2;
  return { lookY, cameraY: lookY + CAMERA_RISE * scale, distance, waveDistance, visibleTop, visibleBottom, crown, chin };
}

export interface FullLengthFraming {
  lookY: number;
  distance: number;
}

export function fullLengthFraming(bottomY: number, topY: number, fovDegrees: number, aspect: number): FullLengthFraming {
  const height = topY - bottomY;
  const paddedHeight = height + 2 * FULL_LENGTH_MARGIN * height;
  const usable = 1 - FULL_LENGTH_TOP_INSET - FULL_LENGTH_BOTTOM_INSET;
  const halfFov = (fovDegrees / 2) * (Math.PI / 180);
  const heightDistance = paddedHeight / usable / 2 / Math.tan(halfFov);
  const paddedWidth = FULL_LENGTH_WIDTH_SHARE * height * (1 + 2 * FULL_LENGTH_MARGIN);
  const widthDistance = paddedWidth / aspect / 2 / Math.tan(halfFov);
  const distance = Math.max(heightDistance, widthDistance);
  const visibleHeight = 2 * distance * Math.tan(halfFov);
  const windowCentre = (FULL_LENGTH_BOTTOM_INSET + 1 - FULL_LENGTH_TOP_INSET) / 2;
  return { lookY: (bottomY + topY) / 2 - (windowCentre - 0.5) * visibleHeight, distance };
}

const EDGE_TOP_INSET = 0.12;
const EDGE_BOTTOM_INSET = 0.02;
const EDGE_WIDTH_SHARE = 0.5;

export function edgeFraming(bottomY: number, topY: number, fovDegrees: number, aspect: number): FullLengthFraming {
  const height = topY - bottomY;
  const visibleHeight = Math.max(height / (1 - EDGE_TOP_INSET - EDGE_BOTTOM_INSET), (EDGE_WIDTH_SHARE * height) / aspect);
  const halfFov = (fovDegrees / 2) * (Math.PI / 180);
  return { lookY: bottomY + (0.5 - EDGE_BOTTOM_INSET) * visibleHeight, distance: visibleHeight / 2 / Math.tan(halfFov) };
}

export function fullLengthDistance(bodyHeight: number, fovDegrees: number, aspect: number): number {
  return fullLengthFraming(0, bodyHeight, fovDegrees, aspect).distance;
}

export function avatarClearDistance(bodyHeight: number, fovDegrees: number, aspect: number, margin: number): number {
  const headY = bodyHeight * HEAD_HEIGHT_SHARE;
  const close = closeUpFraming(headY, bodyHeight, fovDegrees, aspect).distance;
  return Math.max(close, fullLengthDistance(bodyHeight, fovDegrees, aspect)) + margin;
}

function clampUnit(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

export function stepWaveEase(ease: number, waving: boolean, deltaSeconds: number): number {
  const seconds = waving ? WAVE_EASE_IN_SECONDS : WAVE_EASE_OUT_SECONDS;
  const step = Number.isFinite(deltaSeconds) ? Math.max(0, deltaSeconds) / seconds : 0;
  return clampUnit(waving ? ease + step : ease - step);
}

export function easeBetween(from: number, to: number, ease: number): number {
  const clamped = clampUnit(ease);
  const smooth = clamped * clamped * (3 - 2 * clamped);
  return from + (to - from) * smooth;
}
