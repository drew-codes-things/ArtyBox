import * as THREE from "three";
import type { VRM } from "@pixiv/three-vrm";
import { describe, expect, it } from "vitest";
import { isMirroredFrame, type ArmSide } from "../src/wave";
import { ANGLE_LIMITS, type ArmPose, type MoveStep } from "../src/moves/format";
import { MovePlayer } from "../src/moves/player";
import { SIDES, measureBody, posturesOf, type Body } from "../src/moves/solve";
import { loadPlaceholder, relax } from "./helpers/move-rig";

const DOWN = new THREE.Vector3(0, -1, 0);
const AHEAD = new THREE.Vector3(0, 0, 1);
const ELBOWS = [20, 90, ANGLE_LIMITS.arm.elbow[1]];
const DEGREE_STEP = 1;
const MOST_TURN_PER_STEP = THREE.MathUtils.degToRad(4);
const LEAST_FRONTWARD = 0.5;

function degrees([min, max]: readonly [number, number]): number[] {
  return Array.from({ length: (max - min) / DEGREE_STEP + 1 }, (_, index) => min + index * DEGREE_STEP);
}

function forearms(body: Body, side: ArmSide, raise: number, forward: number, elbow: number) {
  const shape = body.arms[side]!;
  const step = { seconds: 1, [`${side}Arm`]: { raise, forward, elbow } } as MoveStep;
  const [{ bones }] = posturesOf(body, { steps: [step] }, 0);
  const upperTurn = bones.get(`${side}UpperArm`)!;
  const upper = shape.upperRest.clone().applyQuaternion(upperTurn);
  const worldTurn = upperTurn.clone().multiply(bones.get(`${side}LowerArm`)!);
  return { upper, lower: shape.lowerRest.clone().applyQuaternion(worldTurn), worldTurn };
}

function frontwardness(upper: THREE.Vector3, lower: THREE.Vector3): number {
  const front = AHEAD.clone().applyQuaternion(new THREE.Quaternion().setFromUnitVectors(DOWN, upper));
  const bend = lower.clone().addScaledVector(upper, -lower.dot(upper)).normalize();
  return bend.dot(front);
}

const FRAME = 1 / 60;
const CLEARLY_BENT = Math.sin(THREE.MathUtils.degToRad(10));
const WAY_ELBOWS = [20, 90, ANGLE_LIMITS.arm.elbow[1]];

function stepped([min, max]: readonly [number, number], by: number): number[] {
  return degrees([0, Math.floor((max - min) / by)]).map((index) => min + index * by);
}

function leastFrontOnTheWay(vrm: VRM, side: ArmSide, poses: readonly ArmPose[], stopAfter = Infinity): number {
  const mirrored = isMirroredFrame(vrm.humanoid.getNormalizedBoneNode("rightLowerArm")!.position.x);
  const inModel = (turn: THREE.Quaternion) => (mirrored ? new THREE.Quaternion(-turn.x, turn.y, -turn.z, turn.w) : turn.clone());
  const node = (bone: "UpperArm" | "LowerArm" | "Hand") => vrm.humanoid.getNormalizedBoneNode(`${side}${bone}`)!;
  const toward = (bone: "LowerArm" | "Hand") => {
    const at = node(bone).position.clone().normalize();
    return mirrored ? new THREE.Vector3(-at.x, at.y, -at.z) : at;
  };
  relax(vrm);
  const player = new MovePlayer();
  player.attach(vrm, mirrored);
  expect(player.play({ steps: poses.map((pose) => ({ seconds: 1, [`${side}Arm`]: pose })) })).toBe(true);
  let least = 1;
  for (let count = 0; player.active; count += 1) {
    if (count === stopAfter) player.stop();
    player.restore();
    player.apply(FRAME);
    const upperTurn = inModel(node("UpperArm").quaternion);
    const upper = toward("LowerArm").applyQuaternion(upperTurn);
    const lower = toward("Hand").applyQuaternion(upperTurn.multiply(inModel(node("LowerArm").quaternion)));
    if (lower.clone().addScaledVector(upper, -lower.dot(upper)).length() > CLEARLY_BENT) least = Math.min(least, frontwardness(upper, lower));
  }
  return least;
}

