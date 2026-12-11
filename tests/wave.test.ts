import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { ARM_DOWN_ANGLE, MAX_ARM_SPREAD, T_POSE_REST, armSpreadFor, inFrame, isMirroredFrame, measureArmRest, relativeToRest, relaxedArm, waveArm, waveRaise, type ArmAngles, type ArmRest, type ArmSide } from "../src/wave";

const SHOULDER_Y = 1.4;
const SHOULDER_X = 0.2;
const UPPER_ARM_LENGTH = 0.28;
const FOREARM_LENGTH = 0.25;
const HEAD_Y = 1.55;
const HEAD_HALF_WIDTH = 0.12;
const AT_PEAK = 0.5;

interface Rig {
  root: THREE.Group;
  upper: THREE.Object3D;
  lower: THREE.Object3D;
  hand: THREE.Object3D;
}

const A_POSE_UPPER_DOWN = 1.15;
const A_POSE_FOREARM_DOWN = 1.34;
const FOREARM_TWIST_TOLERANCE = 0.2;

function buildRig(side: ArmSide, mirrored: boolean, restPose: "t" | "a" = "t"): Rig {
  const direction = (side === "right" ? -1 : 1) * (mirrored ? -1 : 1);
  const root = new THREE.Group();
  root.rotation.y = mirrored ? Math.PI : 0;
  const upper = new THREE.Object3D();
  upper.position.set(direction * SHOULDER_X, SHOULDER_Y, 0);
  const lower = new THREE.Object3D();
  const upperDown = restPose === "a" ? A_POSE_UPPER_DOWN : 0;
  const forearmDown = restPose === "a" ? A_POSE_FOREARM_DOWN : 0;
  lower.position.set(direction * UPPER_ARM_LENGTH * Math.cos(upperDown), -UPPER_ARM_LENGTH * Math.sin(upperDown), 0);
  const hand = new THREE.Object3D();
  hand.position.set(direction * FOREARM_LENGTH * Math.cos(forearmDown), -FOREARM_LENGTH * Math.sin(forearmDown), 0);
  upper.add(lower);
  lower.add(hand);
  root.add(upper);
  return { root, upper, lower, hand };
}

function pose(rig: Rig, angles: ArmAngles, mirrored = false, side: ArmSide = "right", rest: ArmRest = T_POSE_REST): { shoulder: THREE.Vector3; elbow: THREE.Vector3; hand: THREE.Vector3 } {
  const relative = relativeToRest(angles, side, rest);
  const upper = inFrame(relative.upper, mirrored);
  const lower = inFrame(relative.lower, mirrored);
  rig.upper.rotation.set(upper.x, upper.y, upper.z);
  rig.lower.rotation.set(lower.x, lower.y, lower.z);
  rig.root.updateMatrixWorld(true);
  return {
    shoulder: rig.upper.getWorldPosition(new THREE.Vector3()),
    elbow: rig.lower.getWorldPosition(new THREE.Vector3()),
    hand: rig.hand.getWorldPosition(new THREE.Vector3()),
  };
}

const RIG_KINDS = [
  { label: "a VRM 1 rig, facing the camera along +Z", mirrored: false },
  { label: "a VRM 0 rig, turned half a turn by the loader so its own axes are mirrored", mirrored: true },
];

describe("relaxed arms", () => {
  for (const { label, mirrored } of RIG_KINDS) for (const side of ["left", "right"] as const) {
    it(`hang down at the ${side} side, slightly forward, clear of the body, on ${label}`, () => {
      const { shoulder, elbow, hand } = pose(buildRig(side, mirrored), relaxedArm(side), mirrored);
      const outward = side === "right" ? -1 : 1;
      expect(hand.y).toBeLessThan(shoulder.y - 0.35);
      expect(elbow.y).toBeLessThan(shoulder.y - 0.2);
      expect(hand.x * outward).toBeGreaterThan(SHOULDER_X);
      expect(hand.z).toBeGreaterThanOrEqual(0);
    });
  }

  it("are not the stiff 45 degree A-pose", () => {
    expect(ARM_DOWN_ANGLE).toBeGreaterThan(1.2);
  });

  it("mirror exactly between the two sides", () => {
    const left = pose(buildRig("left", false), relaxedArm("left"));
    const right = pose(buildRig("right", false), relaxedArm("right"));
    expect(left.hand.x).toBeCloseTo(-right.hand.x, 8);
    expect(left.hand.y).toBeCloseTo(right.hand.y, 8);
    expect(left.hand.z).toBeCloseTo(right.hand.z, 8);
  });
});

