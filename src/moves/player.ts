import * as THREE from "three";
import type { VRM, VRMHumanBoneName } from "@pixiv/three-vrm";
import { MOVE_LIMITS, type Move } from "./format";
import { NO_POSTURE, SIDES, canonicalTurn, canonicalVector, crouch, keepElbowAhead, measureBody, posturesOf, restTurns, type Body, type Posture } from "./solve";

export const MAX_TURN_PER_SECOND = 4;
const SHORTEST_STEP_SECONDS = 0.5;
const MAX_KNEES_PER_SECOND = 2;
const MAX_SWAY_PER_SECOND = 4;
const SMOOTHSTEP_PEAK = 1.5;
const LONGEST_FRAME = 0.1;
const RETURN_SECONDS = 0.6;
const SETTLED = 0.002;
const UPPER_ARM_PACES = [1, 0.5, 0.25, 0];

interface Keyframe {
  posture: Posture;
  at: number;
}

interface Written {
  base: THREE.Quaternion;
  baseAt: THREE.Vector3;
  turn: THREE.Quaternion;
  at: THREE.Vector3;
}

interface Joint {
  bone: VRMHumanBoneName;
  node: THREE.Object3D;
  shown: THREE.Quaternion | null;
}

const LEG_BONES: readonly VRMHumanBoneName[] = SIDES.flatMap((side): VRMHumanBoneName[] => [`${side}UpperLeg`, `${side}LowerLeg`, `${side}Foot`]);

function neededSeconds(from: Posture, to: Posture, rest: ReadonlyMap<VRMHumanBoneName, THREE.Quaternion>): number {
  const still = new THREE.Quaternion();
  let widest = 0;
  for (const bone of new Set([...from.bones.keys(), ...to.bones.keys()])) {
    const home = rest.get(bone) ?? still;
    widest = Math.max(widest, (from.bones.get(bone) ?? home).angleTo(to.bones.get(bone) ?? home));
  }
  const slowest = Math.max(widest / MAX_TURN_PER_SECOND, Math.abs(to.knees - from.knees) / MAX_KNEES_PER_SECOND, Math.abs(to.sway - from.sway) / MAX_SWAY_PER_SECOND);
  return SMOOTHSTEP_PEAK * slowest;
}

function turnBetween(from: Posture, to: Posture, share: number, bone: VRMHumanBoneName, under: THREE.Quaternion): THREE.Quaternion {
  return (from.bones.get(bone) ?? under).clone().slerp(to.bones.get(bone) ?? under, share);
}

function approach(from: number, to: number, most: number): number {
  return from + THREE.MathUtils.clamp(to - from, -most, most);
}

export function fittedTo(move: Move, seconds: number): Move {
  const described = move.steps.reduce((sum, step) => sum + step.seconds, 0);
  const pace = Math.max(MOVE_LIMITS.minStepSeconds, seconds - RETURN_SECONDS) / described;
  return { ...move, steps: move.steps.map((step) => ({ ...step, seconds: Math.max(MOVE_LIMITS.minStepSeconds, step.seconds * pace) })) };
}

export class MovePlayer {
  private body: Body | null = null;
  private vrm: VRM | null = null;
  private joints: Joint[] = [];
  private frames: Keyframe[] = [];
  private age = 0;
  private knees = 0;
  private sway = 0;
  private legsUsed = false;
  private stopping = false;
  private readonly written = new Map<THREE.Object3D, Written>();

  get active(): boolean {
    return this.frames.length > 0;
  }

  get wholeBody(): boolean {
    return this.legsUsed || this.joints.some((joint) => joint.bone.endsWith("UpperArm"));
  }

  attach(vrm: VRM, mirrored: boolean): void {
    this.written.clear();
    this.end();
    this.vrm = vrm;
    this.body = measureBody(vrm, mirrored);
  }

  play(move: Move, armSpread = 0): boolean {
    if (!this.body || this.active) return false;
    const rest = restTurns(this.body, armSpread);
    const postures = posturesOf(this.body, move, armSpread);
    const frames: Keyframe[] = [{ posture: NO_POSTURE, at: 0 }];
    let described = 0;
    postures.forEach((posture, index) => {
      described += Math.max(move.steps[index].seconds, SHORTEST_STEP_SECONDS, neededSeconds(frames[frames.length - 1].posture, posture, rest));
      frames.push({ posture, at: described });
    });
    if (described > MOVE_LIMITS.maxSeconds) return false;
    const last = frames[frames.length - 1];
    frames.push({ posture: NO_POSTURE, at: described + Math.max(RETURN_SECONDS, neededSeconds(last.posture, NO_POSTURE, rest)) });
    this.start(frames, postures);
    return true;
  }

  stop(): void {
    if (!this.active || this.stopping) return;
    this.stopping = true;
    const bones = new Map<VRMHumanBoneName, THREE.Quaternion>();
    for (const { bone, shown } of this.joints) {
      if (shown && !(this.legsUsed && LEG_BONES.includes(bone))) bones.set(bone, shown.clone());
    }
    this.frames = [{ posture: { bones, knees: this.knees, sway: this.sway }, at: 0 }, { posture: NO_POSTURE, at: RETURN_SECONDS }];
    this.age = 0;
  }

  cancel(): void {
    this.restore();
    this.end();
  }

  restore(): void {
    for (const [node, { base, baseAt, turn, at }] of this.written) {
      if (node.quaternion.equals(turn)) node.quaternion.copy(base);
      if (node.position.equals(at)) node.position.copy(baseAt);
    }
    this.written.clear();
  }

