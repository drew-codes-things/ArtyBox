import type { VRM, VRMHumanBoneName } from "@pixiv/three-vrm";
import type { LegPose } from "./walk";
import { inFrame, isMirroredFrame } from "./wave";

export const STANDING: LegPose = { leftHip: 0, rightHip: 0, leftKnee: 0, rightKnee: 0 };
const LEG_BONES: Record<keyof LegPose, VRMHumanBoneName> = {
  leftHip: "leftUpperLeg",
  rightHip: "rightUpperLeg",
  leftKnee: "leftLowerLeg",
  rightKnee: "rightLowerLeg",
};

export function poseLegs(vrm: VRM, legs: LegPose): void {
  const mirrored = isMirroredFrame(vrm.humanoid.getNormalizedBoneNode("rightLowerArm")?.position.x ?? 0);
  for (const [joint, bone] of Object.entries(LEG_BONES) as [keyof LegPose, VRMHumanBoneName][]) {
    const node = vrm.humanoid.getNormalizedBoneNode(bone);
    if (!node) continue;
    const bend = joint === "leftHip" || joint === "rightHip" ? -legs[joint] : legs[joint];
    node.rotation.x = inFrame({ x: bend, y: 0, z: 0 }, mirrored).x;
  }
}
