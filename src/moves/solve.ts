import * as THREE from "three";
import type { VRM, VRMHumanBoneName } from "@pixiv/three-vrm";
import { ARM_DOWN_ANGLE, type ArmSide } from "../wave";
import type { ArmPose, HandTarget, HeadAngles, Move, MoveStep, TorsoAngles } from "./format";

export interface Posture {
  bones: ReadonlyMap<VRMHumanBoneName, THREE.Quaternion>;
  knees: number;
  sway: number;
}

export interface LegShape {
  upper: number;
  lower: number;
}

interface ArmShape {
  shoulder: THREE.Vector3;
  upper: number;
  lower: number;
  upperRest: THREE.Vector3;
  lowerRest: THREE.Vector3;
}

export interface Body {
  mirrored: boolean;
  scale: number;
  hips: THREE.Vector3;
  chest: THREE.Vector3;
  neck: THREE.Vector3;
  head: THREE.Vector3;
  arms: Record<ArmSide, ArmShape | null>;
  legs: LegShape;
}

export interface CrouchedLegs {
  drop: number;
  shift: number;
  upper: THREE.Quaternion;
  lower: THREE.Quaternion;
  foot: THREE.Quaternion;
}

export interface ArmTurns {
  upper: THREE.Quaternion;
  lower: THREE.Quaternion;
}

interface Reach {
  wrist: THREE.Vector3;
  pole: THREE.Vector3;
}

interface Held {
  head?: HeadAngles;
  torso?: TorsoAngles;
  left?: HandTarget | ArmPose;
  right?: HandTarget | ArmPose;
  shoulders: number;
  knees: number;
  sway: number;
}

export const NO_POSTURE: Posture = { bones: new Map(), knees: 0, sway: 0 };
export const SIDES: readonly ArmSide[] = ["left", "right"];

const REFERENCE_HIPS_HEIGHT = 0.95;
const DEFAULT_LEG = 0.42;
const SPINE_SHARE = 0.5;
const NECK_SHARE = 0.35;
const SHOULDER_RAISE = 0.3;
const FINGER_CURL = 1.25;
const FINGERS = ["Index", "Middle", "Ring", "Little"] as const;
const CURLED_FINGERS = ["Middle", "Ring", "Little"] as const;
const FINGER_JOINTS = ["Proximal", "Intermediate", "Distal"] as const;
const DEEPEST_THIGH = 0.55;
const WIDEST_SWAY = 0.07;
const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);
const FORWARD = new THREE.Vector3(0, 0, 1);
const PALM = new THREE.Vector3(0, -1, 0);

export function canonicalVector(vector: THREE.Vector3, mirrored: boolean): THREE.Vector3 {
  return mirrored ? new THREE.Vector3(-vector.x, vector.y, -vector.z) : vector.clone();
}

export function canonicalTurn(turn: THREE.Quaternion, mirrored: boolean): THREE.Quaternion {
  return mirrored ? new THREE.Quaternion(-turn.x, turn.y, -turn.z, turn.w) : turn.clone();
}

function sign(side: ArmSide): number {
  return side === "left" ? 1 : -1;
}

function radians(degrees: number): number {
  return THREE.MathUtils.degToRad(degrees);
}

function turnOf(x: number, y: number, z: number): THREE.Quaternion {
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, "YXZ"));
}

