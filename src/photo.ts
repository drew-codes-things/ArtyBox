import type * as THREE from "three";
import { NEUTRAL_FACE, type FaceWeights } from "./expression";

export const PHOTO_POSES = ["current", "relaxed", "wave", "tilt", "cheer"] as const;
export type PhotoPose = (typeof PHOTO_POSES)[number];

export const PHOTO_EXPRESSIONS = ["current", "neutral", "happy", "sad", "surprised"] as const;
export type PhotoExpression = (typeof PHOTO_EXPRESSIONS)[number];

export const PHOTO_BACKDROPS = ["scene", "plain", "clear"] as const;
export type PhotoBackdrop = (typeof PHOTO_BACKDROPS)[number];

export interface PhotoLook {
  pose: PhotoPose;
  expression: PhotoExpression;
}

const PHOTO_FACE_STRENGTH = 0.8;

export function photoFace(expression: Exclude<PhotoExpression, "current">): FaceWeights {
  return expression === "neutral" ? { ...NEUTRAL_FACE } : { ...NEUTRAL_FACE, [expression]: PHOTO_FACE_STRENGTH };
}

function parseChoice<Choice extends string>(value: string, choices: readonly Choice[], fallback: Choice): Choice {
  return choices.find((choice) => choice === value) ?? fallback;
}

export const parsePhotoPose = (value: string): PhotoPose => parseChoice(value, PHOTO_POSES, "current");
export const parsePhotoExpression = (value: string): PhotoExpression => parseChoice(value, PHOTO_EXPRESSIONS, "current");
export const parseBackdrop = (value: string): PhotoBackdrop => parseChoice(value, PHOTO_BACKDROPS, "scene");

export interface PoseSnapshot {
  readonly entries: readonly { node: THREE.Object3D; position: THREE.Vector3; rotation: THREE.Quaternion }[];
}

export function capturePose(nodes: readonly THREE.Object3D[]): PoseSnapshot {
  return { entries: nodes.map((node) => ({ node, position: node.position.clone(), rotation: node.quaternion.clone() })) };
}

export function restorePose(snapshot: PoseSnapshot): void {
  for (const { node, position, rotation } of snapshot.entries) {
    node.position.copy(position);
    node.quaternion.copy(rotation);
  }
}

export function photoFileName(taken: Date): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  const day = `${taken.getFullYear()}${pad(taken.getMonth() + 1)}${pad(taken.getDate())}`;
  const time = `${pad(taken.getHours())}${pad(taken.getMinutes())}${pad(taken.getSeconds())}`;
  return `artybox-photo-${day}-${time}.png`;
}
