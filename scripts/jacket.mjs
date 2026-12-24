import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { clothLook } from "./accessories.mjs";
import { SIDES } from "./make-placeholder-vrm.mjs";

const FRONT_GAP = 0.2;
const BODY_SEGMENTS = 30;
const BODY_PROFILE = [[0.17, 0.98], [0.168, 1.08], [0.168, 1.2], [0.168, 1.3], [0.15, 1.36], [0.068, 1.385]];
const SLEEVE_START = 0.115;
const SLEEVE_END = 0.67;
const SLEEVE_RADIUS = 0.05;
const SLEEVE_RINGS = 16;
const SHOULDER_BLEND = 0.04;
const SHOULDER_INSET = 0.03;
const ELBOW_BLEND = 0.06;
const WAIST_BLEND = 0.08;
const JOINTS_PER_POINT = 4;

export const JACKET_BONES = ["hips", "spine", "chest", ...SIDES.flatMap(({ name }) => [`${name}UpperArm`, `${name}LowerArm`])];

function bodyGeometry() {
  const profile = BODY_PROFILE.map(([radius, height]) => new THREE.Vector2(radius, height));
  return new THREE.LatheGeometry(profile, BODY_SEGMENTS, FRONT_GAP, 2 * Math.PI - 2 * FRONT_GAP);
}

function sleeveGeometry(sign, armHeight) {
  const length = SLEEVE_END - SLEEVE_START;
  return new THREE.CylinderGeometry(SLEEVE_RADIUS, SLEEVE_RADIUS, length, 14, SLEEVE_RINGS, true)
    .rotateZ((-sign * Math.PI) / 2)
    .translate((sign * (SLEEVE_START + SLEEVE_END)) / 2, armHeight, 0);
}

function share(value, edge, width) {
  return THREE.MathUtils.clamp((value - edge) / width + 0.5, 0, 1);
}

function bodyWeights(height, bones) {
  const aboveHips = share(height, bones.spine.y, WAIST_BLEND);
  const aboveSpine = share(height, bones.chest.y, WAIST_BLEND);
  return { hips: 1 - aboveHips, spine: aboveHips * (1 - aboveSpine), chest: aboveHips * aboveSpine };
}

function sleeveWeights(side, x, bones) {
  const reach = Math.abs(x);
  const pastShoulder = share(reach, Math.abs(bones[`${side}UpperArm`].x) - SHOULDER_INSET, SHOULDER_BLEND);
  const pastElbow = share(reach, Math.abs(bones[`${side}LowerArm`].x), ELBOW_BLEND);
  return { chest: 1 - pastShoulder, [`${side}UpperArm`]: pastShoulder * (1 - pastElbow), [`${side}LowerArm`]: pastShoulder * pastElbow };
}

function skinOf(geometry, weightsAt) {
  const position = geometry.getAttribute("position");
  const joints = new Uint16Array(position.count * JOINTS_PER_POINT);
  const weights = new Float32Array(position.count * JOINTS_PER_POINT);
  for (let point = 0; point < position.count; point += 1) {
    const used = Object.entries(weightsAt(position.getX(point), position.getY(point))).filter(([, weight]) => weight > 0);
    used.forEach(([bone, weight], slot) => {
      joints[point * JOINTS_PER_POINT + slot] = JACKET_BONES.indexOf(bone);
      weights[point * JOINTS_PER_POINT + slot] = weight;
    });
  }
  return { joints, weights };
}

function joined(arrays) {
  const out = new arrays[0].constructor(arrays.reduce((total, array) => total + array.length, 0));
  let offset = 0;
  for (const array of arrays) {
    out.set(array, offset);
    offset += array.length;
  }
  return out;
}

export function jacketPart(bones, seed) {
  const body = bodyGeometry();
  const pieces = [{ geometry: body, ...skinOf(body, (_x, y) => bodyWeights(y, bones)) }];
  for (const { name, sign } of SIDES) {
    const sleeve = sleeveGeometry(sign, bones[`${name}UpperArm`].y);
    pieces.push({ geometry: sleeve, ...skinOf(sleeve, (x) => sleeveWeights(name, x, bones)) });
  }
  return {
    geometry: mergeGeometries(pieces.map((piece) => piece.geometry)),
    joints: joined(pieces.map((piece) => piece.joints)),
    weights: joined(pieces.map((piece) => piece.weights)),
    look: { ...clothLook("Jacket cloth", { kind: "twill", color: "#5d6b3c", seed }), doubleSided: true },
    repeat: [6, 4],
  };
}
