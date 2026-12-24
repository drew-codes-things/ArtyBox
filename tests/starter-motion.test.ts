import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as THREE from "three";
import type { VRMHumanBoneName } from "@pixiv/three-vrm";
import type { VRMAnimation } from "@pixiv/three-vrm-animation";
import { beforeAll, describe, expect, it } from "vitest";
import { BUNDLED_ANIMATIONS } from "../build/bundled-animations";
import {
  CHARACTERS,
  PUBLIC_DIR,
  bonePosition,
  deepestPenetration,
  loadAnimation,
  loadCharacter,
  playback,
  vertexPosition,
  type Character,
  type CharacterName,
} from "./helpers/motion-rig";

const ROOT = join(import.meta.dirname, "..");
const PACK_DIR = join(PUBLIC_DIR, "animations");
const NAMES = BUNDLED_ANIMATIONS.map((pin) => pin.path.slice("animations/".length, -".vrma".length));
const LOOPS = ["idle-breathe", "idle-shift", "idle-look", "dance-sway", "dance-step", "dance-twist"];
const ONE_SHOTS = NAMES.filter((name) => !LOOPS.includes(name));
const SIDES = ["left", "right"] as const;
const FRAME_RATE = 30;
const PACK_BUDGET_BYTES = 3 * 1024 * 1024;
const FLOOR_TOLERANCE = 0.02;
const SLIDE_TOLERANCE = 0.025;
const SOLE_TILT_DEGREES = 6;
const PENETRATION_TOLERANCE = 0.01;
const PEAK_DEGREES_PER_SECOND = 420;
const PEAK_DEGREES_PER_SECOND_SQUARED = 3600;
const RESTING_SHARE_OF_PEAK = 0.12;
const SEAM_DEGREES = 0.05;
const BUILD_TIMEOUT_MS = 120_000;
const SAMPLE_TIMEOUT_MS = 180_000;

const animations = new Map<string, VRMAnimation>();
const characters = new Map<CharacterName, Character>();

beforeAll(async () => {
  for (const name of NAMES) animations.set(name, await loadAnimation(join(PACK_DIR, `${name}.vrma`)));
  for (const name of CHARACTERS) characters.set(name, await loadCharacter(name));
}, SAMPLE_TIMEOUT_MS);

function durationOf(name: string): number {
  return Math.max(...[...animations.get(name)!.humanoidTracks.rotation.values()].map((track) => track.times[track.times.length - 1]));
}

function frames(name: string, bone: VRMHumanBoneName): THREE.Quaternion[] {
  const track = animations.get(name)!.humanoidTracks.rotation.get(bone)!;
  const count = Math.round(durationOf(name) * FRAME_RATE) + 1;
  const moving = track.times.length === count;
  expect(moving || track.times.length === 2, `${name} ${bone} is sampled at ${FRAME_RATE} frames a second`).toBe(true);
  return Array.from({ length: count }, (_, index) => new THREE.Quaternion().fromArray(Array.from(track.values), moving ? index * 4 : 0).normalize());
}

function bonesOf(name: string): VRMHumanBoneName[] {
  return [...animations.get(name)!.humanoidTracks.rotation.keys()];
}

function degreesBetween(a: THREE.Quaternion, b: THREE.Quaternion): number {
  return THREE.MathUtils.radToDeg(a.angleTo(b));
}

function velocity(from: THREE.Quaternion, to: THREE.Quaternion): THREE.Vector3 {
  const step = from.clone().invert().multiply(to);
  if (step.w < 0) step.set(-step.x, -step.y, -step.z, -step.w);
  const sine = Math.hypot(step.x, step.y, step.z);
  if (sine < 1e-9) return new THREE.Vector3();
  const degrees = THREE.MathUtils.radToDeg(2 * Math.atan2(sine, step.w));
  return new THREE.Vector3(step.x, step.y, step.z).multiplyScalar((degrees * FRAME_RATE) / sine);
}

function velocities(name: string, bone: VRMHumanBoneName): THREE.Vector3[] {
  const poses = frames(name, bone);
  return poses.slice(1).map((pose, index) => velocity(poses[index], pose));
}

function swingAndTwist(rotation: THREE.Quaternion, axis: THREE.Vector3): { swing: THREE.Quaternion; twist: number } {
  const along = axis.dot(new THREE.Vector3(rotation.x, rotation.y, rotation.z));
  const twist = new THREE.Quaternion(axis.x * along, axis.y * along, axis.z * along, rotation.w).normalize();
  const angle = THREE.MathUtils.radToDeg(2 * Math.atan2(Math.abs(along), Math.abs(rotation.w)));
  return { swing: rotation.clone().multiply(twist.clone().invert()), twist: angle };
}

