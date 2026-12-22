import type { VRM, VRMHumanBoneName } from "@pixiv/three-vrm";
import { type Object3D, Quaternion } from "three";
import { BONE_NAMES, type Pose, type Quaternion4 } from "./message";

const PRECISION = 10000;

function round(value: number): number {
  return Math.round(value * PRECISION) / PRECISION;
}

function withoutTurn(node: Object3D): Quaternion {
  const facing = node.rotation.clone();
  facing.y = 0;
  return new Quaternion().setFromEuler(facing);
}

export function samplePose(vrm: VRM, waving: boolean, hidesFacing = false): Pose {
  const bones: Record<string, Quaternion4> = {};
  for (const name of BONE_NAMES) {
    const node = vrm.humanoid.getNormalizedBoneNode(name as VRMHumanBoneName);
    const rotation = node && hidesFacing && name === "head" ? withoutTurn(node) : node?.quaternion;
    if (rotation) bones[name] = rotation.toArray().map((part) => round(part as number)) as Quaternion4;
  }
  const hips = vrm.humanoid.getNormalizedBoneNode("hips");
  const expressions: Record<string, number> = {};
  const manager = vrm.expressionManager;
  for (const expression of manager?.expressions ?? []) expressions[expression.expressionName] = round(manager!.getValue(expression.expressionName) ?? 0);
  return {
    bones,
    hips: hips ? [round(hips.position.x), round(hips.position.y), round(hips.position.z)] : [0, 0, 0],
    expressions,
    waving,
  };
}

export function applyPose(vrm: VRM, pose: Pose): void {
  for (const [name, rotation] of Object.entries(pose.bones)) {
    vrm.humanoid.getNormalizedBoneNode(name as VRMHumanBoneName)?.quaternion.fromArray(rotation);
  }
  vrm.humanoid.getNormalizedBoneNode("hips")?.position.fromArray(pose.hips);
  for (const [name, value] of Object.entries(pose.expressions)) vrm.expressionManager?.setValue(name, value);
}
