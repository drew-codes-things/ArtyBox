import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, type VRMHumanBoneName } from "@pixiv/three-vrm";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Avatar } from "../src/avatar";
import { SpeechMotion, motionSlot } from "../src/speechmotion";
import { SpeechOverlay } from "../src/speechoverlay";
import { installProgressEvent, placeholderVrm } from "./helpers/addon-rig";

const FRAME = 1 / 60;
const ARM_BONES: VRMHumanBoneName[] = ["leftUpperArm", "rightUpperArm", "leftLowerArm", "rightLowerArm"];

interface Internals {
  loader: { loadAsync: (url: string) => Promise<unknown> };
  clips: Map<string, THREE.AnimationClip>;
}

function parse(bytes: Uint8Array): Promise<unknown> {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Promise((resolve, reject) => loader.parse(copy, "", resolve, reject));
}

async function loaded(bytes?: Uint8Array): Promise<Avatar> {
  const avatar = new Avatar({ reducedMotion: false });
  const model = bytes ?? (await placeholderVrm());
  (avatar as unknown as Internals).loader.loadAsync = () => parse(model);
  await avatar.loadFromUrl("model.vrm");
  return avatar;
}

function talk(avatar: Avatar, frames: number, each: (frame: number) => void = () => undefined): void {
  avatar.setState("speaking");
  for (let frame = 0; frame < frames; frame += 1) {
    avatar.setSpeech(frame % 24 < 9 ? 0.7 : 0, "");
    avatar.update(FRAME);
    each(frame);
  }
}

function angles(avatar: Avatar, bones: VRMHumanBoneName[] = ARM_BONES): number[] {
  return bones.flatMap((bone) => {
    const node = avatar.vrm!.humanoid.getNormalizedBoneNode(bone);
    return node ? [node.rotation.x, node.rotation.y, node.rotation.z] : [];
  });
}

function apart(first: number[], second: number[]): number {
  return first.reduce((widest, value, index) => Math.max(widest, Math.abs(value - second[index])), 0);
}

function holdIdle(avatar: Avatar): THREE.Object3D {
  const arm = avatar.vrm!.humanoid.getNormalizedBoneNode("rightUpperArm")!;
  const held = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 1.2)).toArray();
  const clip = new THREE.AnimationClip("idle", 1, [new THREE.QuaternionKeyframeTrack(`${arm.name}.quaternion`, [0, 1], [...held, ...held])]);
  (avatar as unknown as Internals).clips.set("idle", clip);
  expect(avatar.playClip("idle", true)).toBe(true);
  return arm;
}

function headTravel(avatar: Avatar): number {
  const head = avatar.vrm!.humanoid.getNormalizedBoneNode("head")!;
  let farthest = 0;
  avatar.setState("speaking");
  for (let frame = 0; frame < 300; frame += 1) {
    avatar.setSpeech(0, "");
    avatar.update(FRAME);
    farthest = Math.max(farthest, Math.abs(head.rotation.x));
  }
  return farthest;
}

function widestGap(moving: Avatar, still: Avatar, frames: number): number {
  let widest = 0;
  const seen: number[][] = [];
  talk(still, frames, () => seen.push(angles(still)));
  talk(moving, frames, (frame) => (widest = Math.max(widest, apart(angles(moving), seen[frame]))));
  return widest;
}

beforeEach(() => {
  installProgressEvent();
  vi.stubGlobal("self", globalThis);
  vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1, close: () => undefined }));
  vi.spyOn(Math, "random").mockReturnValue(0.5);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the overlay on a model whose frame is mirrored", () => {
  it.each([
    [false, 1],
    [true, -1],
  ])("turns the pitch and roll over when mirrored is %s", (mirrored, sign) => {
    const node = new THREE.Object3D();
    const motion = new SpeechMotion(1);
    const overlay = new SpeechOverlay(motion);
    overlay.attach({ humanoid: { getNormalizedBoneNode: (bone: string) => (bone === "head" ? node : null) } } as never, mirrored);
    motion.offsets[motionSlot("head", "x")] = 0.1;
    motion.offsets[motionSlot("head", "y")] = 0.05;
    motion.offsets[motionSlot("head", "z")] = 0.02;
    motion.moving = true;
    overlay.apply();
    expect(node.rotation.x).toBeCloseTo(sign * 0.1, 6);
    expect(node.rotation.y).toBeCloseTo(0.05, 6);
    expect(node.rotation.z).toBeCloseTo(sign * 0.02, 6);
    overlay.restore();
    expect(node.quaternion.w).toBeCloseTo(1, 9);
  });
});

