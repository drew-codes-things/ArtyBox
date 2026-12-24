import * as THREE from "three";
import { ModelBuilder } from "./textured-glb.mjs";
import { linearColor, patternTexture, weaveNormalTexture, weaveTexture } from "./textures.mjs";

const NO_ROTATION = [0, 0, 0];
const LENS_SPACING = 0.037;
const LENS_RADIUS = 0.027;
const RIM_THICKNESS = 0.0032;
const TEMPLE_OFFSET = 0.115;
const BOW_WING_LENGTH = 0.055;
const BELT_RADIUS = 0.162;

function plain(name, hex, extra = {}) {
  return { name, factor: [...linearColor(hex), extra.alpha ?? 1], alphaMode: extra.alpha === undefined ? undefined : "BLEND", ...extra };
}

export function clothLook(name, options) {
  return { name, map: weaveTexture(options), normal: weaveNormalTexture({ kind: options.kind }) };
}

function box(width, height, depth, x, y, z) {
  return new THREE.BoxGeometry(width, height, depth).translate(x, y, z);
}

function glassesParts() {
  const frame = plain("Glasses frame", "#2b2230", { roughness: 0.4 });
  const lens = plain("Glasses lens", "#cfe4ef", { alpha: 0.25, roughness: 0.1, doubleSided: true });
  const hingeLength = TEMPLE_OFFSET - LENS_SPACING - LENS_RADIUS;
  const parts = [{ name: "GlassesBridge", look: frame, geometry: box(2 * (LENS_SPACING - LENS_RADIUS), 0.005, 0.005, 0, 0.006, 0) }];
  for (const [side, sign] of [["Left", 1], ["Right", -1]]) {
    parts.push(
      { name: `Glasses${side}Rim`, look: frame, geometry: new THREE.TorusGeometry(LENS_RADIUS, RIM_THICKNESS, 8, 28).translate(sign * LENS_SPACING, 0, 0) },
      { name: `Glasses${side}Lens`, look: lens, geometry: new THREE.CircleGeometry(LENS_RADIUS, 24).translate(sign * LENS_SPACING, 0, 0) },
      { name: `Glasses${side}Hinge`, look: frame, geometry: box(hingeLength, 0.006, 0.005, sign * (TEMPLE_OFFSET - hingeLength / 2), 0.008, 0) },
      { name: `Glasses${side}Temple`, look: frame, geometry: box(0.004, 0.006, 0.12, sign * TEMPLE_OFFSET, 0.008, -0.06) },
    );
  }
  return parts;
}

function hatParts(seed) {
  const felt = clothLook("Hat felt", { kind: "plain", color: "#3a3a48", seed });
  const band = { name: "Hat band", map: patternTexture({ kind: "stripes", color: "#b8303f", accent: "#f2e3c4", seed, size: 64 }) };
  return [
    { name: "Brim", look: felt, repeat: [8, 2], geometry: new THREE.CylinderGeometry(0.17, 0.17, 0.012, 32).translate(0, 0.006, 0) },
    { name: "Crown", look: felt, repeat: [8, 2], geometry: new THREE.CylinderGeometry(0.105, 0.11, 0.15, 32).translate(0, 0.087, 0) },
    { name: "Band", look: band, repeat: [4, 0.5], geometry: new THREE.CylinderGeometry(0.112, 0.112, 0.035, 32).translate(0, 0.04, 0) },
  ];
}

function bowParts(seed) {
  const ribbon = { name: "Bow ribbon", map: patternTexture({ kind: "dots", color: "#c23b5e", accent: "#fff4ea", seed, size: 64 }) };
  const parts = [{ name: "BowKnot", look: ribbon, geometry: new THREE.SphereGeometry(0.014, 14, 10) }];
  for (const [side, sign] of [["Left", 1], ["Right", -1]]) {
    const wing = new THREE.CylinderGeometry(0.032, 0.007, BOW_WING_LENGTH, 16).scale(1, 1, 0.45).rotateZ((-sign * Math.PI) / 2).translate((sign * BOW_WING_LENGTH) / 2, 0, 0);
    parts.push({ name: `Bow${side}Wing`, look: ribbon, repeat: [2, 1], geometry: wing });
  }
  return parts;
}

function bagParts(seed) {
  const canvas = clothLook("Bag canvas", { kind: "twill", color: "#7a5230", seed });
  const leather = plain("Bag leather", "#4a2d1c", { roughness: 0.6 });
  const pouch = new THREE.Matrix4().makeRotationY(Math.PI / 4).setPosition(0.137, -0.03, 0.137);
  return [
    { name: "BagBelt", look: leather, geometry: new THREE.TorusGeometry(BELT_RADIUS, 0.007, 8, 40).rotateX(Math.PI / 2) },
    { name: "BagPouch", look: canvas, repeat: [2, 2], geometry: new THREE.BoxGeometry(0.13, 0.1, 0.05).applyMatrix4(pouch) },
    { name: "BagFlap", look: leather, geometry: box(0.136, 0.045, 0.058, 0, 0.032, 0).applyMatrix4(pouch) },
    { name: "BagButton", look: plain("Bag button", "#d9b45a", { metallic: 0.6, roughness: 0.4 }), geometry: new THREE.SphereGeometry(0.008, 12, 8).translate(0, 0.016, 0.031).applyMatrix4(pouch) },
  ];
}

export const ACCESSORIES = [
  { id: "top-hat", name: "Top hat", root: "Hat", parts: hatParts, attach: { bone: "head", position: [0, 0.2, 0], rotation: NO_ROTATION, scale: 1 } },
  { id: "glasses", name: "Glasses", root: "Glasses", parts: glassesParts, attach: { bone: "head", position: [0, 0.115, 0.113], rotation: NO_ROTATION, scale: 1 } },
  { id: "bow", name: "Hair bow", root: "Bow", parts: bowParts, attach: { bone: "head", position: [0.088, 0.172, 0.05], rotation: [0, 0.6, -0.7], scale: 1 } },
  { id: "bag", name: "Belt bag", root: "Bag", parts: bagParts, attach: { bone: "hips", position: [0, -0.02, 0], rotation: NO_ROTATION, scale: 1 } },
];

export function accessoryFile(accessory) {
  return `Items/${accessory.id}.glb`;
}

export function buildAccessoryGlb(id, { seed = 1 } = {}) {
  const accessory = ACCESSORIES.find((candidate) => candidate.id === id);
  if (!accessory) throw new Error(`there is no accessory called ${id}`);
  const model = new ModelBuilder();
  const nodes = accessory.parts(seed).map((part) => ({ name: part.name, mesh: model.mesh(part.name, part) }));
  return model.pack("artybox accessories", {
    scene: 0,
    scenes: [{ nodes: [nodes.length] }],
    nodes: [...nodes, { name: accessory.root, children: nodes.map((_, index) => index) }],
  });
}
