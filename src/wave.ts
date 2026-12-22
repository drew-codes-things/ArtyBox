export interface BoneAngles {
  x: number;
  y: number;
  z: number;
}

export interface ArmAngles {
  upper: BoneAngles;
  lower: BoneAngles;
}

export interface ArmRest {
  upper: number;
  forearmExtra: number;
}

export const T_POSE_REST: ArmRest = { upper: 0, forearmExtra: 0 };

interface PlanarOffset {
  x: number;
  y: number;
}

function downwardAngle(offset: PlanarOffset): number {
  return Math.atan2(-offset.y, Math.abs(offset.x));
}

export function measureArmRest(upperToLower: PlanarOffset, lowerToHand: PlanarOffset): ArmRest {
  const upper = downwardAngle(upperToLower);
  return { upper, forearmExtra: downwardAngle(lowerToHand) - upper };
}

export function relativeToRest(angles: ArmAngles, side: ArmSide, rest: ArmRest): ArmAngles {
  const direction = side === "right" ? 1 : -1;
  return {
    upper: { ...angles.upper, z: angles.upper.z - direction * rest.upper },
    lower: { ...angles.lower, z: angles.lower.z - direction * rest.forearmExtra },
  };
}

export function isMirroredFrame(rightLowerArmLocalX: number): boolean {
  return rightLowerArmLocalX > 0;
}

export function inFrame(angles: BoneAngles, mirrored: boolean): BoneAngles {
  return mirrored ? { x: -angles.x, y: angles.y, z: -angles.z } : angles;
}

export type ArmSide = "left" | "right";

export const ARM_DOWN_ANGLE = 1.3;
export const ARM_FORWARD_TILT = -0.08;
export const ELBOW_SOFTNESS = 0.25;
export const WAVE_UPPER_ARM_Z = -0.55;
export const WAVE_UPPER_ARM_FORWARD = 0.2;
export const WAVE_UPPER_ARM_YAW = 0.4;
export const WAVE_FOREARM_UPRIGHT = -Math.PI / 2;
export const WAVE_SWING = 0.35;
export const WAVE_SWINGS = 2;
const PLATEAU_GAIN = 2.2;
export const MAX_ARM_SPREAD = 0.5;
export const HAND_CLEARANCE = 0.03;

export function armSpreadFor(bodyHalfWidth: number, shoulderOffset: number, armLength: number): number {
  if (![bodyHalfWidth, shoulderOffset, armLength].every(Number.isFinite) || armLength <= 0) return 0;
  const neededOffset = bodyHalfWidth + HAND_CLEARANCE - shoulderOffset;
  const neededAngle = Math.asin(Math.min(1, Math.max(-1, neededOffset / armLength)));
  const restingAngle = Math.PI / 2 - ARM_DOWN_ANGLE;
  return Math.min(MAX_ARM_SPREAD, Math.max(0, neededAngle - restingAngle));
}

export function relaxedRightArm(spread = 0): ArmAngles {
  return {
    upper: { x: ARM_FORWARD_TILT, y: 0, z: ARM_DOWN_ANGLE - spread },
    lower: { x: 0, y: ELBOW_SOFTNESS, z: 0 },
  };
}

export function mirrorArm(arm: ArmAngles): ArmAngles {
  const mirror = (angles: BoneAngles): BoneAngles => ({ x: angles.x, y: -angles.y, z: -angles.z });
  return { upper: mirror(arm.upper), lower: mirror(arm.lower) };
}

export function relaxedArm(side: ArmSide, spread = 0): ArmAngles {
  return side === "right" ? relaxedRightArm(spread) : mirrorArm(relaxedRightArm(spread));
}

export function waveRaise(progress: number): number {
  const bell = Math.sin(Math.PI * Math.min(1, Math.max(0, progress)));
  return Math.min(1, PLATEAU_GAIN * bell);
}

function mixAngles(from: BoneAngles, to: BoneAngles, amount: number): BoneAngles {
  return { x: from.x + (to.x - from.x) * amount, y: from.y + (to.y - from.y) * amount, z: from.z + (to.z - from.z) * amount };
}

export function waveArm(progress: number, spread = 0): ArmAngles {
  const raised = waveRaise(progress);
  const swing = Math.sin(progress * Math.PI * 2 * WAVE_SWINGS) * WAVE_SWING;
  const relaxed = relaxedRightArm(spread);
  const upper: BoneAngles = { x: WAVE_UPPER_ARM_FORWARD, y: WAVE_UPPER_ARM_YAW, z: WAVE_UPPER_ARM_Z };
  const lower: BoneAngles = { x: 0, y: 0, z: WAVE_FOREARM_UPRIGHT - WAVE_UPPER_ARM_Z + swing };
  return { upper: mixAngles(relaxed.upper, upper, raised), lower: mixAngles(relaxed.lower, lower, raised) };
}