export function measureBody(vrm: VRM, mirrored: boolean): Body {
  const node = (bone: VRMHumanBoneName) => vrm.humanoid.getNormalizedBoneNode(bone);
  const local = (target: THREE.Object3D) => canonicalVector(target.position, mirrored);
  const from = (ancestor: THREE.Object3D | null, bone: VRMHumanBoneName): THREE.Vector3 => {
    const total = new THREE.Vector3();
    for (let current = node(bone); current && current !== ancestor; current = current.parent) total.add(local(current));
    return total;
  };
  const hipsNode = node("hips");
  const chestName = node("chest") ? "chest" : "spine";
  const chestNode = node(chestName);
  const hips = hipsNode ? local(hipsNode) : new THREE.Vector3(0, REFERENCE_HIPS_HEIGHT, 0);
  const arm = (side: ArmSide): ArmShape | null => {
    const lower = node(`${side}LowerArm`);
    const hand = node(`${side}Hand`);
    if (!node(`${side}UpperArm`) || !lower || !hand) return null;
    const toElbow = local(lower);
    const toWrist = local(hand);
    return {
      shoulder: from(chestNode, `${side}UpperArm`),
      upper: toElbow.length(),
      lower: toWrist.length(),
      upperRest: toElbow.normalize(),
      lowerRest: toWrist.normalize(),
    };
  };
  const shin = node("rightLowerLeg");
  const foot = node("rightFoot");
  return {
    mirrored,
    scale: hips.y / REFERENCE_HIPS_HEIGHT,
    hips,
    chest: hips.clone().add(from(hipsNode, chestName)),
    neck: from(chestNode, "neck"),
    head: from(node("neck") ?? chestNode, "head"),
    arms: { left: arm("left"), right: arm("right") },
    legs: { upper: shin ? shin.position.length() : DEFAULT_LEG, lower: foot ? foot.position.length() : DEFAULT_LEG },
  };
}

function bentToward(direction: THREE.Vector3, hint: THREE.Vector3): THREE.Vector3 {
  return hint.clone().addScaledVector(direction, -hint.dot(direction)).normalize();
}

function armTurns(shape: ArmShape, upperDirection: THREE.Vector3, lowerDirection: THREE.Vector3): ArmTurns {
  const upper = new THREE.Quaternion().setFromUnitVectors(shape.upperRest, upperDirection);
  const within = lowerDirection.clone().applyQuaternion(upper.clone().invert());
  return { upper, lower: new THREE.Quaternion().setFromUnitVectors(shape.lowerRest, within) };
}

function restRaise(armSpread: number): number {
  return Math.PI / 2 - ARM_DOWN_ANGLE + armSpread;
}

function armFromAngles(shape: ArmShape, side: ArmSide, pose: ArmPose, armSpread: number): ArmTurns {
  const raise = Math.max(restRaise(armSpread), radians(pose.raise));
  const around = radians(pose.forward);
  const upper = new THREE.Vector3(sign(side) * Math.sin(raise) * Math.cos(around), -Math.cos(raise), Math.sin(raise) * Math.sin(around));
  const bend = FORWARD.clone().applyQuaternion(new THREE.Quaternion().setFromUnitVectors(DOWN, upper));
  const elbow = radians(pose.elbow);
  return armTurns(shape, upper, upper.clone().multiplyScalar(Math.cos(elbow)).addScaledVector(bend, Math.sin(elbow)));
}

function armToward(shape: ArmShape, { wrist, pole }: Reach): ArmTurns {
  const reach = wrist.clone().sub(shape.shoulder);
  const longest = (shape.upper + shape.lower) * 0.999;
  const distance = THREE.MathUtils.clamp(reach.length(), Math.abs(shape.upper - shape.lower) + 0.01, longest);
  const toward = reach.normalize();
  const cosine = (shape.upper ** 2 + distance ** 2 - shape.lower ** 2) / (2 * shape.upper * distance);
  const opening = Math.acos(THREE.MathUtils.clamp(cosine, -1, 1));
  const upper = toward.clone().multiplyScalar(Math.cos(opening)).addScaledVector(bentToward(toward, pole), Math.sin(opening));
  const elbow = shape.shoulder.clone().addScaledVector(upper, shape.upper);
  const end = shape.shoulder.clone().addScaledVector(toward, distance);
  return armTurns(shape, upper, end.sub(elbow).normalize());
}

function palmUp(shape: ArmShape, turns: ArmTurns): ArmTurns {
  const world = turns.upper.clone().multiply(turns.lower);
  const forearm = shape.lowerRest.clone().applyQuaternion(world);
  const palm = bentToward(forearm, PALM.clone().applyQuaternion(world));
  const angle = Math.atan2(new THREE.Vector3().crossVectors(forearm, palm).dot(UP), palm.dot(UP));
  const twisted = new THREE.Quaternion().setFromAxisAngle(forearm, angle).multiply(world);
  return { upper: turns.upper, lower: turns.upper.clone().invert().multiply(twisted) };
}