function rotationDegrees(rotation: THREE.Quaternion): number {
  return degreesBetween(rotation, new THREE.Quaternion());
}

function signedAbout(rotation: THREE.Quaternion, axis: "x" | "y" | "z"): number {
  const flipped = rotation.w < 0 ? -1 : 1;
  return THREE.MathUtils.radToDeg(2 * Math.atan2(flipped * rotation[axis], Math.abs(rotation.w)));
}

function largest(name: string, bone: VRMHumanBoneName, measure: (rotation: THREE.Quaternion) => number): number {
  return Math.max(...frames(name, bone).map(measure));
}

describe("the shaking of the laugh", () => {
  it("turns the chest back at most three times in any second, so that it does not flash", () => {
    const nods = frames("laugh", "chest").map((turn) => new THREE.Euler().setFromQuaternion(turn).x);
    const ways = nods.slice(1).map((angle, index) => Math.sign(angle - nods[index]!));
    const turnedAt = ways.flatMap((way, index) => (index > 0 && way !== ways[index - 1] ? [index] : []));
    expect(turnedAt.length).toBeGreaterThan(3);
    for (let index = 3; index < turnedAt.length; index += 1) expect(turnedAt[index]! - turnedAt[index - 3]!).toBeGreaterThanOrEqual(FRAME_RATE);
  });
});

describe("the beat of the dances", () => {
  it.each([["dance-sway", 4], ["dance-step", 2], ["dance-twist", 1.6]] as const)("brings the hips of %s back every %f seconds and not sooner", (name, seconds) => {
    const hips = frames(name, "hips");
    const furthestAfter = (apart: number) => Math.max(...hips.slice(apart).map((pose, index) => degreesBetween(pose, hips[index]!)));
    expect(furthestAfter(seconds * FRAME_RATE)).toBeLessThan(SEAM_DEGREES);
    expect(furthestAfter((seconds * FRAME_RATE) / 2)).toBeGreaterThan(1);
  });
});

describe("the starter pack files", () => {
  it("are exactly the pinned clips, by name and checksum", () => {
    expect(readdirSync(PACK_DIR).sort()).toEqual(BUNDLED_ANIMATIONS.map((pin) => pin.path.slice("animations/".length)).sort());
    for (const pin of BUNDLED_ANIMATIONS) expect(createHash("sha256").update(readFileSync(join(PUBLIC_DIR, pin.path))).digest("hex"), pin.path).toBe(pin.sha256);
  });

  it("stay under the size budget all together", () => {
    const total = NAMES.reduce((sum, name) => sum + statSync(join(PACK_DIR, `${name}.vrma`)).size, 0);
    expect(total).toBeLessThan(PACK_BUDGET_BYTES);
  });

  it("state the project's own licence in every file and in NOTICE", () => {
    for (const name of NAMES) {
      const bytes = readFileSync(join(PACK_DIR, `${name}.vrma`));
      const json = JSON.parse(bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)));
      expect(json.asset.copyright).toBe("Copyright 2026 ArtyBox. Apache License 2.0.");
    }
    const notice = readFileSync(join(ROOT, "NOTICE"), "utf8").replace(/\s+/g, " ");
    expect(notice).toMatch(/public\/animations\/.*scripts\/motion\/.*Apache License 2\.0/);
  });

  it("carry no face, mouth or gaze tracks, so speaking keeps them", () => {
    for (const name of NAMES) {
      const animation = animations.get(name)!;
      expect(animation.expressionTracks.preset.size + animation.expressionTracks.custom.size, name).toBe(0);
      expect(animation.lookAtTrack, name).toBeNull();
    }
  });

  const python = ["python", "python3"].find((command) => spawnSync(command, ["--version"]).status === 0);

  it.skipIf(!python)(
    "are rebuilt byte for byte by the scripts",
    () => {
      const output = mkdtempSync(join(tmpdir(), "artybox-pack-"));
      try {
        execFileSync(python!, ["-B", join(ROOT, "scripts", "motion", "build_pack.py"), output]);
        for (const name of NAMES) expect(readFileSync(join(output, `${name}.vrma`)).equals(readFileSync(join(PACK_DIR, `${name}.vrma`))), name).toBe(true);
      } finally {
        rmSync(output, { recursive: true, force: true });
      }
    },
    BUILD_TIMEOUT_MS,
  );
});

