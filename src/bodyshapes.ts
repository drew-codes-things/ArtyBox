import * as THREE from "three";
import type { VRMHumanBoneName } from "@pixiv/three-vrm";
import type { Avatar } from "./avatar";
import type { BodyShape, ScreenPoint, TouchArea, TouchSide } from "./bodyarea";
import type { HeadOnScreen } from "./badgeplace";

export interface ScreenBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface HeadSphere {
  aboveBone: number;
  radius: number;
}

const HAIR_SPHERE: HeadSphere = { aboveBone: 0.1, radius: 0.18 };
const FACE_SPHERE: HeadSphere = { aboveBone: 0.08, radius: 0.13 };

interface Limb {
  area: TouchArea;
  side: TouchSide;
  from: VRMHumanBoneName;
  to: VRMHumanBoneName;
  radius: number;
}

const ARM_LIMBS: readonly Limb[] = (["left", "right"] as const).flatMap((side) => [
  { area: "arm", side, from: `${side}UpperArm`, to: `${side}LowerArm`, radius: 0.06 },
  { area: "arm", side, from: `${side}LowerArm`, to: `${side}Hand`, radius: 0.06 },
  { area: "arm", side, from: `${side}Hand`, to: `${side}Hand`, radius: 0.1 },
]);

const BODY_LIMBS: readonly Limb[] = [
  { area: "body", side: null, from: "head", to: "hips", radius: 0.16 },
  { area: "body", side: null, from: "leftUpperLeg", to: "leftFoot", radius: 0.1 },
  { area: "body", side: null, from: "rightUpperLeg", to: "rightFoot", radius: 0.1 },
];

function project(world: THREE.Vector3, camera: THREE.Camera, box: ScreenBox): ScreenPoint | null {
  const point = world.clone().project(camera);
  if (point.z < -1 || point.z > 1) return null;
  return { x: box.left + ((point.x + 1) / 2) * box.width, y: box.top + ((1 - point.y) / 2) * box.height };
}

export function screenRadius(world: THREE.Vector3, radius: number, camera: THREE.Camera, box: ScreenBox): number {
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  const centre = project(world, camera, box);
  const edge = project(world.clone().addScaledVector(up, radius), camera, box);
  return centre && edge ? Math.hypot(edge.x - centre.x, edge.y - centre.y) : 0;
}

export function headOnScreen(avatar: Avatar, camera: THREE.Camera, box: ScreenBox, sphere: HeadSphere = HAIR_SPHERE): HeadOnScreen | null {
  const bone = avatar.bonePoint("head");
  if (!bone) return null;
  const scale = avatar.bodyScale();
  bone.y += sphere.aboveBone * scale;
  const centre = project(bone, camera, box);
  return centre ? { ...centre, radius: screenRadius(bone, sphere.radius * scale, camera, box) } : null;
}

export function bodyShapes(avatar: Avatar, camera: THREE.Camera, box: ScreenBox): BodyShape[] {
  const shapes: BodyShape[] = [];
  const head = headOnScreen(avatar, camera, box, FACE_SPHERE);
  if (head) shapes.push({ area: "head", side: null, from: head, to: head, radius: head.radius });
  const scale = avatar.hasModel ? avatar.bodyScale() : 1;
  for (const limb of [...ARM_LIMBS, ...BODY_LIMBS]) {
    const start = avatar.bonePoint(limb.from);
    const end = avatar.bonePoint(limb.to);
    if (!start || !end) continue;
    const from = project(start, camera, box);
    const to = project(end, camera, box);
    if (!from || !to) continue;
    shapes.push({ area: limb.area, side: limb.side, from, to, radius: screenRadius(start, limb.radius * scale, camera, box) });
  }
  return shapes;
}
