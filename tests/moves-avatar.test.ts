import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as THREE from "three";
import type { VRMHumanBoneName } from "@pixiv/three-vrm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Avatar } from "../src/avatar";
import { GESTURE_GAP_S } from "../src/cues/gesturegate";
import { EXAMPLE_MOVES } from "../src/moves/examples";
import { installProgressEvent, placeholderVrm } from "./helpers/addon-rig";
import { asVrm0 } from "./helpers/move-rig";

const FRAME = 1 / 60;
const SHRUG = EXAMPLE_MOVES[1];
const STRETCH = EXAMPLE_MOVES[2];

function parse(bytes: Uint8Array): Promise<unknown> {
  return import("three/examples/jsm/loaders/GLTFLoader.js").then(async ({ GLTFLoader }) => {
    const { VRMLoaderPlugin } = await import("@pixiv/three-vrm");
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));
    const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    return new Promise((resolve, reject) => loader.parse(copy, "", resolve, reject));
  });
}

async function loaded(bytes?: Uint8Array, reducedMotion = false): Promise<Avatar> {
  const avatar = new Avatar({ reducedMotion });
  const model = bytes ?? new Uint8Array(readFileSync(join(import.meta.dirname, "..", "public", "avatars", "default.vrm")));
  (avatar as unknown as { loader: { loadAsync(): Promise<unknown> } }).loader.loadAsync = () => parse(model);
  await avatar.loadFromUrl("model.vrm");
  run(avatar, 1);
  return avatar;
}

function run(avatar: Avatar, seconds: number, each: () => void = () => undefined): void {
  for (let frame = 0; frame < Math.round(seconds / FRAME); frame += 1) {
    avatar.update(FRAME);
    each();
  }
}

function joint(avatar: Avatar, bone: VRMHumanBoneName): THREE.Object3D {
  return avatar.vrm!.humanoid.getNormalizedBoneNode(bone)!;
}

function armAngle(avatar: Avatar): number {
  return joint(avatar, "rightUpperArm").quaternion.angleTo(new THREE.Quaternion());
}