describe("waveArm", () => {
  for (const { label, mirrored } of RIG_KINDS) {
    describe(label, () => {
      it("starts and ends exactly at the relaxed pose", () => {
        const rig = buildRig("right", mirrored);
        const rest = pose(rig, relaxedArm("right"), mirrored);
        for (const progress of [0, 1]) {
          const at = pose(rig, waveArm(progress), mirrored);
          expect(at.hand.distanceTo(rest.hand)).toBeLessThan(1e-6);
        }
      });

      it("raises the elbow out to the side with the forearm up and the hand above the elbow", () => {
        const { shoulder, elbow, hand } = pose(buildRig("right", mirrored), waveArm(AT_PEAK), mirrored);
        expect(elbow.y).toBeGreaterThanOrEqual(shoulder.y);
        expect(elbow.x).toBeLessThan(-SHOULDER_X - 0.15);
        expect(hand.y).toBeGreaterThan(elbow.y + 0.15);
      });

      it("holds the hand in front of the shoulder line so the close-up keeps it in view", () => {
        const rig = buildRig("right", mirrored);
        const { hand, shoulder } = pose(rig, waveArm(0.5), mirrored);
        expect(hand.z).toBeGreaterThan(shoulder.z + 0.05);
      });

      it("never folds behind the head or crosses to the head, at any moment of the wave", () => {
        const rig = buildRig("right", mirrored);
        for (let step = 0; step <= 100; step += 1) {
          const progress = step / 100;
          const { hand, elbow } = pose(rig, waveArm(progress), mirrored);
          expect(hand.z).toBeGreaterThanOrEqual(-0.03);
          expect(elbow.z).toBeGreaterThanOrEqual(-0.03);
          if (waveRaise(progress) > 0.9) {
            expect(hand.x).toBeLessThan(-(HEAD_HALF_WIDTH + 0.12));
            expect(hand.y).toBeGreaterThan(SHOULDER_Y);
          }
        }
        expect(HEAD_Y).toBeGreaterThan(SHOULDER_Y);
      });

      it("swings the hand side to side while it is raised", () => {
        const rig = buildRig("right", mirrored);
        const xs = Array.from({ length: 60 }, (_, step) => pose(rig, waveArm(0.3 + (0.4 * step) / 60), mirrored).hand.x);
        expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(0.15);
      });
    });
  }
});

describe("frame detection", () => {
  it("finds a mirrored frame from which side the right forearm hangs on", () => {
    expect(isMirroredFrame(-0.28)).toBe(false);
    expect(isMirroredFrame(0.28)).toBe(true);
  });

  it("gives the same world pose on both rig kinds", () => {
    const plain = pose(buildRig("right", false), waveArm(AT_PEAK), false);
    const mirrored = pose(buildRig("right", true), waveArm(AT_PEAK), true);
    expect(mirrored.hand.distanceTo(plain.hand)).toBeLessThan(1e-6);
    expect(mirrored.elbow.distanceTo(plain.elbow)).toBeLessThan(1e-6);
  });

  it("without the frame correction a VRM 0 rig gets the wrong pose", () => {
    const plain = pose(buildRig("right", false), waveArm(AT_PEAK), false);
    const uncorrected = pose(buildRig("right", true), waveArm(AT_PEAK), false);
    expect(uncorrected.hand.distanceTo(plain.hand)).toBeGreaterThan(0.2);
  });
});

