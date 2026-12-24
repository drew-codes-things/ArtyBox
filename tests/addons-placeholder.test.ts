import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRMLoaderPlugin } from "@pixiv/three-vrm";
import { VRMAnimationLoaderPlugin, type VRMAnimation } from "@pixiv/three-vrm-animation";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { Avatar } from "../src/avatar";
import { installPictureLoading, installProgressEvent } from "./helpers/addon-rig";

interface GltfResult {
  scene: THREE.Group;
  userData: Record<string, unknown>;
}

interface AvatarInternals {
  loader: { loadAsync: (url: string) => Promise<GltfResult> };
}

const PLACEHOLDER_SCRIPT = "../scripts/make-placeholder-vrm.mjs";
const HAT_FILE = join(import.meta.dirname, "..", "examples", "addons", "Items", "top-hat.glb");
const HAT_ATTACH = { bone: "head", position: [0, 0.2, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: 1 };

function parseGlb(bytes: Uint8Array): Promise<GltfResult> {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Promise((resolve, reject) => loader.parse(copy, "", (gltf) => resolve(gltf as unknown as GltfResult), reject));
}

let placeholder: Uint8Array;

beforeAll(installProgressEvent);
beforeAll(installPictureLoading);
beforeAll(async () => {
  const module = (await import(PLACEHOLDER_SCRIPT)) as { buildPlaceholderVrm(): Uint8Array };
  placeholder = module.buildPlaceholderVrm();
});

async function loadedAvatar(): Promise<Avatar> {
  const avatar = new Avatar({ reducedMotion: false });
  (avatar as unknown as AvatarInternals).loader.loadAsync = () => parseGlb(placeholder);
  expect(await avatar.loadFromUrl("placeholder.vrm")).toBe(true);
  return avatar;
}

describe("the look of a loaded character", () => {
  it("moves on each time a character file is adopted", async () => {
    const avatar = await loadedAvatar();
    vi.spyOn(avatar, "applyVisibilityRules").mockImplementation(() => undefined);
    const first = avatar.look;
    expect(first).toBeGreaterThan(0);
    expect(await avatar.loadFromUrl("placeholder.vrm")).toBe(true);
    expect(avatar.look).toBeGreaterThan(first);
  });
});

function worldY(avatar: Avatar, bone: "head" | "rightHand" | "rightUpperArm"): number {
  return avatar.vrm!.humanoid.getNormalizedBoneNode(bone)!.getWorldPosition(new THREE.Vector3()).y;
}

describe("the generated placeholder character", () => {
  it("loads as a VRM with its humanoid bones", async () => {
    const avatar = await loadedAvatar();
    expect(avatar.hasModel).toBe(true);
    expect(avatar.vrm!.humanoid.getNormalizedBoneNode("head")).not.toBeNull();
    expect(avatar.vrm!.humanoid.getNormalizedBoneNode("leftFoot")).not.toBeNull();
  });

  it("settles into relaxed arms that hang below the shoulders", async () => {
    const avatar = await loadedAvatar();
    for (let frame = 0; frame < 120; frame += 1) avatar.update(1 / 30);
    expect(worldY(avatar, "rightHand")).toBeLessThan(worldY(avatar, "rightUpperArm") - 0.35);
  });

  it("carries an attached item on the head and releases it again", async () => {
    const avatar = await loadedAvatar();
    const hat = (await parseGlb(new Uint8Array(readFileSync(HAT_FILE)))).scene;
    expect(avatar.attachItem("hat", hat, HAT_ATTACH)).toBe(true);
    expect(avatar.attachedItemIds()).toEqual(["hat"]);
    expect(hat.getWorldPosition(new THREE.Vector3()).y).toBeGreaterThan(worldY(avatar, "head"));
    avatar.detachItem("hat");
    expect(avatar.attachedItemIds()).toEqual([]);
  });

  it("refuses an item for a bone the character does not have", async () => {
    const avatar = await loadedAvatar();
    const hat = (await parseGlb(new Uint8Array(readFileSync(HAT_FILE)))).scene;
    expect(avatar.attachItem("hat", hat, { ...HAT_ATTACH, bone: "tail" })).toBe(false);
    expect(avatar.attachedItemIds()).toEqual([]);
  });

  it("hides and restores a mesh named by an outfit", async () => {
    const avatar = await loadedAvatar();
    const torso = avatar.vrm!.scene.getObjectByName("Torso")!;
    expect(torso.visible).toBe(true);
    avatar.applyVisibilityRules({ showMeshes: [], hideMeshes: ["Torso"], showMaterials: [], hideMaterials: [], matchNodeNames: false });
    expect(torso.visible).toBe(false);
    avatar.applyVisibilityRules(null);
    expect(torso.visible).toBe(true);
  });

  it("plays an add-on animation only on request and not for Arty's own gestures", async () => {
    const avatar = await loadedAvatar();
    avatar.addUserClip("wave", new THREE.AnimationClip("wave", 1, []));
    expect(avatar.hasClip("wave")).toBe(false);
    expect(avatar.hasUserClip("wave")).toBe(true);
    expect(avatar.playUserClip("wave")).toBe(true);
  });
});

describe("spring bones on a new character", () => {
  function withSpringSpy(avatar: Avatar): { reset: ReturnType<typeof vi.fn>; armAtReset: number[] } {
    const armAtReset: number[] = [];
    const reset = vi.fn(() => armAtReset.push(avatar.vrm!.humanoid.getNormalizedBoneNode("leftUpperArm")!.rotation.z));
    (avatar.vrm as unknown as { springBoneManager: unknown }).springBoneManager = { reset, update: () => undefined };
    return { reset, armAtReset };
  }

  it("are reset once, after the first pose has been applied, so the snap from the T-pose cannot throw the skirt", async () => {
    const avatar = await loadedAvatar();
    const { reset, armAtReset } = withSpringSpy(avatar);
    expect(avatar.vrm!.humanoid.getNormalizedBoneNode("leftUpperArm")!.rotation.z).toBe(0);
    avatar.update(1 / 60);
    expect(reset).toHaveBeenCalledTimes(1);
    expect(Math.abs(armAtReset[0])).toBeGreaterThan(0.3);
    for (let frame = 0; frame < 30; frame += 1) avatar.update(1 / 60);
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it("are reset again for the next character", async () => {
    const avatar = await loadedAvatar();
    const first = withSpringSpy(avatar);
    avatar.update(1 / 60);
    (avatar as unknown as AvatarInternals).loader.loadAsync = () => parseGlb(placeholder);
    await avatar.loadFromUrl("second.vrm");
    const second = withSpringSpy(avatar);
    avatar.update(1 / 60);
    expect(first.reset).toHaveBeenCalledTimes(1);
    expect(second.reset).toHaveBeenCalledTimes(1);
  });
});

describe("arms over a wide outfit", () => {
  function spreadOf(avatar: Avatar): number {
    return (avatar as unknown as { armSpread: number }).armSpread;
  }

  function addWideSkirt(avatar: Avatar): THREE.Mesh {
    const hips = avatar.vrm!.humanoid.getNormalizedBoneNode("hips")!.getWorldPosition(new THREE.Vector3());
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.3, 0.4), new THREE.MeshBasicMaterial());
    skirt.position.set(hips.x, hips.y - 0.3, hips.z);
    avatar.vrm!.scene.add(skirt);
    return skirt;
  }

  it("swings the arms out for a skirt wider than the relaxed hands", async () => {
    const avatar = await loadedAvatar();
    avatar.applyVisibilityRules(null);
    expect(spreadOf(avatar)).toBe(0);
    addWideSkirt(avatar);
    avatar.applyVisibilityRules(null);
    expect(spreadOf(avatar)).toBeGreaterThan(0);
  });

  it("puts the arms back when the wide mesh is hidden", async () => {
    const avatar = await loadedAvatar();
    const skirt = addWideSkirt(avatar);
    avatar.applyVisibilityRules(null);
    expect(spreadOf(avatar)).toBeGreaterThan(0);
    skirt.visible = false;
    avatar.applyVisibilityRules(null);
    expect(spreadOf(avatar)).toBe(0);
  });
});

describe("isWaving", () => {
  it("is true while the wave gesture plays and false once it ends and before it starts", async () => {
    const avatar = await loadedAvatar();
    expect(avatar.isWaving()).toBe(false);
    expect(avatar.triggerGesture("wave")).toBe(true);
    expect(avatar.isWaving()).toBe(true);
    for (let frame = 0; frame < 60 * 10; frame += 1) avatar.update(1 / 60);
    expect(avatar.isWaving()).toBe(false);
  });
});

describe("isWaving with the wave clip", () => {
  const WAVE_CLIP_FILE = join(import.meta.dirname, "..", "examples", "addons", "Animations", "wave.vrma");

  function parseVrma(): Promise<VRMAnimation> {
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMAnimationLoaderPlugin(parser));
    const bytes = readFileSync(WAVE_CLIP_FILE);
    const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    return new Promise((resolve, reject) =>
      loader.parse(copy, "", (gltf) => resolve((gltf.userData.vrmAnimations as VRMAnimation[])[0]!), reject),
    );
  }

  it("is true while the clip plays and false once it has finished", async () => {
    const avatar = await loadedAvatar();
    avatar.registerClip("wave", await parseVrma());
    expect(avatar.isWaving()).toBe(false);
    expect(avatar.triggerGesture("wave")).toBe(true);
    avatar.update(1 / 60);
    expect(avatar.isWaving()).toBe(true);
    for (let frame = 0; frame < 60 * 30; frame += 1) avatar.update(1 / 60);
    expect(avatar.isWaving()).toBe(false);
  });

  it("is false while a different clip plays", async () => {
    const avatar = await loadedAvatar();
    avatar.registerClip("tilt", await parseVrma());
    expect(avatar.triggerGesture("tilt")).toBe(true);
    avatar.update(1 / 60);
    expect(avatar.isWaving()).toBe(false);
  });
});
