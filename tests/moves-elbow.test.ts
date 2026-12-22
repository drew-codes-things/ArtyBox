import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { isMirroredFrame, type ArmSide } from "../src/wave";
import { ANGLE_LIMITS, type MoveStep } from "../src/moves/format";
import { SIDES, measureBody, posturesOf, type Body } from "../src/moves/solve";
import { loadPlaceholder } from "./helpers/move-rig";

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
