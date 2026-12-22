export interface OrbitState {
  zoom: number;
  yaw: number;
  pitch: number;
}

export interface ViewPoint {
  lookY: number;
  distance: number;
  rise: number;
}

export interface CameraPose {
  x: number;
  y: number;
  z: number;
  lookY: number;
  lookX?: number;
  lookZ?: number;
}

export const CLOSE_ZOOM = 0;
export const FULL_ZOOM = 1;
export const ZOOM_STEP = 0.2;
export const ROTATE_STEP = Math.PI / 12;
export const PITCH_LIMIT = 0.5;
const WHEEL_ZOOM_PER_PIXEL = 0.0015;
const PINCH_ZOOM_PER_LOG_RATIO = 1.1;
const DRAG_RADIANS_PER_VIEW_HEIGHT = Math.PI;
const FULL_TURN = Math.PI * 2;

export function initialOrbit(): OrbitState {
  return { zoom: CLOSE_ZOOM, yaw: 0, pitch: 0 };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clampZoom(zoom: number): number {
  return clamp(zoom, CLOSE_ZOOM, FULL_ZOOM);
}

function wrapYaw(yaw: number): number {
  const wrapped = ((yaw + Math.PI) % FULL_TURN + FULL_TURN) % FULL_TURN - Math.PI;
  return wrapped === -Math.PI ? Math.PI : wrapped;
}

export function zoomByWheel(state: OrbitState, deltaY: number): OrbitState {
  return { ...state, zoom: clampZoom(state.zoom + deltaY * WHEEL_ZOOM_PER_PIXEL) };
}

export function zoomByStep(state: OrbitState, direction: 1 | -1): OrbitState {
  return { ...state, zoom: clampZoom(state.zoom + direction * ZOOM_STEP) };
}

export function zoomByPinch(state: OrbitState, startZoom: number, startDistance: number, currentDistance: number): OrbitState {
  if (startDistance <= 0 || currentDistance <= 0) return state;
  const spread = Math.log(currentDistance / startDistance);
  return { ...state, zoom: clampZoom(startZoom - spread * PINCH_ZOOM_PER_LOG_RATIO) };
}

export function rotateByDrag(state: OrbitState, deltaX: number, deltaY: number, viewHeight: number): OrbitState {
  if (viewHeight <= 0) return state;
  const scale = DRAG_RADIANS_PER_VIEW_HEIGHT / viewHeight;
  return { ...state, yaw: wrapYaw(state.yaw - deltaX * scale), pitch: clamp(state.pitch + deltaY * scale, -PITCH_LIMIT, PITCH_LIMIT) };
}

export function rotateByStep(state: OrbitState, direction: 1 | -1): OrbitState {
  return { ...state, yaw: wrapYaw(state.yaw + direction * ROTATE_STEP) };
}

function mix(from: number, to: number, amount: number): number {
  return from + (to - from) * amount;
}

export function cameraPose(close: ViewPoint, full: ViewPoint, state: OrbitState): CameraPose {
  const amount = clampZoom(state.zoom);
  const lookY = mix(close.lookY, full.lookY, amount);
  const distance = mix(close.distance, full.distance, amount);
  const rise = mix(close.rise, full.rise, amount);
  const flat = distance * Math.cos(state.pitch);
  return {
    x: Math.sin(state.yaw) * flat,
    y: lookY + rise + Math.sin(state.pitch) * distance,
    z: Math.cos(state.yaw) * flat,
    lookY,
  };
}