describe.each(NAMES)("%s joints", (name) => {
  it("keeps knees and elbows as hinges that never bend backwards", () => {
    for (const side of SIDES) {
      const sign = side === "left" ? 1 : -1;
      for (const knee of frames(name, `${side}LowerLeg`)) {
        expect(Math.hypot(knee.y, knee.z)).toBeLessThan(1e-3);
        expect(signedAbout(knee, "x")).toBeGreaterThan(-1);
        expect(signedAbout(knee, "x")).toBeLessThan(140);
      }
      for (const elbow of frames(name, `${side}LowerArm`)) {
        const { swing, twist } = swingAndTwist(elbow, new THREE.Vector3(1, 0, 0));
        expect(Math.hypot(swing.x, swing.z)).toBeLessThan(1e-3);
        expect(-sign * signedAbout(swing, "y")).toBeGreaterThan(-1);
        expect(-sign * signedAbout(swing, "y")).toBeLessThan(145);
        expect(twist).toBeLessThanOrEqual(90);
      }
    }
  });

  it("keeps the back, neck, head and hips inside human ranges", () => {
    for (const [bone, limit] of [["hips", 35], ["spine", 30], ["chest", 30], ["upperChest", 20], ["neck", 30], ["head", 40]] as const) {
      expect(largest(name, bone, rotationDegrees), bone).toBeLessThan(limit);
    }
  });

  it("keeps shoulders, arms, wrists, fingers, thighs and ankles inside human ranges", () => {
    for (const side of SIDES) {
      const sign = side === "left" ? 1 : -1;
      expect(largest(name, `${side}Shoulder`, rotationDegrees), "shoulder").toBeLessThan(25);
      expect(largest(name, `${side}Hand`, rotationDegrees), "wrist").toBeLessThan(40);
      for (const upper of frames(name, `${side}UpperArm`)) {
        const reach = new THREE.Vector3(sign, 0, 0).applyQuaternion(upper);
        expect(reach.z, "upper arm behind the back").toBeGreaterThan(-0.35);
        expect(reach.x * sign, "upper arm across the chest").toBeGreaterThan(-0.5);
      }
      expect(largest(name, `${side}IndexProximal`, rotationDegrees), "finger").toBeLessThan(90);
      expect(largest(name, `${side}IndexIntermediate`, rotationDegrees), "finger").toBeLessThan(100);
      expect(largest(name, `${side}ThumbProximal`, rotationDegrees), "thumb").toBeLessThan(60);
      expect(largest(name, `${side}UpperLeg`, rotationDegrees), "thigh").toBeLessThan(110);
      expect(largest(name, `${side}Foot`, rotationDegrees), "ankle").toBeLessThan(50);
    }
  });
});

describe.each(NAMES)("%s timing", (name) => {
  it("never moves faster or changes speed harder than a person would", () => {
    let fastest = 0;
    let hardest = 0;
    for (const bone of bonesOf(name)) {
      const speeds = velocities(name, bone);
      for (const [index, speed] of speeds.entries()) {
        fastest = Math.max(fastest, speed.length());
        if (index > 0) hardest = Math.max(hardest, speed.distanceTo(speeds[index - 1]) * FRAME_RATE);
      }
    }
    expect(fastest).toBeGreaterThan(1);
    expect(fastest).toBeLessThan(PEAK_DEGREES_PER_SECOND);
    expect(hardest).toBeLessThan(PEAK_DEGREES_PER_SECOND_SQUARED);
  });
});

describe.each(ONE_SHOTS)("%s as a single move", (name) => {
  it("eases out of a standstill and back into one", () => {
    const perBone = bonesOf(name).map((bone) => velocities(name, bone).map((speed) => speed.length()));
    const peak = Math.max(...perBone.map((speeds) => Math.max(...speeds)));
    for (const speeds of perBone) {
      expect(speeds[0]).toBeLessThan(peak * RESTING_SHARE_OF_PEAK);
      expect(speeds[speeds.length - 1]).toBeLessThan(peak * RESTING_SHARE_OF_PEAK);
    }
  });

  it("ends in the pose it began in", () => {
    for (const bone of bonesOf(name)) {
      const poses = frames(name, bone);
      expect(degreesBetween(poses[0], poses[poses.length - 1]), bone).toBeLessThan(SEAM_DEGREES);
    }
  });
});

describe.each(LOOPS)("%s as a loop", (name) => {
  it("joins its end to its start in place and in speed", () => {
    for (const bone of bonesOf(name)) {
      const poses = frames(name, bone);
      expect(degreesBetween(poses[0], poses[poses.length - 1]), bone).toBeLessThan(SEAM_DEGREES);
      const speeds = velocities(name, bone);
      expect(speeds[speeds.length - 1].distanceTo(speeds[0]) * FRAME_RATE, bone).toBeLessThan(PEAK_DEGREES_PER_SECOND_SQUARED);
    }
    const hips = animations.get(name)!.humanoidTracks.translation.get("hips")!;
    const values = Array.from(hips.values);
    expect(values.slice(-3)).toEqual(values.slice(0, 3));
  });
});

