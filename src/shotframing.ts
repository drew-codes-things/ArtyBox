import { BOTTOM_REACH, CHIN_BELOW_HEAD_BONE, FULL_LENGTH_BOTTOM_INSET, FULL_LENGTH_TOP_INSET, FULL_LENGTH_WIDTH_SHARE, REFERENCE_BODY_HEIGHT } from "./framing";
import type { CameraPose, ViewPoint } from "./orbit";
import type { ShotName } from "./shots";
import { WALK_SPEED, type Spot } from "./walk";

export interface Figure {
  footY: number;
  hipsY: number;
  headY: number;
  topY: number;
  headHalfWidth: number;
  bodyHeight: number;
}

export interface Lens {
  fov: number;
  aspect: number;
  topInset: number;
}

export const MAX_TOP_INSET = 0.45;
export const CAMERA_FOLLOW_RATE = 3.5;
const FOLLOW_LAG = WALK_SPEED / CAMERA_FOLLOW_RATE;
const WAIST_BOTTOM_INSET = 0.22;
const MIN_USABLE_SHARE = 0.45;
const WIDTH_MARGIN = 1.15;
const EDGE_SHARE = 0.9;
const MIN_SCALE = 0.5;
const WIDTH_PASSES = 4;

export function barInset(barBottom: number, canvasTop: number, canvasHeight: number): number {
  if (canvasHeight <= 0) return FULL_LENGTH_TOP_INSET;
  return Math.min(MAX_TOP_INSET, Math.max(FULL_LENGTH_TOP_INSET, (barBottom - canvasTop) / canvasHeight));
}

function scaleOf(figure: Figure): number {
  return Math.max(MIN_SCALE, figure.bodyHeight / REFERENCE_BODY_HEIGHT);
}

function halfTangent(fov: number): number {
  return Math.tan((fov / 2) * (Math.PI / 180));
}

export function shotFraming(shot: ShotName, figure: Figure, lens: Lens): ViewPoint {
  const bottoms: Record<ShotName, number> = {
    face: figure.headY - BOTTOM_REACH * scaleOf(figure),
    waist: Math.min(figure.hipsY, figure.headY - BOTTOM_REACH * scaleOf(figure)),
    full: figure.footY,
  };
  const insets: Record<ShotName, number> = { face: 0, waist: WAIST_BOTTOM_INSET, full: FULL_LENGTH_BOTTOM_INSET };
  const bottom = bottoms[shot];
  const height = figure.topY - bottom;
  const bottomInset = Math.min(insets[shot], Math.max(0, 1 - lens.topInset - MIN_USABLE_SHARE));
  const usable = 1 - lens.topInset - bottomInset;
  const halfWidth = shot === "full" ? Math.max(figure.headHalfWidth, (FULL_LENGTH_WIDTH_SHARE * height) / 2) : figure.headHalfWidth;
  const tangent = halfTangent(lens.fov);
  const distance = Math.max(height / usable / 2 / tangent, (halfWidth * WIDTH_MARGIN) / lens.aspect / tangent);
  const visible = 2 * distance * tangent;
  const windowCentre = (bottomInset + 1 - lens.topInset) / 2;
  return { lookY: (bottom + figure.topY) / 2 - (windowCentre - 0.5) * visible, distance: distance + figure.headHalfWidth, rise: 0 };
}

export function keepHeadInFrame(pose: CameraPose, figure: Figure, spot: Spot, lens: Lens): CameraPose {
  const yaw = Math.atan2(pose.x, pose.z);
  const right = { x: Math.cos(yaw), z: -Math.sin(yaw) };
  const toward = spot.x * Math.sin(yaw) + spot.z * Math.cos(yaw);
  const lateral = spot.x * right.x + spot.z * right.z;
  const flat = Math.hypot(pose.x, pose.z);
  const tilt = Math.atan2(pose.y - pose.lookY, flat);
  const cos = Math.cos(tilt);
  const sin = Math.sin(tilt);
  const tangent = halfTangent(lens.fov);
  const upperShare = (1 - 2 * lens.topInset) * tangent;
  const lowerShare = EDGE_SHARE * tangent;
  const sideShare = EDGE_SHARE * tangent * lens.aspect;
  const chinY = figure.headY - CHIN_BELOW_HEAD_BONE * scaleOf(figure);
  const halfWidth = figure.headHalfWidth;
  const nearSide = toward + halfWidth;
  const farSide = toward - halfWidth;
  const upperSlope = cos + upperShare * sin;
  const lowerSlope = cos - lowerShare * sin;
  const upperReach = Math.min(nearSide * (sin - upperShare * cos), farSide * (sin - upperShare * cos));
  const lowerReach = Math.max(nearSide * (lowerShare * cos + sin), farSide * (lowerShare * cos + sin));
  const neededForHeight = (figure.topY - chinY - upperReach / upperSlope + lowerReach / lowerSlope) / (upperShare / upperSlope + lowerShare / lowerSlope);
  const neededForWidth = halfWidth / (tangent * lens.aspect);
  const lookAt = (distance: number): number => {
    const lowest = figure.topY - (upperShare * distance + upperReach) / upperSlope;
    const highest = chinY + (lowerShare * distance - lowerReach) / lowerSlope;
    return Math.min(highest, Math.max(lowest, pose.lookY));
  };
  const depthAt = (distance: number): number => {
    const lookY = lookAt(distance);
    return distance - nearSide * cos - Math.max((figure.topY - lookY) * sin, (chinY - lookY) * sin);
  };
  let distance = Math.max(Math.hypot(flat, pose.y - pose.lookY), neededForHeight);
  for (let pass = 0; pass < WIDTH_PASSES; pass += 1) distance += Math.max(0, neededForWidth - depthAt(distance));
  const slack = Math.max(0, depthAt(distance) * sideShare - halfWidth - FOLLOW_LAG);
  const pan = lateral - Math.min(slack, Math.max(-slack, lateral));
  const lookY = lookAt(distance);
  return {
    x: Math.sin(yaw) * distance * cos + right.x * pan,
    y: lookY + distance * sin,
    z: Math.cos(yaw) * distance * cos + right.z * pan,
    lookY,
    lookX: right.x * pan,
    lookZ: right.z * pan,
  };
}
