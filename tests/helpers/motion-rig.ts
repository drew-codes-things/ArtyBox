import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, type VRM, type VRMHumanBoneName } from "@pixiv/three-vrm";
import { VRMAnimationLoaderPlugin, createVRMAnimationClip, type VRMAnimation } from "@pixiv/three-vrm-animation";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { installProgressEvent } from "./addon-rig";

export const PUBLIC_DIR = join(import.meta.dirname, "..", "..", "public");
export const CHARACTERS = ["default", "placeholder"] as const;
export type CharacterName = (typeof CHARACTERS)[number];

const JSON_CHUNK_START = 20;
const SLICE_HEIGHT = 0.02;
const SAMPLES_PER_GROUP = 260;
const SIDES = ["left", "right"] as const;
export type Side = (typeof SIDES)[number];
const DIGITS = ["ThumbMetacarpal", "ThumbProximal", "ThumbDistal", "IndexProximal", "IndexIntermediate", "IndexDistal", "MiddleProximal", "MiddleIntermediate", "MiddleDistal", "RingProximal", "RingIntermediate", "RingDistal", "LittleProximal", "LittleIntermediate", "LittleDistal"];
export const BODY_BONES: VRMHumanBoneName[] = ["hips", "spine", "chest", "upperChest", "neck", "head", "leftUpperLeg", "rightUpperLeg", "leftLowerLeg", "rightLowerLeg"];

interface Vertex {
  mesh: THREE.Mesh;
  index: number;
}

interface Slice {
  hull: [number, number][];
}

export interface Character {
  vrm: VRM;
  restInverse: Map<VRMHumanBoneName, THREE.Matrix4>;
  restMatrix: Map<VRMHumanBoneName, THREE.Matrix4>;
  body: Map<VRMHumanBoneName, Map<number, Slice>>;
  hands: Record<Side, Vertex[]>;
}

function glbWithoutTextures(bytes: Buffer): ArrayBuffer {
  const jsonLength = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.toString("utf8", JSON_CHUNK_START, JSON_CHUNK_START + jsonLength));
  delete json.images;
  delete json.textures;
  delete json.samplers;
  json.materials = (json.materials ?? []).map((material: { name?: string }) => ({ name: material.name }));
  const rest = bytes.subarray(JSON_CHUNK_START + jsonLength);
  const text = Buffer.from(JSON.stringify(json), "utf8");
  const padded = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const header = Buffer.from(bytes.subarray(0, JSON_CHUNK_START));
  header.writeUInt32LE(JSON_CHUNK_START + padded.length + rest.length, 8);
  header.writeUInt32LE(padded.length, 12);
  const out = Buffer.concat([header, padded, rest]);
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}

function parse(data: ArrayBuffer): Promise<{ userData: Record<string, unknown> }> {
  installProgressEvent();
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  loader.register((parser) => new VRMAnimationLoaderPlugin(parser));
  return new Promise((resolve, reject) => loader.parse(data, "", resolve, reject));
}

function humanoidOwner(vrm: VRM): (node: THREE.Object3D | null) => VRMHumanBoneName | null {
  const names = new Map<THREE.Object3D, VRMHumanBoneName>();
  for (const [name, bone] of Object.entries(vrm.humanoid.humanBones)) if (bone) names.set(bone.node, name as VRMHumanBoneName);
  return (node) => {
    for (let current = node; current; current = current.parent) {
      const found = names.get(current);
      if (found) return found;
    }
    return null;
  };
}

function dominantBone(mesh: THREE.Mesh, index: number): THREE.Object3D {
  const skinned = mesh as THREE.SkinnedMesh;
  if (!skinned.isSkinnedMesh) return mesh;
  const joints = skinned.geometry.getAttribute("skinIndex");
  const weights = skinned.geometry.getAttribute("skinWeight");
  let best = 0;
  for (let slot = 1; slot < 4; slot += 1) if (weights.getComponent(index, slot) > weights.getComponent(index, best)) best = slot;
  return skinned.skeleton.bones[joints.getComponent(index, best)];
}

export function vertexPosition(vertex: Vertex, target: THREE.Vector3): THREE.Vector3 {
  vertex.mesh.getVertexPosition(vertex.index, target);
  return target.applyMatrix4(vertex.mesh.matrixWorld);
}

function cross(origin: [number, number], a: [number, number], b: [number, number]): number {
  return (a[0] - origin[0]) * (b[1] - origin[1]) - (a[1] - origin[1]) * (b[0] - origin[0]);
}

function convexHull(points: [number, number][]): [number, number][] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (input: [number, number][]) => {
    const out: [number, number][] = [];
    for (const point of input) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], point) <= 0) out.pop();
      out.push(point);
    }
    out.pop();
    return out;
  };
  return [...half(sorted), ...half([...sorted].reverse())];
}

function depthInside(hull: [number, number][], x: number, z: number): number {
  if (hull.length < 3) return 0;
  let depth = Infinity;
  for (let index = 0; index < hull.length; index += 1) {
    const a = hull[index];
    const b = hull[(index + 1) % hull.length];
    const distance = cross(a, b, [x, z]) / Math.hypot(b[0] - a[0], b[1] - a[1]);
    depth = Math.min(depth, distance);
    if (depth <= 0) return 0;
  }
  return depth;
}

