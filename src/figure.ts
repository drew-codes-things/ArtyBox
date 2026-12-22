import * as THREE from "three";
import type { VRM } from "@pixiv/three-vrm";
import { halfWidthInBand } from "./bodywidth";
import { CROWN_ABOVE_HEAD_BONE, REFERENCE_BODY_HEIGHT } from "./framing";
import type { Figure } from "./shotframing";

const MIN_SCALE = 0.5;
const MIN_HEAD_HALF_WIDTH = 0.09;
const MAX_HEAD_HALF_WIDTH = 0.6;
const HIPS_SHARE = 0.55;

export function measureFigure(vrm: VRM): Figure {
  const box = new THREE.Box3().setFromObject(vrm.scene);
  const bodyHeight = Math.max(MIN_SCALE, box.max.y - box.min.y);
  const scale = Math.max(MIN_SCALE, bodyHeight / REFERENCE_BODY_HEIGHT);
  const heightOf = (bone: "head" | "hips", fallback: number): number => vrm.humanoid.getNormalizedBoneNode(bone)?.getWorldPosition(new THREE.Vector3()).y ?? fallback;
  const headY = heightOf("head", box.max.y - CROWN_ABOVE_HEAD_BONE * scale);
  const topY = Math.max(box.max.y, headY + CROWN_ABOVE_HEAD_BONE * scale);
  const halfWidth = halfWidthInBand(vrm.scene, headY, topY);
  return {
    footY: box.min.y,
    hipsY: heightOf("hips", box.min.y + bodyHeight * HIPS_SHARE),
    headY,
    topY,
    headHalfWidth: Math.min(MAX_HEAD_HALF_WIDTH, Math.max(MIN_HEAD_HALF_WIDTH * scale, halfWidth)),
    bodyHeight,
  };
}
