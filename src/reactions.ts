import type { BoneAngles } from "./wave";
import { NEUTRAL_FACE, type FaceWeights } from "./expression";
import type { TouchArea, TouchSide } from "./bodyarea";

export const REACTION_SECONDS = 1.4;
const REDUCED_MOTION_SHARE = 0.3;

export type ReactionBone = "head" | "chest" | "leftUpperArm" | "rightUpperArm" | "leftLowerArm" | "rightLowerArm";

export interface ReactionFrame {
  bones: Partial<Record<ReactionBone, BoneAngles>>;
  hipsLift: number;
  face: FaceWeights;
}

interface ReactionShape {
  bones: Partial<Record<ReactionBone, BoneAngles>>;
  hipsLift: number;
  face: FaceWeights;
}

function armShape(side: "left" | "right"): ReactionShape {
  const mirror = side === "right" ? 1 : -1;
  return {
    bones: {
      head: { x: 0, y: -0.2 * mirror, z: 0 },
      [`${side}UpperArm`]: { x: -0.15, y: 0, z: -0.3 * mirror },
      [`${side}LowerArm`]: { x: 0, y: 0.7 * mirror, z: 0 },
    },
    hipsLift: 0,
    face: { ...NEUTRAL_FACE, surprised: 0.5, happy: 0.2 },
  };
}

function shapeFor(area: TouchArea, side: TouchSide): ReactionShape {
  if (area === "head") return { bones: { head: { x: 0.1, y: 0, z: 0.22 } }, hipsLift: 0, face: { ...NEUTRAL_FACE, happy: 0.75 } };
  if (area === "arm") return armShape(side ?? "right");
  return {
    bones: { chest: { x: -0.08, y: 0, z: 0 }, head: { x: 0.16, y: 0, z: -0.06 } },
    hipsLift: 0.02,
    face: { ...NEUTRAL_FACE, surprised: 0.6 },
  };
}

export class ReactionTrack {
  private active: { shape: ReactionShape; age: number } | null = null;

  get isActive(): boolean {
    return this.active !== null;
  }

  start(area: TouchArea, side: TouchSide): boolean {
    if (this.active) return false;
    this.active = { shape: shapeFor(area, side), age: 0 };
    return true;
  }

  advance(deltaSeconds: number): void {
    if (!this.active) return;
    this.active.age += deltaSeconds;
    if (this.active.age >= REACTION_SECONDS) this.active = null;
  }

  stop(): void {
    this.active = null;
  }

  frame(reducedMotion: boolean): ReactionFrame | null {
    if (!this.active) return null;
    const { shape, age } = this.active;
    const weight = Math.sin((Math.PI * age) / REACTION_SECONDS) * (reducedMotion ? REDUCED_MOTION_SHARE : 1);
    const bones: ReactionFrame["bones"] = {};
    for (const [bone, angles] of Object.entries(shape.bones) as [ReactionBone, BoneAngles][]) {
      bones[bone] = { x: angles.x * weight, y: angles.y * weight, z: angles.z * weight };
    }
    return { bones, hipsLift: shape.hipsLift * weight, face: shape.face };
  }
}