  apply(deltaSeconds: number): void {
    if (!this.active) return;
    const delta = THREE.MathUtils.clamp(deltaSeconds, 0, LONGEST_FRAME);
    this.age += delta;
    const next = this.frames.findIndex((frame) => frame.at > this.age);
    const to = this.frames[next < 0 ? this.frames.length - 1 : next];
    const from = next < 0 ? to : this.frames[next - 1];
    const share = next < 0 ? 1 : THREE.MathUtils.smoothstep(this.age, from.at, to.at);
    this.knees = approach(this.knees, THREE.MathUtils.lerp(from.posture.knees, to.posture.knees, share), MAX_KNEES_PER_SECOND * delta);
    this.sway = approach(this.sway, THREE.MathUtils.lerp(from.posture.sway, to.posture.sway, share), MAX_SWAY_PER_SECOND * delta);
    const legs = this.legsUsed ? this.bendLegs() : null;
    let away = Math.abs(this.knees) + Math.abs(this.sway);
    const arms = this.turnArms(from.posture, to.posture, share, MAX_TURN_PER_SECOND * delta);
    for (const joint of this.joints) {
      const under = joint.node.quaternion.clone();
      const bent = legs?.get(joint.bone);
      joint.shown ??= under.clone();
      if (bent) joint.shown.copy(bent).multiply(under);
      else if (!arms.has(joint)) joint.shown.rotateTowards(turnBetween(from.posture, to.posture, share, joint.bone, under), MAX_TURN_PER_SECOND * delta);
      away = Math.max(away, joint.shown.angleTo(under));
      this.write(joint.node, joint.shown);
    }
    if (next < 0 && away < SETTLED) this.cancel();
  }

  private turnArms(from: Posture, to: Posture, share: number, most: number): ReadonlySet<Joint> {
    const turned = new Set<Joint>();
    for (const side of SIDES) {
      const upper = this.joints.find((joint) => joint.bone === `${side}UpperArm`);
      const lower = this.joints.find((joint) => joint.bone === `${side}LowerArm`);
      if (!upper || !lower) continue;
      const upperUnder = upper.node.quaternion;
      const lowerUnder = lower.node.quaternion;
      const armOf = (posture: Posture) => ({ upper: posture.bones.get(upper.bone) ?? upperUnder, lower: posture.bones.get(lower.bone) ?? lowerUnder });
      const upperGoal = turnBetween(from, to, share, upper.bone, upperUnder);
      const lowerTwist = turnBetween(from, to, share, lower.bone, lowerUnder);
      const upperShown = (upper.shown ??= upperUnder.clone());
      const lowerShown = (lower.shown ??= lowerUnder.clone());
      let reached = upperShown;
      let lowerGoal = lowerTwist;
      for (const pace of UPPER_ARM_PACES) {
        reached = upperShown.clone().rotateTowards(upperGoal, most * pace);
        lowerGoal = keepElbowAhead(this.body!, side, armOf(from), armOf(to), { upper: reached, lower: lowerTwist }, share);
        if (lowerShown.angleTo(lowerGoal) <= most) break;
      }
      upperShown.copy(reached);
      lowerShown.rotateTowards(lowerGoal, most);
      turned.add(upper).add(lower);
    }
    return turned;
  }

  private start(frames: Keyframe[], postures: readonly Posture[]): void {
    this.end();
    this.legsUsed = postures.some((posture) => posture.knees !== 0 || posture.sway !== 0);
    const bones = new Set(postures.flatMap((posture) => [...posture.bones.keys()]));
    if (this.legsUsed) for (const bone of LEG_BONES) bones.add(bone);
    this.joints = [...bones].flatMap((bone) => {
      const node = this.vrm!.humanoid.getNormalizedBoneNode(bone);
      return node ? [{ bone, node, shown: null }] : [];
    });
    this.frames = frames;
  }

  private end(): void {
    this.frames = [];
    this.joints = [];
    this.age = 0;
    this.knees = 0;
    this.sway = 0;
    this.legsUsed = false;
    this.stopping = false;
  }

  private bendLegs(): Map<VRMHumanBoneName, THREE.Quaternion> {
    const body = this.body!;
    const legs = crouch(body.legs, body.scale, this.knees, this.sway);
    const turns = new Map<VRMHumanBoneName, THREE.Quaternion>();
    for (const side of SIDES) {
      turns.set(`${side}UpperLeg`, canonicalTurn(legs.upper, body.mirrored));
      turns.set(`${side}LowerLeg`, canonicalTurn(legs.lower, body.mirrored));
      turns.set(`${side}Foot`, canonicalTurn(legs.foot, body.mirrored));
    }
    const hips = this.vrm!.humanoid.getNormalizedBoneNode("hips");
    if (hips) {
      const offset = canonicalVector(new THREE.Vector3(legs.shift, -legs.drop, 0), body.mirrored);
      this.write(hips, hips.quaternion, hips.position.clone().add(offset));
    }
    return turns;
  }

  private write(node: THREE.Object3D, turn: THREE.Quaternion, at: THREE.Vector3 = node.position): void {
    const kept = this.written.get(node);
    const base = kept?.base ?? node.quaternion.clone();
    const baseAt = kept?.baseAt ?? node.position.clone();
    node.quaternion.copy(turn);
    node.position.copy(at);
    this.written.set(node, { base, baseAt, turn: node.quaternion.clone(), at: node.position.clone() });
  }
}