function farthestArm(avatar: Avatar, seconds: number): number {
  const rest = joint(avatar, "rightUpperArm").quaternion.clone();
  let farthest = 0;
  run(avatar, seconds, () => (farthest = Math.max(farthest, joint(avatar, "rightUpperArm").quaternion.angleTo(rest))));
  return farthest;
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

describe("a described move on the character", () => {
  it.each([
    ["VRM 1", async () => placeholderVrm()],
    ["VRM 0", async () => asVrm0(await placeholderVrm())],
  ])("plays on a %s model and comes back to rest", async (_version, model) => {
    const avatar = await loaded(await model());
    const rest = armAngle(avatar);
    expect(avatar.playMove(STRETCH)).toBe(true);
    expect(avatar.isGesturing()).toBe(true);
    run(avatar, 2.5);
    const hand = avatar.vrm!.humanoid.getRawBoneNode("rightHand")!.getWorldPosition(new THREE.Vector3());
    expect(hand.y).toBeGreaterThan(avatar.headHeight());
    run(avatar, 8);
    expect(avatar.isGesturing()).toBe(false);
    expect(armAngle(avatar)).toBeCloseTo(rest, 1);
  });

  it("asks the camera for the whole body", async () => {
    const avatar = await loaded();
    avatar.playMove(SHRUG);
    expect(avatar.needsWholeBody()).toBe(true);
  });

  it("is the only gesture while it lasts", async () => {
    const avatar = await loaded();
    expect(avatar.playMove(SHRUG)).toBe(true);
    expect(avatar.playMove(STRETCH)).toBe(false);
    expect(avatar.triggerGesture("check")).toBe(false);
    expect(avatar.playCuedGesture("nod")).toBe(false);
  });

  it("does not start over a gesture", async () => {
    const avatar = await loaded();
    expect(avatar.triggerGesture("nod")).toBe(true);
    expect(avatar.playMove(SHRUG)).toBe(false);
  });

  it("does not play under reduced motion, and ends when it is switched on", async () => {
    const still = await loaded(undefined, true);
    expect(still.playMove(SHRUG)).toBe(false);
    const avatar = await loaded();
    avatar.playMove(STRETCH);
    run(avatar, 1.5);
    avatar.reducedMotion = true;
    run(avatar, 1.2);
    expect(avatar.isGesturing()).toBe(false);
  });

  it("leaves a held body alone, and lets go when the body is taken", async () => {
    const avatar = await loaded();
    avatar.bodyHeld = true;
    expect(avatar.playMove(SHRUG)).toBe(false);
    avatar.bodyHeld = false;
    avatar.playMove(STRETCH);
    run(avatar, 1.5);
    avatar.bodyHeld = true;
    avatar.update(FRAME);
    expect(avatar.isGesturing()).toBe(false);
  });

  it("can be shown only by a loaded character whose body is free", async () => {
    expect(new Avatar({ reducedMotion: false }).canShowMoves()).toBe(false);
    const avatar = await loaded();
    expect(avatar.canShowMoves()).toBe(true);
    avatar.triggerGesture("nod");
    expect(avatar.canShowMoves()).toBe(true);
    avatar.bodyHeld = true;
    expect(avatar.canShowMoves()).toBe(false);
    avatar.bodyHeld = false;
    avatar.reducedMotion = true;
    expect(avatar.canShowMoves()).toBe(false);
    avatar.reducedMotion = false;
    avatar.addUserClip("still", new THREE.AnimationClip("still", 1, [new THREE.QuaternionKeyframeTrack(`${joint(avatar, "head").name}.quaternion`, [0, 1], [0, 0, 0, 1, 0, 0, 0, 1])]));
    avatar.playUserClip("still");
    expect(avatar.canShowMoves()).toBe(true);
    avatar.playUserClip("still", { loop: true, holdsStill: false, calm: false });
    expect(avatar.canShowMoves()).toBe(false);
    avatar.reserveLoad();
    avatar.stopClips();
    expect(avatar.canShowMoves()).toBe(false);
  });

  it("ends when it is stopped", async () => {
    const avatar = await loaded();
    const rest = armAngle(avatar);
    avatar.playMove(STRETCH);
    run(avatar, 1.5);
    avatar.stopMove();
    run(avatar, 1.2);
    expect(avatar.isGesturing()).toBe(false);
    expect(armAngle(avatar)).toBeCloseTo(rest, 1);
    expect(farthestArm(avatar, 2)).toBeLessThan(0.1);
  });

  it("ends when the character is taken away", async () => {
    const avatar = await loaded();
    avatar.playMove(STRETCH);
    run(avatar, 1);
    avatar.dispose();
    expect(avatar.isGesturing()).toBe(false);
  });

  it("gives way to an animation", async () => {
    const avatar = await loaded();
    avatar.playMove(STRETCH);
    avatar.addUserClip("still", new THREE.AnimationClip("still", 1, [new THREE.QuaternionKeyframeTrack(`${joint(avatar, "head").name}.quaternion`, [0, 1], [0, 0, 0, 1, 0, 0, 0, 1])]));
    expect(avatar.playUserClip("still")).toBe(true);
    expect((avatar as unknown as { moves: { active: boolean } }).moves.active).toBe(false);
  });

  it("is spaced out like a cued gesture when a reply asks", async () => {
    const avatar = await loaded();
    expect(avatar.playCuedMove(SHRUG)).toBe(true);
    run(avatar, 5);
    expect(avatar.playCuedMove(STRETCH)).toBe(false);
    run(avatar, GESTURE_GAP_S);
    expect(avatar.playCuedMove(SHRUG)).toBe(false);
    expect(avatar.playCuedMove(STRETCH)).toBe(true);
  });
});

describe("a move while the camera director walks the character", () => {
  it("adds its crouch on top of the walking legs without piling up", async () => {
    const avatar = await loaded();
    const leg = joint(avatar, "leftUpperLeg");
    let farthest = 0;
    avatar.playMove(EXAMPLE_MOVES[5]);
    for (let frame = 0; frame < 900; frame += 1) {
      avatar.releasePose();
      leg.rotation.x = 0.3;
      avatar.update(FRAME);
      farthest = Math.max(farthest, leg.quaternion.angleTo(new THREE.Quaternion()));
    }
    expect(avatar.isGesturing()).toBe(false);
    expect(farthest).toBeLessThan(0.75);
    expect(leg.rotation.x).toBeCloseTo(0.3);
    expect(leg.rotation.z).toBeCloseTo(0);
  });
});
