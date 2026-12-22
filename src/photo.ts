import type * as THREE from "three";
import type { FaceWeights } from "./expression";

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
export const PHOTO_NEUTRAL_FACE: FaceWeights = { happy: 0, sad: 0, surprised: 0 };

export function photoFace(expression: Exclude<PhotoExpression, "current">): FaceWeights {
  return expression === "neutral" ? { ...PHOTO_NEUTRAL_FACE } : { ...PHOTO_NEUTRAL_FACE, [expression]: PHOTO_FACE_STRENGTH };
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

const CHANNELS_PER_PIXEL = 4;
const ALPHA_CHANNEL = 3;

export function hasVisiblePixels(rgba: ArrayLike<number>): boolean {
  for (let index = ALPHA_CHANNEL; index < rgba.length; index += CHANNELS_PER_PIXEL) {
    if (rgba[index] !== 0) return true;
  }
  return false;
}

export interface PictureSource {
  contextLost(): boolean;
  pixels(): ArrayLike<number> | null;
  encode(): Promise<Blob | null>;
}

export async function takePicture(source: PictureSource): Promise<Blob> {
  if (source.contextLost()) throw new Error("the 3D view has lost its graphics context");
  const pixels = source.pixels();
  if (!pixels) throw new Error("the picture could not be checked");
  if (!hasVisiblePixels(pixels)) throw new Error("the picture came out empty");
  const blob = await source.encode();
  if (!blob) throw new Error("the browser returned no image");
  return blob;
}

export function photoFileName(taken: Date): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  const day = `${taken.getFullYear()}${pad(taken.getMonth() + 1)}${pad(taken.getDate())}`;
  const time = `${pad(taken.getHours())}${pad(taken.getMinutes())}${pad(taken.getSeconds())}`;
  return `artybox-photo-${day}-${time}.png`;
}
