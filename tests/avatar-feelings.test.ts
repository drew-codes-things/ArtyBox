import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRMLoaderPlugin } from "@pixiv/three-vrm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Avatar } from "../src/avatar";
import { GESTURE_GAP_S } from "../src/cues/gesturegate";
import { installProgressEvent } from "./helpers/addon-rig";

const FRAME = 1 / 60;
const WAITING_STEP = 0.1;
const MODEL = new Uint8Array(readFileSync(join(import.meta.dirname, "..", "public", "avatars", "default.vrm")));

function parse(): Promise<unknown> {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const copy = MODEL.buffer.slice(MODEL.byteOffset, MODEL.byteOffset + MODEL.byteLength) as ArrayBuffer;
  return new Promise((resolve, reject) => loader.parse(copy, "", resolve, reject));
}

async function loaded(reducedMotion = false): Promise<Avatar> {
  const avatar = new Avatar({ reducedMotion });
  (avatar as unknown as { loader: { loadAsync(): Promise<unknown> } }).loader.loadAsync = parse;
  await avatar.loadFromUrl("model.vrm");
  return avatar;
}

function run(avatar: Avatar, seconds: number, each: () => void = () => undefined): void {
  for (let frame = 0; frame < Math.round(seconds / FRAME); frame += 1) {
    avatar.update(FRAME);
    each();
  }
}

function letPass(avatar: Avatar, seconds: number): void {
  for (let step = 0; step < seconds / WAITING_STEP; step += 1) avatar.update(WAITING_STEP);
}

function weight(avatar: Avatar, name: string): number {
  return avatar.vrm!.expressionManager!.getValue(name) ?? NaN;
}

beforeEach(() => {
  installProgressEvent();
  vi.stubGlobal("self", globalThis);
  vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1, close: () => undefined }));
});

afterEach(() => vi.unstubAllGlobals());

describe("the face of the default character", () => {
  it("blends in, stays small while speaking and leaves the mouth shapes at full size", async () => {
    const avatar = await loaded();
    avatar.setFeeling({ emotion: "laughing", strength: 1 });
    avatar.update(FRAME);
    expect(weight(avatar, "happy")).toBeLessThan(0.3);
    run(avatar, 1);
    expect(weight(avatar, "happy")).toBeCloseTo(1, 2);
    avatar.setState("speaking");
    avatar.setMouth({ aa: 0.9, ih: 0, ou: 0, ee: 0, oh: 0 });
    run(avatar, 1);
    expect(weight(avatar, "happy")).toBeCloseTo(0.5, 2);
    const mouthShape = avatar.vrm!.expressionManager!.getExpression("aa")!;
    const applied = vi.spyOn(mouthShape, "applyWeight");
    avatar.update(FRAME);
    expect(applied).toHaveBeenCalledWith({ multiplier: 1 });
    expect(weight(avatar, "aa")).toBeCloseTo(0.9);
    avatar.setFeeling({ emotion: "neutral", strength: 0 });
    run(avatar, 1);
    expect(weight(avatar, "happy")).toBe(0);
  });
});

describe("a gesture asked for by the reply", () => {
  it.each([
    ["nod", "x"],
    ["shake", "y"],
  ] as const)("moves the head for a %s and comes back", async (name, axis) => {
    const avatar = await loaded();
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const head = avatar.vrm!.humanoid.getNormalizedBoneNode("head")!;
    run(avatar, 1);
    expect(avatar.playCuedGesture(name)).toBe(true);
    let farthest = 0;
    run(avatar, 1.4, () => (farthest = Math.max(farthest, Math.abs(head.rotation[axis]))));
    vi.restoreAllMocks();
    expect(farthest).toBeGreaterThan(0.05);
  });

  it("waits for the body, keeps its distance and never repeats the last gesture", async () => {
    const avatar = await loaded();
    run(avatar, 0.1);
    expect(avatar.triggerGesture("tilt")).toBe(true);
    expect(avatar.playCuedGesture("nod")).toBe(false);
    run(avatar, 1.5);
    avatar.bodyHeld = true;
    expect(avatar.playCuedGesture("nod")).toBe(false);
    avatar.bodyHeld = false;
    expect(avatar.playCuedGesture("nod")).toBe(true);
    run(avatar, GESTURE_GAP_S - 1);
    expect(avatar.playCuedGesture("shake")).toBe(false);
    run(avatar, 1.1);
    expect(avatar.playCuedGesture("nod")).toBe(false);
    avatar.addUserClip("dance", new THREE.AnimationClip("dance", 60, [new THREE.NumberKeyframeTrack(".visible", [0, 60], [1, 1])]));
    avatar.playUserClip("dance");
    expect(avatar.playCuedGesture("shake")).toBe(false);
    avatar.stopClips();
    expect(avatar.playCuedGesture("shake")).toBe(true);
  });

  it.each(["tilt", "nod", "wave"] as const)("may repeat a %s that the app played itself", async (name) => {
    const avatar = await loaded();
    expect(avatar.triggerGesture(name)).toBe(true);
    run(avatar, 2.3);
    if (name === "wave") letPass(avatar, 45);
    expect(avatar.playCuedGesture(name)).toBe(true);
    run(avatar, 3);
    letPass(avatar, name === "wave" ? 45 : GESTURE_GAP_S);
    avatar.triggerGesture("check");
    run(avatar, 1.7);
    expect(avatar.playCuedGesture(name)).toBe(false);
  });

  it("starts a newly loaded character with a plain face", async () => {
    const avatar = await loaded();
    avatar.setFeeling({ emotion: "happy", strength: 1 });
    run(avatar, 1);
    await avatar.loadFromUrl("again.vrm");
    avatar.setFeeling({ emotion: "neutral", strength: 0 });
    avatar.update(FRAME);
    expect(weight(avatar, "happy")).toBe(0);
  });

  it("does not play with reduced motion, while the face still changes", async () => {
    const avatar = await loaded(true);
    expect(avatar.playCuedGesture("nod")).toBe(false);
    avatar.setFeeling({ emotion: "sad", strength: 1 });
    run(avatar, 1);
    expect(weight(avatar, "sad")).toBeGreaterThan(0.5);
  });
});