describe.each([0, 1] as const)("the elbow of a VRM %i character while it moves", (version) => {
  it("stays forward on the whole way from rest to every arm pose and back", async () => {
    const vrm = await loadPlaceholder(version);
    let worst = { front: 1, at: "" };
    for (const raise of stepped(ANGLE_LIMITS.arm.raise, 10)) {
      for (const forward of stepped(ANGLE_LIMITS.arm.forward, 10)) {
        for (const elbow of WAY_ELBOWS) {
          const front = leastFrontOnTheWay(vrm, "right", [{ raise, forward, elbow }]);
          if (front < worst.front) worst = { front, at: `raise ${raise}, forward ${forward}, elbow ${elbow}` };
        }
      }
    }
    expect(worst.front, worst.at).toBeGreaterThan(0);
  }, 120_000);

  it.each(SIDES)("stays forward between two poses of the %s arm and when stopped on the way", async (side) => {
    const vrm = await loadPlaceholder(version);
    const high: ArmPose = { raise: 150, forward: 90, elbow: 90 };
    const back: ArmPose = { raise: 170, forward: 100, elbow: 140 };
    const low: ArmPose = { raise: 40, forward: -20, elbow: 110 };
    for (const poses of [[high, low], [low, back], [back, high]]) {
      expect(leastFrontOnTheWay(vrm, side, poses)).toBeGreaterThan(0);
      expect(leastFrontOnTheWay(vrm, side, poses, 80)).toBeGreaterThan(0);
    }
  });
});

describe.each(SIDES)("the %s elbow over every allowed arm angle", (side) => {
  it("never bends backwards and never jumps between neighbouring angles", async () => {
    const vrm = await loadPlaceholder(1);
    const body = measureBody(vrm, isMirroredFrame(vrm.humanoid.getNormalizedBoneNode("rightLowerArm")!.position.x));
    const raises = degrees(ANGLE_LIMITS.arm.raise);
    let backwards = { frontward: 1, at: "" };
    let jump = { turned: 0, at: "" };
    for (const elbow of ELBOWS) {
      let row: THREE.Quaternion[] = [];
      for (const forward of degrees(ANGLE_LIMITS.arm.forward)) {
        const next: THREE.Quaternion[] = [];
        for (const [index, raise] of raises.entries()) {
          const { upper, lower, worldTurn } = forearms(body, side, raise, forward, elbow);
          const at = `raise ${raise}, forward ${forward}, elbow ${elbow}`;
          const frontward = frontwardness(upper, lower);
          if (frontward < backwards.frontward) backwards = { frontward, at };
          for (const neighbour of [next[index - 1], row[index]]) {
            const turned = neighbour?.angleTo(worldTurn) ?? 0;
            if (turned > jump.turned) jump = { turned, at };
          }
          next.push(worldTurn);
        }
        row = next;
      }
    }
    expect(backwards.frontward, backwards.at).toBeGreaterThan(LEAST_FRONTWARD);
    expect(jump.turned, jump.at).toBeLessThan(MOST_TURN_PER_STEP);
  });

  it("never jumps between neighbouring elbow angles", async () => {
    const vrm = await loadPlaceholder(1);
    const body = measureBody(vrm, false);
    let widest = 0;
    for (const raise of [0, 90, 144, 170]) {
      for (const forward of [-20, 0, 90, 100]) {
        let previous: THREE.Quaternion | null = null;
        for (const elbow of degrees(ANGLE_LIMITS.arm.elbow)) {
          const { worldTurn } = forearms(body, side, raise, forward, elbow);
          widest = Math.max(widest, previous?.angleTo(worldTurn) ?? 0);
          previous = worldTurn;
        }
      }
    }
    expect(widest).toBeLessThan(MOST_TURN_PER_STEP);
  });
});
