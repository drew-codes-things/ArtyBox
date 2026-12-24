import { readFileSync } from "node:fs";
import * as THREE from "three";
import { afterAll, describe, expect, it, vi } from "vitest";
import { loadAddonLibrary } from "../src/addons/loader";
import { modelFileProblem } from "../src/addons/modelguard";
import { Avatar } from "../src/avatar";
import { fakeFile } from "./helpers/addon-files";
import { installProgressEvent } from "./helpers/addon-rig";
import { DEFAULT_CHARACTER, WorkFolder, asOldVrm, figureWith, python, runTool, turnedRound, type ToolRun } from "./helpers/blender-tools";
import { giveRoomOnABusyMachine } from "./helpers/busy-machine";
import { buildTestFigureVrm, checkModel, readAccessor, readGlb, type Attach, type Drawable, type Json } from "./helpers/made-models";

giveRoomOnABusyMachine();
installProgressEvent();
vi.stubGlobal("self", globalThis);
vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1, close: () => {} }));
vi.spyOn(console, "warn").mockImplementation(() => {});

const PICTURE_SCRIPT = "../scripts/vrm-picture.mjs";
const { drawablesOf } = (await import(PICTURE_SCRIPT)) as { drawablesOf(model: ReturnType<typeof readGlb>): (Drawable & { nodeIndex: number })[] };
const TURNED: [number, number, number] = [0, 3.14159, 0];

const folder = new WorkFolder();
afterAll(() => folder.remove());

const figure = buildTestFigureVrm();
let written = 0;

interface Item {
  run: ToolRun;
  bytes: Uint8Array;
  model: ReturnType<typeof readGlb>;
  entry: { id: string; name: string; file: string; attach: Attach };
}

function writeItem(character: Uint8Array, ...options: string[]): Item {
  written += 1;
  const name = `item-${written}.glb`;
  const run = runTool("outfit.py", folder.put("character.vrm", character), folder.at(name), ...options);
  expect(run).toMatchObject({ errors: "", status: 0 });
  const bytes = new Uint8Array(readFileSync(folder.at(name)));
  return { run, bytes, model: readGlb(bytes), entry: JSON.parse(run.text.split("\n").find((line) => line.trim().startsWith("{"))!) };
}

function cornersOf(drawables: Drawable[]): THREE.Vector3[] {
  return drawables.flatMap(({ points, indices }) => Array.from(indices, (index) => new THREE.Vector3(points[index * 3], points[index * 3 + 1], points[index * 3 + 2])));
}

function cornersOfNodes(bytes: Uint8Array, ...names: string[]): THREE.Vector3[] {
  const model = readGlb(bytes);
  return cornersOf(names.flatMap((name) => drawablesOf(model).filter(({ nodeIndex }) => model.json.nodes[nodeIndex].name === name)));
}

function furthestApart(first: THREE.Vector3[], second: THREE.Vector3[]): number {
  expect(first.length).toBeGreaterThan(0);
  expect(first.length).toBe(second.length);
  return Math.max(...first.map((point, index) => point.distanceTo(second[index]!)));
}

async function wornCorners(character: Uint8Array, item: Uint8Array, attach: Attach): Promise<THREE.Vector3[]> {
  const avatar = new Avatar({ reducedMotion: false });
  const internals = avatar as unknown as { vrm: { scene: THREE.Object3D; humanoid: { resetNormalizedPose(): void } }; loadCheckedBlob(blob: Blob): Promise<unknown>; loader: { parseAsync(data: ArrayBuffer, path: string): Promise<unknown> } };
  internals.loadCheckedBlob = async (blob) => {
    const data = await blob.arrayBuffer();
    expect(modelFileProblem(new Uint8Array(data))).toBeNull();
    return internals.loader.parseAsync(data, "");
  };
  expect(await avatar.loadFromFile(new File([character.slice()], "figure.vrm"))).toBe(true);
  const scene = await avatar.loadItemScene(new Blob([item.slice()]));
  expect(avatar.attachItem("worn", scene, attach)).toBe(true);
  internals.vrm.humanoid.resetNormalizedPose();
  const root = internals.vrm.scene.parent ?? internals.vrm.scene;
  root.updateWorldMatrix(true, true);
  const toRoot = internals.vrm.scene.parent ? root.matrixWorld.clone().invert() : new THREE.Matrix4();
  const corners: THREE.Vector3[] = [];
  scene.traverse((node) => {
    const { isMesh, geometry } = node as THREE.Mesh;
    if (!isMesh) return;
    const points = geometry.getAttribute("position");
    for (const index of geometry.index!.array) corners.push(new THREE.Vector3().fromBufferAttribute(points, index).applyMatrix4(node.matrixWorld).applyMatrix4(toRoot));
  });
  return corners;
}