describe("the body of a speaking character", () => {
  it("moves the arms with the voice on top of the idle pose and returns", async () => {
    const moving = await loaded();
    const still = await loaded();
    still.bodyMotionStrength = 0;
    expect(widestGap(moving, still, 600)).toBeGreaterThan(0.05);
    for (const avatar of [moving, still]) {
      avatar.setState("listening");
      for (let frame = 0; frame < 120; frame += 1) avatar.update(FRAME);
    }
    expect(apart(angles(moving), angles(still))).toBeLessThan(1e-6);
  });

  it("does nothing under reduced motion", async () => {
    const reduced = await loaded();
    const still = await loaded();
    reduced.reducedMotion = true;
    still.reducedMotion = true;
    still.bodyMotionStrength = 0;
    expect(widestGap(reduced, still, 300)).toBeLessThan(1e-9);
  });

  it("gives way to a gesture, to a clip and to a held body", async () => {
    const playStillClip = (avatar: Avatar): void => {
      const head = avatar.vrm!.humanoid.getNormalizedBoneNode("head")!;
      const level = new THREE.Quaternion().toArray();
      const clip = new THREE.AnimationClip("pose", 1, [new THREE.QuaternionKeyframeTrack(`${head.name}.quaternion`, [0, 1], [...level, ...level])]);
      avatar.addUserClip("pose", clip);
      expect(avatar.playUserClip("pose")).toBe(true);
    };
    for (const giveWay of [(avatar: Avatar) => void avatar.triggerGesture("wave"), playStillClip, (avatar: Avatar) => void (avatar.bodyHeld = true)]) {
      const moving = await loaded();
      const still = await loaded();
      still.bodyMotionStrength = 0;
      talk(moving, 200);
      talk(still, 200);
      giveWay(moving);
      giveWay(still);
      talk(moving, 60);
      talk(still, 60);
      expect(apart(angles(moving), angles(still))).toBeLessThan(0.005);
    }
  });

  it("settles quickly when speech is stopped", async () => {
    const moving = await loaded();
    const still = await loaded();
    still.bodyMotionStrength = 0;
    talk(moving, 200);
    talk(still, 200);
    moving.stopSpeechMotion();
    for (const avatar of [moving, still]) {
      avatar.setState("listening");
      for (let frame = 0; frame < 30; frame += 1) avatar.update(FRAME);
    }
    expect(apart(angles(moving), angles(still))).toBeLessThan(0.005);
  });

  it("moves again after a gesture that has no clip while the idle clip plays", async () => {
    const avatar = await loaded();
    const arm = holdIdle(avatar);
    expect(avatar.triggerGesture("tilt")).toBe(true);
    talk(avatar, 120);
    let farthest = 0;
    talk(avatar, 600, () => (farthest = Math.max(farthest, Math.abs(arm.rotation.z - 1.2))));
    expect(farthest).toBeGreaterThan(0.03);
    expect(avatar.triggerGesture("tilt")).toBe(true);
  });

  it("keeps the slow nod only when body movement is off", async () => {
    const off = await loaded();
    const normal = await loaded();
    off.bodyMotionStrength = 0;
    expect(headTravel(off)).toBeGreaterThan(0.015);
    expect(headTravel(normal)).toBeLessThan(0.005);
  });

  it("drops the current beat as soon as thinking starts", async () => {
    const avatar = await loaded();
    const { speechBody } = avatar as unknown as { speechBody: SpeechOverlay };
    avatar.setState("speaking");
    for (let frame = 0; frame < 300 && !speechBody.motion.beatName; frame += 1) {
      avatar.setSpeech(frame % 24 < 9 ? 0.7 : 0, "");
      avatar.update(FRAME);
    }
    expect(speechBody.motion.beatName).not.toBeNull();
    avatar.setState("thinking");
    avatar.update(FRAME);
    expect(speechBody.motion.beatName).toBeNull();
  });

  it("turns the movement over for a model whose frame is mirrored", async () => {
    const avatar = new Avatar({ reducedMotion: false });
    const model = await placeholderVrm();
    (avatar as unknown as Internals).loader.loadAsync = async () => {
      const gltf = (await parse(model)) as { userData: { vrm: { humanoid: { getNormalizedBoneNode(bone: string): THREE.Object3D } } } };
      gltf.userData.vrm.humanoid.getNormalizedBoneNode("rightLowerArm").position.x *= -1;
      return gltf;
    };
    await avatar.loadFromUrl("model.vrm");
    const { speechBody } = avatar as unknown as { speechBody: SpeechOverlay };
    speechBody.motion.offsets[motionSlot("head", "x")] = 0.1;
    speechBody.motion.moving = true;
    speechBody.apply();
    expect(avatar.vrm!.humanoid.getNormalizedBoneNode("head")!.rotation.x).toBeCloseTo(-0.1, 6);
  });

  it("does not pile up over an idle clip that holds still", async () => {
    const avatar = await loaded();
    const arm = holdIdle(avatar);
    let farthest = 0;
    talk(avatar, 1200, () => (farthest = Math.max(farthest, Math.abs(arm.rotation.z - 1.2))));
    expect(farthest).toBeGreaterThan(0.03);
    expect(farthest).toBeLessThan(0.17);
    avatar.setState("listening");
    for (let frame = 0; frame < 120; frame += 1) avatar.update(FRAME);
    expect(arm.rotation.z).toBeCloseTo(1.2, 6);
  });

  it("never lets a clip take the moved pose as its rest", async () => {
    const avatar = await loaded();
    const head = avatar.vrm!.humanoid.getNormalizedBoneNode("head")!;
    const { speechBody } = avatar as unknown as { speechBody: SpeechOverlay };
    speechBody.motion.offsets[motionSlot("head", "x")] = 0.1;
    speechBody.motion.moving = true;
    speechBody.apply();
    const turned = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.4, 0)).toArray();
    (avatar as unknown as Internals).clips.set("nod", new THREE.AnimationClip("nod", 1, [new THREE.QuaternionKeyframeTrack(`${head.name}.quaternion`, [0, 1], [...turned, ...turned])]));
    avatar.playClip("nod", true);
    avatar.stopClips();
    expect(head.rotation.x).toBeCloseTo(0, 6);
  });

  it("copes with a model that lacks some bones", async () => {
    const avatar = await loaded();
    const humanoid = avatar.vrm!.humanoid;
    const find = humanoid.getNormalizedBoneNode.bind(humanoid);
    const missing = new Set<string>(["chest", "neck", "leftShoulder", "rightShoulder", "leftLowerArm", "rightLowerArm"]);
    vi.spyOn(humanoid, "getNormalizedBoneNode").mockImplementation((bone) => (missing.has(bone) ? null : find(bone)));
    (avatar as unknown as { speechBody: { attach(vrm: unknown, mirrored: boolean): void } }).speechBody.attach(avatar.vrm, false);
    expect(() => talk(avatar, 600)).not.toThrow();
    expect(angles(avatar, ["head", "rightUpperArm"]).every(Number.isFinite)).toBe(true);
  });

  it.each(["placeholder", "default"])("never carries a hand toward or behind the %s body", async (name) => {
    const bytes = new Uint8Array(readFileSync(join(import.meta.dirname, "..", "public", "avatars", `${name}.vrm`)));
    const moving = await loaded(bytes);
    const still = await loaded(bytes);
    moving.bodyMotionStrength = 1.5;
    still.bodyMotionStrength = 0;
    const hands = (avatar: Avatar): THREE.Vector3[] => {
      avatar.vrm!.scene.updateMatrixWorld(true);
      return (["leftHand", "rightHand"] as const).map((bone) => avatar.vrm!.humanoid.getNormalizedBoneNode(bone)!.getWorldPosition(new THREE.Vector3()));
    };
    const rest: THREE.Vector3[][] = [];
    talk(still, 1800, () => rest.push(hands(still)));
    let inward = 0;
    let backward = 0;
    let forward = 0;
    talk(moving, 1800, (frame) => {
      hands(moving).forEach((hand, side) => {
        inward = Math.max(inward, Math.abs(rest[frame][side].x) - Math.abs(hand.x));
        backward = Math.max(backward, rest[frame][side].z - hand.z);
        forward = Math.max(forward, hand.z - rest[frame][side].z);
      });
    });
    expect(forward).toBeGreaterThan(0.02);
    expect(inward).toBeLessThan(0.02);
    expect(backward).toBeLessThan(0.02);
  }, 60_000);
});
