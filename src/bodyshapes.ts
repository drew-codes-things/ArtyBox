import * as THREE from "three";
import type { Avatar } from "./avatar";
import type { BadgeSpot, HeadOnScreen } from "./badgeplace";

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

function project(world: THREE.Vector3, camera: THREE.Camera, box: ScreenBox): BadgeSpot | null {
  const point = world.clone().project(camera);
  if (point.z < -1 || point.z > 1) return null;
  return { x: box.left + ((point.x + 1) / 2) * box.width, y: box.top + ((1 - point.y) / 2) * box.height };
}

function screenRadius(world: THREE.Vector3, radius: number, camera: THREE.Camera, box: ScreenBox): number {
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