describe.skipIf(!python)("the list of parts", () => {
  it("names clothes and hair, with faces and the bone they follow", () => {
    const { text, status, errors } = runTool("outfit.py", DEFAULT_CHARACTER);
    expect({ status, errors }).toEqual({ status: 0, errors: "" });
    const [clothes, rest] = text.split("  Hair:\n");
    const [hair] = rest!.split("  Not sure what these are:\n");
    expect(clothes).toMatch(/2\. Bottoms_01_CLOTH in Body: 608 faces.*\n.*3\. Shoes_01_CLOTH.*\n.*4\. Tops_01_CLOTH in Body: 1,210 faces, follows the hips \(\d+ percent\) and other bones\n/);
    expect(hair).toBe("    5. HairBack_00_HAIR in Body: 1,420 faces, follows the head\n    13. Hair_00_HAIR in Hair: 16,600 faces, follows the head\n");
    expect(text).not.toMatch(/SKIN|FACE|EYE/);
  });

  it("does not hide a part whose name says nothing", () => {
    const { text } = runTool(
      "outfit.py",
      folder.put("named.vrm", figureWith((json) => {
        const node = json.nodes.find((entry: Json) => entry.name === "Jacket");
        node.name = "Object12";
        json.materials[json.meshes[node.mesh].primitives[0].material].name = "Material7";
      })),
    );
    expect(text.split("Not sure what these are:")[1]).toMatch(/Material7 in Object12/);
  });
});

