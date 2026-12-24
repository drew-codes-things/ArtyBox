import * as THREE from "three";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, type VRM, type VRMHumanBoneName } from "@pixiv/three-vrm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADDON_LIMITS } from "../src/addons/format";
import { loadAddonLibrary } from "../src/addons/loader";
import { modelFileProblem } from "../src/addons/modelguard";
import { Avatar } from "../src/avatar";
import { fakeFile } from "./helpers/addon-files";
import { EXAMPLE_DIR, installPictureLoading, installProgressEvent } from "./helpers/addon-rig";
import { validateAgainstSchema } from "./helpers/json-schema";
import {
  ACCESSORIES,
  buildAccessoryGlb,
  buildTestFigureVrm,
  decodePng,
  imageBytes,
  readAccessor,
  readGlb,
  testFigureFolder,
  writeTestFigureFolder,
  type Json,
} from "./helpers/made-models";

const JACKET_BONES = ["hips", "spine", "chest", "leftUpperArm", "leftLowerArm", "rightUpperArm", "rightLowerArm"];
const EXPECTED_BONES = { "top-hat": "head", glasses: "head", bow: "head", bag: "hips" };
const LARGEST_ITEM_METRES = 0.5;
const LARGEST_ITEM_BYTES = 64 * 1024;
const LOWERED_ARM_ANGLE = 1.3;
const MOST_SLEEVE_SHOWING = 0.001;
const MOST_TRIANGLES = 6000;
const MOST_TEXTURE_PIXELS = 256 * 256;

interface Drawable {
  nodeIndex: number;
  owner: number;
}

const PICTURE_SCRIPT = "../scripts/vrm-picture.mjs";
const pictureScript = (await import(PICTURE_SCRIPT)) as {
  drawablesOf(model: { json: Json; binary: Uint8Array }): Drawable[];
  drawPicture(drawables: Drawable[], options: { yaw: number; focus: number }): object;
  shareSeen(picture: object, owner: number): number;
};

interface Loaded {
  scene: THREE.Group;
  userData: Record<string, unknown>;
}

function load(bytes: Uint8Array): Promise<Loaded> {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Promise((resolve, reject) => loader.parse(copy, "", (gltf) => resolve(gltf as unknown as Loaded), reject));
}

async function dressableAvatar(): Promise<Avatar> {
  const avatar = new Avatar({ reducedMotion: false });
  (avatar as unknown as { loader: { loadAsync: () => Promise<Loaded> } }).loader.loadAsync = () => load(buildTestFigureVrm());
  expect(await avatar.loadFromUrl("test-figure.vrm")).toBe(true);
  return avatar;
}

function materialsOf(scene: THREE.Object3D): THREE.MeshStandardMaterial[] {
  const found: THREE.MeshStandardMaterial[] = [];
  scene.traverse((node) => {
    if ((node as THREE.Mesh).isMesh) found.push((node as THREE.Mesh).material as THREE.MeshStandardMaterial);
  });
  return found;
}

function contentsOf(bytes: Uint8Array): unknown {
  const model = readGlb(bytes);
  const { bufferViews: _views, buffers: _buffers, accessors, images = [], ...rest } = model.json;
  return {
    rest,
    numbers: accessors.map((accessor: Json, index: number) => ({ ...accessor, bufferView: 0, values: [...readAccessor(model, index).values] })),
    pictures: images.map((_: Json, index: number) => Buffer.from(decodePng(imageBytes(model, index)).pixels).toString("base64")),
  };
}

beforeAll(() => {
  installProgressEvent();
  installPictureLoading();
});