interface Measured {
  lowestFootLift: number;
  sunk: number;
  slide: number;
  tilt: number;
  depth: number;
  depthAt: string;
  crossing: number;
  closest: number[];
}

function measure(character: Character, name: string): Measured {
  const player = playback(character, animations.get(name)!);
  const rest = SIDES.map((side) => new THREE.Vector3().setFromMatrixPosition(character.restMatrix.get(`${side}Foot`)!));
  const restTurn = SIDES.map((side) => new THREE.Quaternion().setFromRotationMatrix(character.restMatrix.get(`${side}Foot`)!));
  const landed: (THREE.Vector3 | null)[] = [null, null];
  const measured: Measured = { lowestFootLift: 0, sunk: 0, slide: 0, tilt: 0, depth: 0, depthAt: "", crossing: 0, closest: [] };
  const count = Math.round(player.clip.duration * FRAME_RATE);
  for (let frame = 0; frame <= count; frame += 1) {
    player.seek(Math.min(frame / FRAME_RATE, player.clip.duration - 1e-4));
    const lifts = SIDES.map((side, index) => {
      const foot = bonePosition(character, `${side}Foot`);
      const lift = foot.y - rest[index].y;
      measured.sunk = Math.max(measured.sunk, -lift);
      if (lift >= FLOOR_TOLERANCE) {
        landed[index] = null;
        return lift;
      }
      landed[index] ??= foot.clone();
      measured.slide = Math.max(measured.slide, Math.hypot(foot.x - landed[index]!.x, foot.z - landed[index]!.z));
      const turn = character.vrm.humanoid.getRawBoneNode(`${side}Foot`)!.getWorldQuaternion(new THREE.Quaternion());
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(turn.multiply(restTurn[index].clone().invert()));
      measured.tilt = Math.max(measured.tilt, THREE.MathUtils.radToDeg(up.angleTo(new THREE.Vector3(0, 1, 0))));
      return lift;
    });
    measured.lowestFootLift = Math.max(measured.lowestFootLift, Math.min(...lifts));
    if (frame % 2 !== 0) continue;
    const worst = deepestPenetration(character);
    if (worst.depth > measured.depth) Object.assign(measured, { depth: worst.depth, depthAt: `${worst.side} hand into ${worst.into} at ${(frame / FRAME_RATE).toFixed(2)} s` });
    const [left, right] = SIDES.map((side) => character.hands[side].map((vertex) => vertexPosition(vertex, new THREE.Vector3())));
    let closest = Infinity;
    for (const point of left) for (const other of right) closest = Math.min(closest, point.distanceTo(other));
    measured.closest.push(closest);
    const centre = bonePosition(character, "hips").x;
    if (name === "clap") measured.crossing = Math.max(measured.crossing, ...left.map((point) => centre - point.x), ...right.map((point) => point.x - centre));
  }
  player.close();
  return measured;
}

function claps(closest: number[], near: number): number {
  return closest.filter((distance, index) => distance < near && (index === 0 || closest[index - 1] >= near)).length;
}

const CLAP_GAP: Record<CharacterName, number> = { default: 0.01, placeholder: 0.17 };

describe.each(CHARACTERS)("on the %s character", (characterName) => {
  it.each(NAMES)(
    "%s keeps its feet on the floor and its hands outside the body",
    (name) => {
      const measured = measure(characters.get(characterName)!, name);
      expect(measured.lowestFootLift, "one foot is always down").toBeLessThan(FLOOR_TOLERANCE);
      expect(measured.sunk, "a foot goes into the floor").toBeLessThan(FLOOR_TOLERANCE);
      expect(measured.slide, "a planted foot slides").toBeLessThan(SLIDE_TOLERANCE);
      expect(measured.tilt, "a planted sole tilts").toBeLessThan(SOLE_TILT_DEGREES);
      expect(measured.depth, measured.depthAt).toBeLessThan(PENETRATION_TOLERANCE);
      if (name !== "clap") expect(Math.min(...measured.closest), "the hands meet").toBeGreaterThan(0.02);
    },
    SAMPLE_TIMEOUT_MS,
  );

  it(
    "claps at least three times without the hands passing through each other",
    () => {
      const measured = measure(characters.get(characterName)!, "clap");
      expect(claps(measured.closest, CLAP_GAP[characterName])).toBeGreaterThanOrEqual(3);
      expect(measured.crossing).toBeLessThan(0.025);
    },
    SAMPLE_TIMEOUT_MS,
  );
});
