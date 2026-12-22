import type * as THREE from "three";

export const MIN_SCALE = 0.3;
export const MAX_SCALE = 1.5;
export const REAL_SCALE = 1;
export const AHEAD_METRES = 1.5;
export const HEAD_TURN_LIMIT = 0.55;
const MAX_REACH_METRES = 6;
const MIN_DOWNWARD = 0.05;
const MIN_FLAT_LENGTH = 0.001;

export function readRay(matrix: ArrayLike<number>, origin: THREE.Vector3, direction: THREE.Vector3): void {
  origin.set(matrix[12]!, matrix[13]!, matrix[14]!);
  direction.set(-matrix[8]!, -matrix[9]!, -matrix[10]!).normalize();
}

export function floorPoint(origin: THREE.Vector3, direction: THREE.Vector3, floorY: number, out: THREE.Vector3): boolean {
  if (direction.y > -MIN_DOWNWARD) return false;
  const distance = (floorY - origin.y) / direction.y;
  if (distance <= 0 || distance > MAX_REACH_METRES) return false;
  out.copy(direction).multiplyScalar(distance).add(origin);
  return true;
}

export function pointAhead(viewer: THREE.Vector3, forward: THREE.Vector3, floorY: number, out: THREE.Vector3): void {
  const length = Math.hypot(forward.x, forward.z);
  const x = length < MIN_FLAT_LENGTH ? 0 : forward.x / length;
  const z = length < MIN_FLAT_LENGTH ? -1 : forward.z / length;
  out.set(viewer.x + x * AHEAD_METRES, floorY, viewer.z + z * AHEAD_METRES);
}

export function yawTowards(from: THREE.Vector3, to: THREE.Vector3): number {
  return Math.atan2(to.x - from.x, to.z - from.z);
}

export function headTurn(wanted: number): number {
  const wrapped = Math.atan2(Math.sin(wanted), Math.cos(wanted));
  return Math.min(HEAD_TURN_LIMIT, Math.max(-HEAD_TURN_LIMIT, wrapped));
}

export function clampScale(scale: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}