function reachFor(body: Body, shape: ArmShape, side: ArmSide, target: Exclude<HandTarget, "rest">, head: THREE.Quaternion, neck: THREE.Quaternion): Reach {
  const out = sign(side);
  const length = shape.upper + shape.lower;
  const down = new THREE.Vector3(out * 0.8, -1, -0.1);
  const near = (x: number, y: number, z: number) => new THREE.Vector3(out * x, y, z).multiplyScalar(body.scale);
  const along = (x: number, y: number, z: number) => shape.shoulder.clone().addScaledVector(new THREE.Vector3(out * x, y, z), length);
  const belowChest = () => body.hips.clone().sub(body.chest);
  switch (target) {
    case "chin": {
      const skull = body.neck.clone().add(body.head.clone().applyQuaternion(neck));
      return { wrist: skull.add(near(0.025, -0.07, 0.2).applyQuaternion(neck.clone().multiply(head))), pole: new THREE.Vector3(out * 0.35, -1, 0.1) };
    }
    case "chest":
      return { wrist: near(0.04, 0.03, 0.22), pole: down };
    case "belly":
      return { wrist: belowChest().add(near(0.08, 0.17, 0.25)), pole: new THREE.Vector3(out, -0.3, -0.2) };
    case "hip":
      return { wrist: belowChest().add(near(0.25, 0.08, 0.03)), pole: new THREE.Vector3(out, 0.1, -0.5) };
    case "open":
      return { wrist: along(0.42, -0.5, 0.55), pole: new THREE.Vector3(out * 0.3, -1, -0.4) };
    case "forward":
      return { wrist: along(-0.05, -0.1, 0.92), pole: down };
    case "point":
      return { wrist: along(-0.18, -0.02, 0.97), pole: down };
    case "side":
      return { wrist: along(0.98, 0, 0.1), pole: down };
    case "up":
      return { wrist: along(0.34, 0.93, 0.05), pole: new THREE.Vector3(out, 0, 0.1) };
  }
}

function curlFingers(bones: Map<VRMHumanBoneName, THREE.Quaternion>, side: ArmSide, isPointing: boolean): void {
  for (const finger of FINGERS) {
    for (const joint of FINGER_JOINTS) bones.delete(`${side}${finger}${joint}`);
  }
  if (!isPointing) return;
  for (const finger of CURLED_FINGERS) {
    for (const joint of FINGER_JOINTS) bones.set(`${side}${finger}${joint}`, turnOf(0, 0, -sign(side) * FINGER_CURL));
  }
}

function carry(held: Held, step: MoveStep): Held {
  return {
    head: step.head ?? held.head,
    torso: step.torso ?? held.torso,
    left: step.leftHand ?? step.leftArm ?? held.left,
    right: step.rightHand ?? step.rightArm ?? held.right,
    shoulders: step.shoulders ?? held.shoulders,
    knees: step.knees ?? held.knees,
    sway: step.sway ?? held.sway,
  };
}

function postureOf(body: Body, held: Held, armSpread: number): Posture {
  const bones = new Map<VRMHumanBoneName, THREE.Quaternion>();
  let neck = new THREE.Quaternion();
  let head = new THREE.Quaternion();
  if (held.head) {
    const { nod, turn, tilt } = held.head;
    const at = (share: number) => turnOf(radians(nod) * share, radians(turn) * share, -radians(tilt) * share);
    neck = at(NECK_SHARE);
    head = at(1 - NECK_SHARE);
    bones.set("neck", neck).set("head", head);
  }
  if (held.torso) {
    const { lean, turn, side } = held.torso;
    const at = (share: number) => turnOf(radians(lean) * share, radians(turn) * share, -radians(side) * share);
    bones.set("spine", at(SPINE_SHARE)).set("chest", at(1 - SPINE_SHARE));
  }
  if (held.shoulders > 0) {
    for (const side of SIDES) bones.set(`${side}Shoulder`, turnOf(0, 0, sign(side) * held.shoulders * SHOULDER_RAISE));
  }
  for (const side of SIDES) {
    const wanted = held[side];
    const shape = body.arms[side];
    if (!shape || wanted === undefined || wanted === "rest") continue;
    let turns: ArmTurns;
    if (typeof wanted === "string") {
      turns = armToward(shape, reachFor(body, shape, side, wanted, head, neck));
      if (wanted === "open") turns = palmUp(shape, turns);
      curlFingers(bones, side, wanted === "point");
    } else turns = armFromAngles(shape, side, wanted, armSpread);
    bones.set(`${side}UpperArm`, turns.upper).set(`${side}LowerArm`, turns.lower);
  }
  for (const [bone, turn] of bones) bones.set(bone, canonicalTurn(turn, body.mirrored));
  return { bones, knees: held.knees, sway: held.sway };
}