describe("accessories made by code", () => {
  it("are at least a hat, glasses, a bow and a bag, each on its own bone", () => {
    expect(Object.fromEntries(ACCESSORIES.map((accessory) => [accessory.id, accessory.attach.bone]))).toEqual(EXPECTED_BONES);
  });

  for (const accessory of ACCESSORIES) {
    describe(accessory.name, () => {
      const bytes = buildAccessoryGlb(accessory.id);

      it("stays far inside the size and cost limits", () => {
        const { json } = readGlb(bytes);
        const triangles = json.meshes.reduce((total: number, mesh: Json) => total + json.accessors[mesh.primitives[0].indices].count / 3, 0);
        const pixels = (json.images ?? []).reduce((total: number, _: Json, index: number) => {
          const image = decodePng(imageBytes(readGlb(bytes), index));
          return total + image.width * image.height;
        }, 0);
        expect(modelFileProblem(bytes)).toBeNull();
        expect(bytes.length).toBeLessThan(Math.min(LARGEST_ITEM_BYTES, ADDON_LIMITS.maxItemBytes));
        expect(triangles).toBeLessThan(MOST_TRIANGLES);
        expect(pixels).toBeLessThanOrEqual(MOST_TEXTURE_PIXELS);
      });

      it("is the size of something worn", async () => {
        const size = new THREE.Box3().setFromObject((await load(bytes)).scene).getSize(new THREE.Vector3());
        expect(Math.max(size.x, size.y, size.z)).toBeLessThan(LARGEST_ITEM_METRES);
        expect(Math.max(size.x, size.y, size.z)).toBeGreaterThan(0.05);
      });

      it("hangs on its bone and moves with it", async () => {
        const avatar = await dressableAvatar();
        const { scene } = await load(bytes);
        expect(avatar.attachItem(accessory.id, scene, accessory.attach)).toBe(true);
        const bone = avatar.vrm!.humanoid.getNormalizedBoneNode(accessory.attach.bone as VRMHumanBoneName)!;
        const placeOf = (node: THREE.Object3D) => node.getWorldPosition(new THREE.Vector3());
        expect(placeOf(scene).sub(placeOf(bone)).toArray().map((part) => Number(part.toFixed(6)))).toEqual(accessory.attach.position);
        const before = placeOf(scene);
        bone.position.y += 0.25;
        expect(placeOf(scene).y - before.y).toBeCloseTo(0.25, 6);
      });

      it("is the same for the same seed and has the shipped file's shapes and pixels", () => {
        expect(Buffer.from(buildAccessoryGlb(accessory.id, { seed: 5 })).equals(Buffer.from(buildAccessoryGlb(accessory.id, { seed: 5 })))).toBe(true);
        expect(contentsOf(new Uint8Array(readFileSync(join(EXAMPLE_DIR, "Items", `${accessory.id}.glb`))))).toEqual(contentsOf(bytes));
      });
    });
  }

  it("are listed in the example manifest with the place they were made for", () => {
    const manifest = JSON.parse(readFileSync(join(EXAMPLE_DIR, "artybox-addons.json"), "utf8")) as Json;
    expect(manifest.items).toEqual(ACCESSORIES.map(({ id, name, attach }) => ({ id, name, file: `Items/${id}.glb`, attach })));
  });

  it("have colour pictures the app reads as sRGB and surface pictures it reads as plain numbers", async () => {
    const materials = [...materialsOf((await load(buildTestFigureVrm())).scene), ...materialsOf((await load(buildAccessoryGlb("bag"))).scene)];
    const maps = materials.flatMap((material) => (material.map ? [material.map] : []));
    const normals = materials.flatMap((material) => (material.normalMap ? [material.normalMap] : []));
    expect(maps.length).toBeGreaterThan(5);
    expect(normals.length).toBeGreaterThan(2);
    expect(new Set(maps.map((map) => map.colorSpace))).toEqual(new Set([THREE.SRGBColorSpace]));
    expect(new Set(normals.map((map) => map.colorSpace))).toEqual(new Set([THREE.NoColorSpace]));
  });
});

describe("the jacket", () => {
  async function loadedJacket() {
    const vrm = (await load(buildTestFigureVrm())).userData.vrm as VRM;
    vrm.scene.updateMatrixWorld(true);
    const jacket = vrm.scene.getObjectByName("Jacket") as THREE.SkinnedMesh;
    const place = (point: number) => jacket.applyBoneTransform(point, new THREE.Vector3().fromBufferAttribute(jacket.geometry.getAttribute("position") as THREE.BufferAttribute, point));
    return { vrm, jacket, place };
  }

  it("is bound to the body, the upper arms and the lower arms, with full weight on every point", async () => {
    const { vrm, jacket } = await loadedJacket();
    expect(jacket.isSkinnedMesh).toBe(true);
    expect(jacket.skeleton.bones).toEqual(JACKET_BONES.map((bone) => vrm.humanoid.getRawBoneNode(bone as VRMHumanBoneName)));
    const model = readGlb(buildTestFigureVrm());
    const stored = model.json.meshes.find((mesh: Json) => mesh.name === "Jacket").primitives[0].attributes.WEIGHTS_0;
    const { values } = readAccessor(model, stored);
    for (let start = 0; start < values.length; start += 4) expect(values[start]! + values[start + 1]! + values[start + 2]! + values[start + 3]!).toBeCloseTo(1, 5);
  });

  it("lies where it was modelled while the figure rests", async () => {
    const { jacket, place } = await loadedJacket();
    const modelled = new THREE.Vector3();
    for (let point = 0; point < jacket.geometry.getAttribute("position").count; point += 25) {
      modelled.fromBufferAttribute(jacket.geometry.getAttribute("position") as THREE.BufferAttribute, point);
      expect(place(point).distanceTo(modelled)).toBeLessThan(1e-5);
    }
  });

  it("bends the left cuff with the left elbow and leaves the rest alone", async () => {
    const { vrm, jacket, place } = await loadedJacket();
    const position = jacket.geometry.getAttribute("position");
    const points = Array.from({ length: position.count }, (_, point) => point);
    const cuff = points.filter((point) => position.getX(point) > 0.6);
    const others = points.filter((point) => position.getX(point) < 0.35);
    const before = points.map(place);
    vrm.humanoid.getRawBoneNode("leftLowerArm")!.rotation.z = 1;
    vrm.scene.updateMatrixWorld(true);
    expect(cuff.length).toBeGreaterThan(10);
    for (const point of cuff) expect(place(point).distanceTo(before[point]!)).toBeGreaterThan(0.1);
    for (const point of others) expect(place(point).distanceTo(before[point]!)).toBeLessThan(1e-5);
  });
});

