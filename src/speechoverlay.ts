import * as THREE from "three";
import type { VRM } from "@pixiv/three-vrm";
import { MOTION_BONES, SpeechMotion } from "./speechmotion";

interface Joint {
  node: THREE.Object3D;
  at: number;
  base: THREE.Quaternion;
}

export class SpeechOverlay {
  private joints: Joint[] = [];
  private applied = false;

  constructor(readonly motion: SpeechMotion) {}

  attach(vrm: VRM, mirrored: boolean): void {
    this.motion.interrupt();
    this.motion.offsets.fill(0);
    this.motion.moving = false;
    this.applied = false;
    this.sign = mirrored ? -1 : 1;
    this.joints = [];
    MOTION_BONES.forEach((bone, index) => {
      const node = vrm.humanoid.getNormalizedBoneNode(bone);
      if (node) this.joints.push({ node, at: index * 3, base: new THREE.Quaternion() });
    });
  }

  restore(): void {
    if (!this.applied) return;
    for (const joint of this.joints) joint.node.quaternion.copy(joint.base);
    this.applied = false;
  }

  apply(): void {
    if (!this.motion.moving) return;
    const offsets = this.motion.offsets;
    for (const { node, at, base } of this.joints) {
      base.copy(node.quaternion);
      node.rotation.set(node.rotation.x + this.sign * offsets[at], node.rotation.y + offsets[at + 1], node.rotation.z + this.sign * offsets[at + 2]);
    }
    this.applied = true;
  }

  private sign = 1;
}
