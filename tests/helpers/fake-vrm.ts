import * as THREE from "three";
import { vi } from "vitest";
import { Avatar } from "../../src/avatar";

const BONES = [
  "hips", "spine", "chest", "neck", "head",
  "leftUpperArm", "leftLowerArm", "leftHand", "rightUpperArm", "rightLowerArm", "rightHand",
];

export function fakeVrm(without: readonly string[] = []) {
  const scene = new THREE.Group();
  const nodes = new Map(BONES.filter((name) => !without.includes(name)).map((name) => [name, new THREE.Object3D()]));
  for (const node of nodes.values()) scene.add(node);
  nodes.get("hips")?.position.setY(0.9);
  const weights = new Map<string, number>();
  const vrm = {
    scene,
    meta: { metaVersion: "1" },
    humanoid: {
      humanBones: Object.fromEntries([...nodes].map(([name, node]) => [name, { node }])),
      normalizedHumanBones: Object.fromEntries([...BONES, "jaw"].map((name) => [name, {}])),
      getNormalizedBoneNode: (name: string) => nodes.get(name) ?? null,
      getRawBoneNode: (name: string) => nodes.get(name) ?? null,
    },
    expressionManager: {
      getValue: (name: string) => weights.get(name) ?? null,
      setValue: (name: string, value: number) => void weights.set(name, value),
    },
    springBoneManager: { reset: vi.fn() },
    update: vi.fn(),
  };
  const bone = (name: string): THREE.Object3D => nodes.get(name)!;
  return { vrm, bone, weights };
}

export function adoptFake(avatar: Avatar, fake = fakeVrm()) {
  (avatar as unknown as { adopt: (vrm: unknown) => void }).adopt(fake.vrm);
  return fake;
}

export function runningClip(avatar: Avatar, name = "idle"): void {
  avatar.addUserClip(name, new THREE.AnimationClip(name, 10, [new THREE.NumberKeyframeTrack(".visible", [0, 10], [1, 1])]));
  if (!avatar.playUserClip(name)) throw new Error("the fake clip did not start");
}