describe("the jacket over lowered arms", () => {
  const { drawablesOf, drawPicture, shareSeen } = pictureScript;

  for (const [side, sign] of [["left", -1], ["right", 1]] as const) {
    it(`keeps the ${side} shirt sleeve covered from every side`, () => {
      const model = readGlb(buildTestFigureVrm());
      const nodeIndex = model.json.nodes.findIndex((node: Json) => node.name === `${side}Sleeve`);
      const arm = model.json.nodes.find((node: Json) => node.name === `${side}UpperArm`);
      arm.rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), sign * LOWERED_ARM_ANGLE).toArray();
      const drawables = drawablesOf(model).map((drawable) => ({ ...drawable, owner: drawable.nodeIndex }));
      for (let step = 0; step < 8; step += 1) {
        expect(shareSeen(drawPicture(drawables, { yaw: (step * Math.PI) / 4, focus: nodeIndex }), nodeIndex)).toBeLessThan(MOST_SLEEVE_SHOWING);
      }
    });
  }
});

describe("the test figure's folder", () => {
  const folder = mkdtempSync(join(tmpdir(), "artybox-figure-"));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  it("loads in the app with nothing skipped, and with the jacket and items as outfits", async () => {
    const files = testFigureFolder(1);
    const library = await loadAddonLibrary([...files].map(([path, bytes]) => fakeFile(path, bytes)));
    expect(library.skipped).toEqual([]);
    expect(library.avatars.map((avatar) => avatar.id)).toEqual(["test-figure"]);
    expect(library.items).toHaveLength(ACCESSORIES.length);
    expect(library.outfits.map((outfit) => outfit.id)).toEqual(["no-jacket", "dressed-up"]);
    const schema = JSON.parse(readFileSync(join(import.meta.dirname, "..", "docs", "addon-manifest.schema.json"), "utf8")) as Record<string, unknown>;
    expect(validateAgainstSchema(schema, JSON.parse(new TextDecoder().decode(files.get("artybox-addons.json"))))).toEqual([]);
  });

  it("takes the jacket off with the outfit that names it", async () => {
    const avatar = await dressableAvatar();
    const jacket = avatar.vrm!.scene.getObjectByName("Jacket")!;
    avatar.applyVisibilityRules({ showMeshes: [], hideMeshes: ["Jacket"], showMaterials: [], hideMaterials: [], matchNodeNames: false });
    expect(jacket.visible).toBe(false);
  });

  it("is only written into a new or empty folder", () => {
    expect(writeTestFigureFolder(folder, 1)).toHaveLength(ACCESSORIES.length + 2);
    writeFileSync(join(folder, "artybox-addons.json"), "mine");
    expect(() => writeTestFigureFolder(folder, 1)).toThrow(/already holds files/);
    expect(readFileSync(join(folder, "artybox-addons.json"), "utf8")).toBe("mine");
  });

  it("changes with the seed and not without it", () => {
    expect(Buffer.from(buildTestFigureVrm({ seed: 2 })).equals(Buffer.from(buildTestFigureVrm({ seed: 2 })))).toBe(true);
    expect(Buffer.from(buildTestFigureVrm({ seed: 2 })).equals(Buffer.from(buildTestFigureVrm({ seed: 3 })))).toBe(false);
  });
});
