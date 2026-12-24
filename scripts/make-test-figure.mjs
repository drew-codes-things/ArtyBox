import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { ACCESSORIES, accessoryFile, buildAccessoryGlb, clothLook } from "./accessories.mjs";
import { FLOAT } from "./glb-pack.mjs";
import { JACKET_BONES, jacketPart } from "./jacket.mjs";
import { buildSkeleton, flatten } from "./make-placeholder-vrm.mjs";
import { ModelBuilder } from "./textured-glb.mjs";
import { faceTexture, patternTexture, skinTexture } from "./textures.mjs";

const SKIN_COLOR = "#edc4a8";
const HEAD_RADIUS = 0.11;
const FACE_LIFT = 0.0012;
const FACE_HALF_WIDTH = 0.95;
const FACE_TOP = 0.95;
const FACE_HEIGHT = 1.3;
const FRONT = Math.PI / 2;
const MATRIX_NUMBERS = 16;
export const FIGURE_FILE = "Avatars/test-figure.vrm";

function figureLooks(seed) {
  const skin = { name: "Skin", map: skinTexture({ color: SKIN_COLOR, seed }) };
  return {
    Skin: skin,
    Cloth: { name: "Shirt", map: patternTexture({ kind: "stripes", seed }) },
    Trousers: clothLook("Trousers", { kind: "twill", color: "#41465a", seed }),
    Shoes: clothLook("Shoes", { kind: "plain", color: "#5a3a2a", seed }),
    Face: { name: "Face", map: faceTexture({ skin: SKIN_COLOR, seed }), alphaMode: "BLEND", clamped: true },
  };
}

function lookNameOf(part) {
  return part.name.endsWith("Shoe") ? "Shoes" : part.material;
}

function addNeckAndFace(order) {
  const named = (name) => order.find((node) => node.name === name);
  named("neck").meshes.push({ name: "Neck", material: "Skin", geometry: new THREE.CylinderGeometry(0.045, 0.055, 0.2, 14) });
  const patch = new THREE.SphereGeometry(HEAD_RADIUS + FACE_LIFT, 24, 18, FRONT - FACE_HALF_WIDTH, 2 * FACE_HALF_WIDTH, FACE_TOP, FACE_HEIGHT).translate(0, 0.1, 0);
  named("head").meshes.push({ name: "Face", material: "Face", geometry: patch });
}

function restPositions(root) {
  const positions = {};
  const visit = (node, origin) => {
    const place = new THREE.Vector3(...node.translation).add(origin);
    positions[node.name] = place;
    for (const child of node.children) visit(child, place);
  };
  visit(root, new THREE.Vector3());
  return positions;
}

function jacketSkin(model, rest, indexOfBone) {
  const inverses = new Float32Array(JACKET_BONES.length * MATRIX_NUMBERS);
  JACKET_BONES.forEach((bone, index) => {
    new THREE.Matrix4().makeTranslation(rest[bone].clone().negate()).toArray(inverses, index * MATRIX_NUMBERS);
  });
  const inverseBindMatrices = model.buffers.accessor(model.buffers.add(inverses), FLOAT, JACKET_BONES.length, "MAT4");
  return { joints: JACKET_BONES.map(indexOfBone), inverseBindMatrices };
}

export function buildTestFigureVrm({ seed = 1 } = {}) {
  const model = new ModelBuilder();
  const looks = figureLooks(seed);
  const skeleton = buildSkeleton();
  const order = flatten(skeleton);
  addNeckAndFace(order);
  const nodes = order.map((node) => ({ name: node.name, translation: node.translation, children: node.children.map((child) => order.indexOf(child)) }));
  order.forEach((node, index) => {
    for (const part of node.meshes) {
      nodes.push({ name: part.name, mesh: model.mesh(part.name, { geometry: part.geometry, look: looks[lookNameOf(part)] }) });
      nodes[index].children.push(nodes.length - 1);
    }
  });
  nodes.forEach((node) => node.children?.length === 0 && delete node.children);
  const rest = restPositions(skeleton);
  const skin = jacketSkin(model, rest, (bone) => order.findIndex((node) => node.name === bone));
  nodes.push({ name: "Jacket", mesh: model.mesh("Jacket", jacketPart(rest, seed)), skin: 0 });
  return model.pack("artybox make-test-figure", {
    extensionsUsed: ["VRMC_vrm"],
    extensions: {
      VRMC_vrm: {
        specVersion: "1.0",
        meta: {
          name: "ArtyBox test figure",
          version: "1.0",
          authors: ["ArtyBox"],
          licenseUrl: "https://vrm.dev/licenses/1.0/",
          avatarPermission: "everyone",
          commercialUsage: "corporation",
          creditNotation: "unnecessary",
          allowRedistribution: true,
          modification: "allowModificationRedistribution",
        },
        humanoid: { humanBones: Object.fromEntries(order.map((node, index) => [node.name, { node: index }])) },
      },
    },
    scene: 0,
    scenes: [{ nodes: [0, nodes.length - 1] }],
    nodes,
    skins: [skin],
  });
}

export function testFigureManifest() {
  const items = ACCESSORIES.map((accessory) => ({ id: accessory.id, name: accessory.name, file: accessoryFile(accessory), attach: accessory.attach }));
  return {
    format: "artybox-addons",
    version: 1,
    avatars: [{ id: "test-figure", name: "Test figure", file: FIGURE_FILE }],
    items,
    outfits: [
      { id: "no-jacket", name: "No jacket", avatar: "test-figure", hideMeshes: ["Jacket"] },
      { id: "dressed-up", name: "Dressed up", avatar: "test-figure", showMeshes: ["Jacket"], items: items.map((item) => item.id) },
    ],
  };
}

export function testFigureFolder(seed) {
  return new Map([
    [FIGURE_FILE, buildTestFigureVrm({ seed })],
    ...ACCESSORIES.map((accessory) => [accessoryFile(accessory), buildAccessoryGlb(accessory.id, { seed })]),
    ["artybox-addons.json", new TextEncoder().encode(`${JSON.stringify(testFigureManifest(), null, 2)}\n`)],
  ]);
}

export function writeTestFigureFolder(folder, seed) {
  if (existsSync(folder) && readdirSync(folder).length > 0) throw new Error(`${folder} already holds files. Give a new or empty folder.`);
  return [...testFigureFolder(seed)].map(([path, bytes]) => {
    const target = join(folder, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
    return `wrote ${target} (${bytes.length} bytes)`;
  });
}

function readSeed(text) {
  if (!/^\d{1,9}$/.test(text)) throw new Error("the seed must be a whole number of up to 9 digits");
  return Number(text);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [folder, seed = "1"] = process.argv.slice(2);
  try {
    if (!folder) throw new Error("usage: node scripts/make-test-figure.mjs <new folder> [seed]");
    for (const line of writeTestFigureFolder(resolve(folder), readSeed(seed))) console.log(line);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
