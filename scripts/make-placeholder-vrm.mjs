import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import * as THREE from "three";
import { ARRAY_BUFFER, BufferBuilder, ELEMENT_ARRAY_BUFFER, FLOAT, UNSIGNED_SHORT, boundsOf, packGlb } from "./glb-pack.mjs";

export const SIDES = [
  { name: "left", sign: 1 },
  { name: "right", sign: -1 },
];
const SKIN = [0.93, 0.76, 0.66, 1];
const CLOTH = [0.28, 0.4, 0.62, 1];
const TROUSERS = [0.22, 0.24, 0.3, 1];

function bone(name, translation, children = []) {
  return { name, translation, children, meshes: [] };
}

export function buildSkeleton() {
  const hips = bone("hips", [0, 0.95, 0]);
  const spine = bone("spine", [0, 0.1, 0]);
  const chest = bone("chest", [0, 0.15, 0]);
  const neck = bone("neck", [0, 0.2, 0]);
  const head = bone("head", [0, 0.08, 0]);
  hips.children.push(spine);
  spine.children.push(chest);
  chest.children.push(neck);
  neck.children.push(head);
  for (const { name, sign } of SIDES) {
    const upperArm = bone(`${name}UpperArm`, [sign * 0.17, 0.12, 0]);
    const lowerArm = bone(`${name}LowerArm`, [sign * 0.28, 0, 0]);
    const hand = bone(`${name}Hand`, [sign * 0.25, 0, 0]);
    upperArm.children.push(lowerArm);
    lowerArm.children.push(hand);
    chest.children.push(upperArm);
    const upperLeg = bone(`${name}UpperLeg`, [sign * 0.09, -0.05, 0]);
    const lowerLeg = bone(`${name}LowerLeg`, [0, -0.42, 0]);
    const foot = bone(`${name}Foot`, [0, -0.42, 0]);
    upperLeg.children.push(lowerLeg);
    lowerLeg.children.push(foot);
    hips.children.push(upperLeg);
    upperArm.meshes.push({ name: `${name}Sleeve`, material: "Cloth", color: CLOTH, geometry: new THREE.CylinderGeometry(0.045, 0.04, 0.28, 12).rotateZ(Math.PI / 2).translate(sign * 0.14, 0, 0) });
    lowerArm.meshes.push({ name: `${name}Forearm`, material: "Skin", color: SKIN, geometry: new THREE.CylinderGeometry(0.035, 0.03, 0.25, 12).rotateZ(Math.PI / 2).translate(sign * 0.125, 0, 0) });
    upperLeg.meshes.push({ name: `${name}Thigh`, material: "Trousers", color: TROUSERS, geometry: new THREE.CylinderGeometry(0.065, 0.05, 0.42, 12).translate(0, -0.21, 0) });
    lowerLeg.meshes.push({ name: `${name}Shin`, material: "Trousers", color: TROUSERS, geometry: new THREE.CylinderGeometry(0.05, 0.04, 0.42, 12).translate(0, -0.21, 0) });
    foot.meshes.push({ name: `${name}Shoe`, material: "Skin", color: SKIN, geometry: new THREE.BoxGeometry(0.09, 0.05, 0.2).translate(0, -0.025, 0.04) });
  }
  hips.meshes.push({ name: "Hips", material: "Trousers", color: TROUSERS, geometry: new THREE.CylinderGeometry(0.15, 0.13, 0.16, 16).translate(0, -0.04, 0) });
  spine.meshes.push({ name: "Torso", material: "Cloth", color: CLOTH, geometry: new THREE.CylinderGeometry(0.15, 0.14, 0.3, 16).translate(0, 0.1, 0) });
  head.meshes.push({ name: "Head", material: "Skin", color: SKIN, geometry: new THREE.SphereGeometry(0.11, 20, 14).translate(0, 0.1, 0) });
  return hips;
}

export function flatten(root) {
  const order = [];
  const visit = (node) => {
    order.push(node);
    for (const child of node.children) visit(child);
  };
  visit(root);
  return order;
}

function build() {
  const builder = new BufferBuilder();
  const materials = [];
  const materialIndex = new Map();
  const meshes = [];
  const order = flatten(buildSkeleton());
  const indexOf = new Map(order.map((node, index) => [node, index]));
  const nodes = order.map((node) => ({ name: node.name, translation: node.translation, children: node.children.map((child) => indexOf.get(child)) }));
  order.forEach((node, nodeIndex) => {
    node.meshes.forEach((part) => {
      if (!materialIndex.has(part.material)) {
        materialIndex.set(part.material, materials.length);
        materials.push({ name: part.material, pbrMetallicRoughness: { baseColorFactor: part.color, metallicFactor: 0, roughnessFactor: 0.9 } });
      }
      const positions = new Float32Array(part.geometry.getAttribute("position").array);
      const normals = new Float32Array(part.geometry.getAttribute("normal").array);
      const indices = new Uint16Array(part.geometry.getIndex().array);
      const positionAccessor = builder.accessor(builder.add(positions, ARRAY_BUFFER), FLOAT, positions.length / 3, "VEC3", boundsOf(positions));
      const normalAccessor = builder.accessor(builder.add(normals, ARRAY_BUFFER), FLOAT, normals.length / 3, "VEC3");
      const indexAccessor = builder.accessor(builder.add(indices, ELEMENT_ARRAY_BUFFER), UNSIGNED_SHORT, indices.length, "SCALAR");
      meshes.push({ name: part.name, primitives: [{ attributes: { POSITION: positionAccessor, NORMAL: normalAccessor }, indices: indexAccessor, material: materialIndex.get(part.material) }] });
      const meshNode = { name: part.name, mesh: meshes.length - 1 };
      nodes.push(meshNode);
      (nodes[nodeIndex].children ??= []).push(nodes.length - 1);
    });
  });
  const binary = builder.binary();
  const humanBones = Object.fromEntries(order.map((node, index) => [node.name, { node: index }]));
  return packGlb(
    {
      asset: { version: "2.0", generator: "artybox make-placeholder-vrm" },
      extensionsUsed: ["VRMC_vrm"],
      extensions: {
        VRMC_vrm: {
          specVersion: "1.0",
          meta: {
            name: "ArtyBox placeholder",
            version: "1.0",
            authors: ["ArtyBox"],
            licenseUrl: "https://vrm.dev/licenses/1.0/",
            avatarPermission: "everyone",
            commercialUsage: "corporation",
            creditNotation: "unnecessary",
            allowRedistribution: true,
            modification: "allowModificationRedistribution",
          },
          humanoid: { humanBones },
        },
      },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes,
      meshes,
      materials,
      buffers: [{ byteLength: binary.length }],
      bufferViews: builder.views,
      accessors: builder.accessors,
    },
    binary,
  );
}

export function buildPlaceholderVrm() {
  return build();
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  const target = resolve(process.argv[2] ?? "placeholder.vrm");
  const bytes = buildPlaceholderVrm();
  writeFileSync(target, bytes);
  console.log(`wrote ${target} (${bytes.length} bytes)`);
}