function elbowBend(shape: ArmShape, turns: ArmTurns, mirrored: boolean) {
  const upperTurn = turns.upper.clone().multiply(turns.lower);
  const upper = canonicalVector(shape.upperRest, mirrored).applyQuaternion(turns.upper);
  const forearm = canonicalVector(shape.lowerRest, mirrored).applyQuaternion(upperTurn);
  const front = canonicalVector(FORWARD, mirrored).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(DOWN, upper));
  const aside = new THREE.Vector3().crossVectors(upper, front);
  return { upper, forearm, front, aside, amounts: new THREE.Vector3(forearm.dot(front), forearm.dot(aside), upper.angleTo(forearm)) };
}

export function keepElbowAhead(body: Body, side: ArmSide, from: ArmTurns, to: ArmTurns, between: ArmTurns, share: number): THREE.Quaternion {
  const shape = body.arms[side]!;
  const bendOf = (turns: ArmTurns) => elbowBend(shape, turns, body.mirrored);
  const { x: ahead, y: sideways, z: flex } = bendOf(from).amounts.lerp(bendOf(to).amounts, share);
  const { upper, forearm, front, aside } = bendOf(between);
  const around = Math.atan2(sideways, ahead);
  const bend = front.multiplyScalar(Math.cos(around)).addScaledVector(aside, Math.sin(around));
  const wanted = upper.multiplyScalar(Math.cos(flex)).addScaledVector(bend, Math.sin(flex));
  const correction = new THREE.Quaternion().setFromUnitVectors(forearm, wanted);
  return between.upper.clone().invert().multiply(correction).multiply(between.upper).multiply(between.lower);
}

export function posturesOf(body: Body, move: Move, armSpread: number): Posture[] {
  let held: Held = { shoulders: 0, knees: 0, sway: 0 };
  return move.steps.map((step) => {
    held = carry(held, step);
    return postureOf(body, held, armSpread);
  });
}

export function restTurns(body: Body, armSpread: number): Map<VRMHumanBoneName, THREE.Quaternion> {
  const turns = new Map<VRMHumanBoneName, THREE.Quaternion>();
  for (const side of SIDES) {
    const shape = body.arms[side];
    if (!shape) continue;
    const arm = armFromAngles(shape, side, { raise: 0, forward: 0, elbow: 0 }, armSpread);
    turns.set(`${side}UpperArm`, canonicalTurn(arm.upper, body.mirrored)).set(`${side}LowerArm`, canonicalTurn(arm.lower, body.mirrored));
  }
  return turns;
}

export function crouch(legs: LegShape, scale: number, knees: number, sway: number): CrouchedLegs {
  const thigh = knees * DEEPEST_THIGH;
  const across = legs.upper * Math.sin(thigh);
  const shin = Math.asin(across / Math.max(legs.lower, across));
  const height = legs.upper * Math.cos(thigh) + legs.lower * Math.cos(shin);
  const shift = sway * WIDEST_SWAY * scale;
  const lean = -Math.asin(THREE.MathUtils.clamp(shift / height, -1, 1));
  const upper = new THREE.Quaternion().setFromAxisAngle(FORWARD, lean).multiply(turnOf(-thigh, 0, 0));
  const lower = turnOf(thigh + shin, 0, 0);
  const foot = upper.clone().multiply(lower).invert();
  return { drop: legs.upper + legs.lower - height * Math.cos(lean), shift, upper, lower, foot };
}