describe.skipIf(!python)("a written part", () => {
  it("passes ArtyBox's check and is found in a folder of add-ons", async () => {
    const { bytes, entry } = writeItem(new Uint8Array(readFileSync(DEFAULT_CHARACTER)), "--part", "5", "--part", "Hair");
    expect(modelFileProblem(bytes)).toBeNull();
    expect(checkModel("hair.glb", bytes, { figureBytes: new Uint8Array(readFileSync(DEFAULT_CHARACTER)), attach: entry.attach }).findings).toEqual([]);
    const manifest = JSON.stringify({ format: "artybox-addons", version: 1, items: [entry] });
    const library = await loadAddonLibrary([fakeFile("artybox-addons.json", manifest), fakeFile(entry.file, bytes)]);
    expect(library.skipped).toEqual([]);
    expect(library.items).toMatchObject([{ id: entry.id, attach: { bone: "head", position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 } }]);
  });

  it("holds only what it needs, and says where it comes from", () => {
    const { model } = writeItem(new Uint8Array(readFileSync(DEFAULT_CHARACTER)), "--part", "Tops_01_CLOTH");
    expect(model.json.materials.map((material: Json) => material.name)).toEqual(["Tops_01_CLOTH"]);
    expect(model.json.images.map((image: Json) => image.name)).toEqual(["Tops_01"]);
    expect(model.json.extensionsUsed).toEqual(["KHR_materials_unlit", "VRMC_materials_mtoon"]);
    expect(model.json.asset.copyright).toBe(
      "From VRM1_Constraint_Twist_Sample by pixiv Inc. allowAntisocialOrHateUsage: no; allowExcessivelySexualUsage: yes; allowExcessivelyViolentUsage: yes; allowPoliticalOrReligiousUsage: yes; allowRedistribution: yes; avatarPermission: everyone; commercialUsage: corporation; copyrightInformation: (c) 2022 pixiv Inc.; creditNotation: unnecessary; licenseUrl: https://vrm.dev/licenses/1.0/; modification: allowModificationRedistribution; version: v1.0.1",
    );
    expect(model.json).not.toHaveProperty("skins");
    expect(model.json).not.toHaveProperty("extensions");
  });

  it("sits exactly where it was when it is worn", async () => {
    const { bytes, entry } = writeItem(figure, "--part", "Jacket", "--part", "Face");
    expect(furthestApart(await wornCorners(figure, bytes, entry.attach), cornersOfNodes(figure, "Jacket", "Face"))).toBeLessThan(1e-5);
  });

  it("sits right on an older character, and on the other kind with the turn the tool names", async () => {
    const older = figureWith((json) => {
      asOldVrm(json);
      turnedRound(json);
    });
    const place = cornersOfNodes(figure, "Jacket");
    const fromOld = writeItem(older, "--part", "Jacket");
    expect(furthestApart(await wornCorners(older, fromOld.bytes, fromOld.entry.attach), place)).toBeLessThan(1e-5);
    expect(fromOld.run.text).toContain("On a VRM 1.0 character it faces backwards: use the rotation [0, 3.14159, 0] there.");
    expect(furthestApart(await wornCorners(figure, fromOld.bytes, { ...fromOld.entry.attach, rotation: TURNED }), place)).toBeLessThan(1e-4);
    const fromNew = writeItem(figure, "--part", "Jacket");
    expect(fromNew.run.text).toContain("On a VRM 0.x character it faces backwards");
    expect(furthestApart(await wornCorners(older, fromNew.bytes, { ...fromNew.entry.attach, rotation: TURNED }), place)).toBeLessThan(1e-4);
  });

  it("keeps its outside on the outside when its node is turned, stretched and mirrored", () => {
    const place = { scale: [-1, 2, 0.5], rotation: [0, 0.6, 0, 0.8], translation: [0.1, 0.2, 0.3] } as const;
    const middle = new THREE.Vector3(0, 0.1, 0).multiply(new THREE.Vector3(...place.scale)).applyQuaternion(new THREE.Quaternion(...place.rotation)).add(new THREE.Vector3(...place.translation));
    const character = figureWith((json) => Object.assign(json.nodes.find((entry: Json) => entry.name === "Face"), place));
    const { model } = writeItem(character, "--part", "Face", "--bone", "head");
    const [surface] = model.json.meshes[0].primitives;
    const [points, normals, indices] = [surface.attributes.POSITION, surface.attributes.NORMAL, surface.indices].map((index: number) => readAccessor(model, index).values);
    const at = (list: Float64Array, index: number): THREE.Vector3 => new THREE.Vector3().fromArray(list, index * 3);
    let agreeing = 0;
    for (let start = 0; start < indices!.length; start += 3) {
      const [a, b, c] = [0, 1, 2].map((step) => at(points!, indices![start + step]!));
      const facing = b!.sub(a!).cross(c!.sub(a!));
      if (facing.dot(at(normals!, indices![start]!)) > 0) agreeing += 1;
      expect(at(normals!, indices![start]!).length()).toBeCloseTo(1, 5);
      expect(at(points!, indices![start]!).sub(middle).dot(at(normals!, indices![start]!))).toBeGreaterThan(0);
    }
    expect(agreeing).toBe(indices!.length / 3);
    const head = readGlb(character).json.extensions.VRMC_vrm.humanoid.humanBones.head.node as number;
    const bone = new THREE.Vector3();
    for (let node: number | undefined = head; node !== undefined && node >= 0; node = readGlb(character).json.nodes.findIndex((entry: Json) => entry.children?.includes(node))) bone.add(new THREE.Vector3().fromArray(readGlb(character).json.nodes[node].translation ?? [0, 0, 0]));
    const byPlace = (first: THREE.Vector3, second: THREE.Vector3): number => first.x - second.x || first.y - second.y || first.z - second.z;
    const rounded = (list: THREE.Vector3[]): THREE.Vector3[] => list.map((point) => new THREE.Vector3(...point.toArray().map((value) => Math.round(value * 1e4) / 1e4))).sort(byPlace);
    expect(furthestApart(rounded(cornersOf(drawablesOf(model)).map((point) => point.add(bone))), rounded(cornersOfNodes(character, "Face")))).toBeLessThan(5e-4);
  });

  it("says when it will be stiff, and not when it follows one bone", () => {
    expect(writeItem(figure, "--part", "Jacket").run.text).toMatch(/Only \d+ percent of it followed that bone before, so it will be stiff/);
    expect(writeItem(figure, "--part", "Face").run.text).not.toContain("stiff");
    expect(writeItem(figure, "--part", "Jacket", "--bone", "chest").entry.attach.bone).toBe("chest");
  });
});

describe.skipIf(!python)("a part is not written", () => {
  const source = folder.put("source.vrm", figure);

  it.each([
    ["over another file", ["taken.glb", "--part", "Jacket"], 1, "Nothing is ever written over"],
    ["as another kind of file", ["part.vrm", "--part", "Jacket"], 1, "must end in .glb"],
    ["when there is no such part", ["part.glb", "--part", "Cape"], 1, "There is no part called Cape."],
    ["when there is no such bone", ["part.glb", "--part", "Jacket", "--bone", "tail"], 1, "no bone called tail"],
    ["when no part is named", ["part.glb"], 2, "Say which parts to write"],
  ])("%s", (_, [name, ...options], status, words) => {
    folder.put("taken.glb", "something else");
    expect(runTool("outfit.py", source, folder.at(name!), ...options)).toMatchObject({ errors: "", status, text: expect.stringContaining(words) });
    expect(readFileSync(folder.at("taken.glb"), "utf8")).toBe("something else");
    expect(() => readFileSync(folder.at("part.glb"))).toThrow();
  });

  it("when a part is named without a new file", () => {
    expect(runTool("outfit.py", source, "--part", "Jacket")).toMatchObject({ errors: "", status: 2 });
  });
});