describe("a model whose rest pose is an A pose instead of a T pose", () => {
  const rest = measureArmRest(
    { x: -UPPER_ARM_LENGTH * Math.cos(A_POSE_UPPER_DOWN), y: -UPPER_ARM_LENGTH * Math.sin(A_POSE_UPPER_DOWN) },
    { x: -FOREARM_LENGTH * Math.cos(A_POSE_FOREARM_DOWN), y: -FOREARM_LENGTH * Math.sin(A_POSE_FOREARM_DOWN) },
  );

  it("measures how far down the arm already points at rest", () => {
    expect(rest.upper).toBeCloseTo(A_POSE_UPPER_DOWN, 8);
    expect(rest.forearmExtra).toBeCloseTo(A_POSE_FOREARM_DOWN - A_POSE_UPPER_DOWN, 8);
    const flat = measureArmRest({ x: -0.28, y: 0 }, { x: -0.25, y: 0 });
    expect(flat.upper).toBeCloseTo(0, 8);
    expect(flat.forearmExtra).toBeCloseTo(0, 8);
  });

  for (const mirrored of [false, true]) {
    it(`hangs the same as on a T pose model, mirrored frame ${mirrored}`, () => {
      for (const side of ["left", "right"] as const) {
        const tModel = pose(buildRig(side, mirrored, "t"), relaxedArm(side), mirrored, side, T_POSE_REST);
        const aModel = pose(buildRig(side, mirrored, "a"), relaxedArm(side), mirrored, side, rest);
        const forearm = aModel.hand.clone().sub(aModel.elbow);
        const tForearm = tModel.hand.clone().sub(tModel.elbow);
        expect(forearm.angleTo(tForearm)).toBeLessThan(FOREARM_TWIST_TOLERANCE);
        expect(aModel.elbow.clone().sub(aModel.shoulder).angleTo(tModel.elbow.clone().sub(tModel.shoulder))).toBeLessThan(1e-6);
      }
    });

    it(`waves with the forearm up and never behind the head, mirrored frame ${mirrored}`, () => {
      const rig = buildRig("right", mirrored, "a");
      for (let step = 0; step <= 100; step += 1) {
        const progress = step / 100;
        const { hand, elbow } = pose(rig, waveArm(progress), mirrored, "right", rest);
        expect(hand.z).toBeGreaterThanOrEqual(-0.03);
        if (waveRaise(progress) > 0.9) {
          expect(hand.y).toBeGreaterThan(elbow.y + 0.1);
          expect(hand.x).toBeLessThan(-0.3);
        }
      }
    });
  }
});

describe("arm spread for a wide outfit", () => {
  it("gives nothing for a non-finite measurement", () => {
    expect(armSpreadFor(Number.NaN, 0.2, 0.5)).toBe(0);
    expect(armSpreadFor(0.3, Number.NaN, 0.5)).toBe(0);
    expect(armSpreadFor(0.3, 0.2, Number.POSITIVE_INFINITY)).toBe(0);
  });

  const ARM_LENGTH = UPPER_ARM_LENGTH + FOREARM_LENGTH;
  const NARROW_HALF_WIDTH = 0.2;
  const SKIRT_HALF_WIDTH = 0.42;

  function handOutwardDistance(spread: number): number {
    const { hand } = pose(buildRig("right", false), relaxedArm("right", spread));
    return -hand.x;
  }

  it("adds nothing for a body the relaxed arms already clear", () => {
    expect(armSpreadFor(NARROW_HALF_WIDTH, SHOULDER_X, ARM_LENGTH)).toBe(0);
  });

  it("widens the arms for a wide skirt, by more the wider it is, and never past the limit", () => {
    const wide = armSpreadFor(SKIRT_HALF_WIDTH, SHOULDER_X, ARM_LENGTH);
    const wider = armSpreadFor(SKIRT_HALF_WIDTH + 0.05, SHOULDER_X, ARM_LENGTH);
    expect(wide).toBeGreaterThan(0);
    expect(wider).toBeGreaterThan(wide);
    expect(armSpreadFor(5, SHOULDER_X, ARM_LENGTH)).toBe(MAX_ARM_SPREAD);
  });

  it("gives nothing for a missing arm length or a body narrower than the shoulders", () => {
    expect(armSpreadFor(SKIRT_HALF_WIDTH, SHOULDER_X, 0)).toBe(0);
    expect(armSpreadFor(0, SHOULDER_X, ARM_LENGTH)).toBe(0);
  });

  it("moves the hand outside the skirt", () => {
    const spread = armSpreadFor(SKIRT_HALF_WIDTH, SHOULDER_X, ARM_LENGTH);
    expect(handOutwardDistance(0)).toBeLessThan(SKIRT_HALF_WIDTH);
    expect(handOutwardDistance(spread)).toBeGreaterThanOrEqual(SKIRT_HALF_WIDTH);
  });

  it("spreads both sides alike", () => {
    const left = pose(buildRig("left", false), relaxedArm("left", 0.3));
    const right = pose(buildRig("right", false), relaxedArm("right", 0.3));
    expect(left.hand.x).toBeCloseTo(-right.hand.x, 8);
  });

  it("still starts and ends a wave at the spread pose", () => {
    const rig = buildRig("right", false);
    const rest = pose(rig, relaxedArm("right", 0.3));
    for (const progress of [0, 1]) expect(pose(rig, waveArm(progress, 0.3)).hand.distanceTo(rest.hand)).toBeLessThan(1e-6);
  });
});