function spread<Item>(items: Item[], count: number): Item[] {
  const step = Math.max(1, items.length / count);
  return Array.from({ length: Math.min(count, items.length) }, (_, index) => items[Math.floor(index * step)]);
}

function measureShape(vrm: VRM): Pick<Character, "body" | "hands"> {
  const owner = humanoidOwner(vrm);
  const clouds = new Map<VRMHumanBoneName, Map<number, [number, number][]>>();
  const hands: Record<Side, Vertex[]> = { left: [], right: [] };
  const forearms: Record<Side, Vertex[]> = { left: [], right: [] };
  const point = new THREE.Vector3();
  vrm.scene.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (let index = 0; index < mesh.geometry.getAttribute("position").count; index += 1) {
      const bone = owner(dominantBone(mesh, index));
      if (!bone) continue;
      const vertex = { mesh, index };
      for (const side of SIDES) {
        if (bone === `${side}Hand` || DIGITS.some((digit) => bone === `${side}${digit}`)) hands[side].push(vertex);
        const wrist = vrm.humanoid.getRawBoneNode(`${side}Hand`)!.getWorldPosition(new THREE.Vector3());
        if (bone === `${side}LowerArm` && vertexPosition(vertex, point).distanceTo(wrist) < 0.09) forearms[side].push(vertex);
      }
      if (!BODY_BONES.includes(bone)) continue;
      vertexPosition(vertex, point);
      const slices = clouds.get(bone) ?? new Map<number, [number, number][]>();
      clouds.set(bone, slices);
      const key = Math.floor(point.y / SLICE_HEIGHT);
      const slice = slices.get(key) ?? [];
      slices.set(key, slice);
      slice.push([point.x, point.z]);
    }
  });
  const body = new Map([...clouds].map(([bone, slices]) => [bone, new Map([...slices].map(([key, points]) => [key, { hull: convexHull(points) }]))]));
  for (const side of SIDES) hands[side] = [...spread(hands[side], SAMPLES_PER_GROUP), ...spread(forearms[side], SAMPLES_PER_GROUP / 3)];
  return { body, hands };
}

export async function loadCharacter(name: CharacterName): Promise<Character> {
  const gltf = await parse(glbWithoutTextures(readFileSync(join(PUBLIC_DIR, "avatars", `${name}.vrm`))));
  const vrm = gltf.userData.vrm as VRM;
  vrm.scene.updateMatrixWorld(true);
  const restMatrix = new Map<VRMHumanBoneName, THREE.Matrix4>();
  const restInverse = new Map<VRMHumanBoneName, THREE.Matrix4>();
  for (const bone of Object.keys(vrm.humanoid.humanBones) as VRMHumanBoneName[]) {
    const node = vrm.humanoid.getRawBoneNode(bone);
    if (!node) continue;
    restMatrix.set(bone, node.matrixWorld.clone());
    restInverse.set(bone, node.matrixWorld.clone().invert());
  }
  return { vrm, restMatrix, restInverse, ...measureShape(vrm) };
}

export async function loadAnimation(path: string): Promise<VRMAnimation> {
  const bytes = readFileSync(path);
  const gltf = await parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  return (gltf.userData.vrmAnimations as VRMAnimation[])[0];
}

export interface Playback {
  clip: THREE.AnimationClip;
  seek(time: number): void;
  close(): void;
}

export function playback(character: Character, animation: VRMAnimation): Playback {
  const { vrm } = character;
  const clip = createVRMAnimationClip(animation, vrm);
  const mixer = new THREE.AnimationMixer(vrm.scene);
  const action = mixer.clipAction(clip);
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  return {
    clip,
    seek(time: number) {
      action.reset();
      action.play();
      mixer.setTime(time);
      vrm.humanoid.update();
      vrm.scene.updateMatrixWorld(true);
    },
    close() {
      mixer.stopAllAction();
      mixer.uncacheRoot(vrm.scene);
      vrm.humanoid.update();
      vrm.scene.updateMatrixWorld(true);
    },
  };
}

export function bonePosition(character: Character, bone: VRMHumanBoneName): THREE.Vector3 {
  return character.vrm.humanoid.getRawBoneNode(bone)!.getWorldPosition(new THREE.Vector3());
}

export interface Penetration {
  depth: number;
  side: Side;
  into: VRMHumanBoneName;
}

export function deepestPenetration(character: Character): Penetration {
  let worst: Penetration = { depth: 0, side: "left", into: "hips" };
  const point = new THREE.Vector3();
  const query = new THREE.Vector3();
  const toRest = new Map<VRMHumanBoneName, THREE.Matrix4>();
  for (const bone of character.body.keys()) {
    const posed = character.vrm.humanoid.getRawBoneNode(bone)!.matrixWorld;
    toRest.set(bone, character.restMatrix.get(bone)!.clone().multiply(posed.clone().invert()));
  }
  for (const side of SIDES) {
    for (const vertex of character.hands[side]) {
      vertexPosition(vertex, point);
      for (const [bone, slices] of character.body) {
        query.copy(point).applyMatrix4(toRest.get(bone)!);
        const slice = slices.get(Math.floor(query.y / SLICE_HEIGHT));
        if (!slice) continue;
        const depth = depthInside(slice.hull, query.x, query.z);
        if (depth > worst.depth) worst = { depth, side, into: bone };
      }
    }
  }
  return worst;
}
