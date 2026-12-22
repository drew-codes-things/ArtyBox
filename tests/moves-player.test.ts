import * as THREE from "three";
import type { VRM, VRMHumanBoneName } from "@pixiv/three-vrm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isMirroredFrame } from "../src/wave";
import { measureBody } from "../src/moves/solve";
import { EXAMPLE_MOVES } from "../src/moves/examples";
import { HAND_TARGETS, MOVE_LIMITS, parseMove, type Move } from "../src/moves/format";
import { MAX_TURN_PER_SECOND, MovePlayer } from "../src/moves/player";
import { CHARACTERS, deepestPenetration, loadCharacter } from "./helpers/motion-rig";
import { loadPlaceholder, relax } from "./helpers/move-rig";

const FRAME = 1 / 60;
const PENETRATION_TOLERANCE = 0.015;
const FLOOR_TOLERANCE = 0.015;
const FEET = ["leftFoot", "rightFoot"] as const;

function mirroredOf(vrm: VRM): boolean {
  return isMirroredFrame(vrm.humanoid.getNormalizedBoneNode("rightLowerArm")!.position.x);
}

function playerFor(vrm: VRM): MovePlayer {
  relax(vrm);
  const player = new MovePlayer();
  player.attach(vrm, mirroredOf(vrm));
  return player;
}

function settle(vrm: VRM): void {
  vrm.humanoid.update();
  vrm.scene.updateMatrixWorld(true);
}

function frame(vrm: VRM, player: MovePlayer): void {
  player.restore();
  player.apply(FRAME);
  settle(vrm);
}

function play(vrm: VRM, player: MovePlayer, each: () => void = () => undefined, seconds = 14): void {
  for (let step = 0; step < seconds / FRAME && player.active; step += 1) {
    frame(vrm, player);
    each();
  }
}

function at(vrm: VRM, bone: VRMHumanBoneName): THREE.Vector3 {
  return vrm.humanoid.getRawBoneNode(bone)!.getWorldPosition(new THREE.Vector3());
}

function turns(vrm: VRM): Map<string, THREE.Quaternion> {
  return new Map(Object.keys(vrm.humanoid.humanBones).map((bone) => [bone, vrm.humanoid.getNormalizedBoneNode(bone as VRMHumanBoneName)!.quaternion.clone()]));
}

function widestTurn(before: Map<string, THREE.Quaternion>, after: Map<string, THREE.Quaternion>): number {
  return Math.max(...[...before].map(([bone, turn]) => turn.angleTo(after.get(bone)!)));
}

function posed(vrm: VRM, step: Record<string, unknown>): void {
  const player = playerFor(vrm);
  const move = parseMove({ steps: [{ seconds: 2, ...step }, { seconds: 3 }] })!;
  expect(player.play(move)).toBe(true);
  for (let count = 0; count < 180; count += 1) frame(vrm, player);
}

function headAxis(vrm: VRM, axis: THREE.Vector3): THREE.Vector3 {
  return axis.clone().applyQuaternion(vrm.humanoid.getRawBoneNode("head")!.getWorldQuaternion(new THREE.Quaternion()));
}

describe("a move described in very quick steps", () => {
  it.each([[95, 75], [110, 70], [90, 85]])("turns the hand round at most three times in any second between %i and %i degrees", async (high, low) => {
    const vrm = await loadPlaceholder(1);
    const player = playerFor(vrm);
    const steps = Array.from({ length: MOVE_LIMITS.maxSteps }, (_, index) => ({ seconds: 0.1, rightArm: { raise: index % 2 === 0 ? high : low, forward: 10, elbow: 80 } }));
    expect(player.play(parseMove({ steps })!)).toBe(true);
    const turnedAt: number[] = [];
    let time = 0;
    let last = at(vrm, "rightHand").y;
    let direction = 0;
    play(vrm, player, () => {
      time += FRAME;
      const height = at(vrm, "rightHand").y;
      const heading = Math.abs(height - last) < 1e-5 ? direction : Math.sign(height - last);
      if (heading !== direction && direction !== 0) turnedAt.push(time);
      direction = heading;
      last = height;
    });
    expect(turnedAt.length).toBeGreaterThanOrEqual(MOVE_LIMITS.maxSteps - 1);
    for (let index = 3; index < turnedAt.length; index += 1) expect(turnedAt[index]! - turnedAt[index - 3]!).toBeGreaterThanOrEqual(1 - 2 * FRAME);
  });
});

describe.each([0, 1] as const)("the bone directions of a VRM %i character", (version) => {
  const facing = new THREE.Vector3(0, 0, version === 0 ? -1 : 1);
  const upward = new THREE.Vector3(0, 1, 0);

  it("is the frame the test means to cover", async () => {
    expect(mirroredOf(await loadPlaceholder(version))).toBe(version === 0);
  });

  it.each([
    ["turns its head to its own left", { head: { turn: 40 } }, facing, "x", 1],
    ["nods its chin down", { head: { nod: 30 } }, facing, "y", -1],
    ["tilts toward its own left shoulder", { head: { tilt: 20 } }, upward, "x", 1],
  ] as const)("%s", async (_, step, axis, component, way) => {
    const vrm = await loadPlaceholder(version);
    posed(vrm, step);
    expect(headAxis(vrm, axis)[component] * way).toBeGreaterThan(0.2);
  });

  it("leans forward and to its own left", async () => {
    const forward = await loadPlaceholder(version);
    const before = at(forward, "head");
    posed(forward, { torso: { lean: 40 } });
    expect(at(forward, "head").z - before.z).toBeGreaterThan(0.1);
    const left = await loadPlaceholder(version);
    posed(left, { torso: { side: 20 } });
    expect(at(left, "head").x - before.x).toBeGreaterThan(0.05);
  });

  it("points toward the viewer and raises a hand above the head", async () => {
    const vrm = await loadPlaceholder(version);
    posed(vrm, { rightHand: "point", leftHand: "up" });
    expect(at(vrm, "rightHand").z - at(vrm, "rightUpperArm").z).toBeGreaterThan(0.35);
    expect(at(vrm, "rightHand").x).toBeLessThan(0);
    expect(at(vrm, "leftHand").y).toBeGreaterThan(at(vrm, "head").y);
    expect(at(vrm, "leftHand").x).toBeGreaterThan(0);
  });

  it("raises an arm from its angles, forward and out on its own side", async () => {
    const vrm = await loadPlaceholder(version);
    posed(vrm, { leftArm: { raise: 90, forward: 0 }, rightArm: { raise: 90, forward: 90, elbow: 90 } });
    expect(at(vrm, "leftHand").x - at(vrm, "leftUpperArm").x).toBeGreaterThan(0.45);
    expect(at(vrm, "rightLowerArm").z - at(vrm, "rightUpperArm").z).toBeGreaterThan(0.2);
    expect(at(vrm, "rightHand").y - at(vrm, "rightLowerArm").y).toBeGreaterThan(0.2);
  });

  it("turns the palms up for open hands", async () => {
    const vrm = await loadPlaceholder(version);
    posed(vrm, { rightHand: "open", leftHand: "open" });
    for (const side of ["left", "right"] as const) {
      const palm = new THREE.Vector3(0, -1, 0).applyQuaternion(vrm.humanoid.getRawBoneNode(`${side}Hand`)!.getWorldQuaternion(new THREE.Quaternion()));
      expect(palm.y, side).toBeGreaterThan(0.6);
    }
  });

  it("keeps both feet where they stood while it crouches and sways", async () => {
    const vrm = await loadPlaceholder(version);
    const feet = FEET.map((bone) => at(vrm, bone));
    const hips = at(vrm, "hips");
    const player = playerFor(vrm);
    expect(player.play(parseMove({ steps: [{ seconds: 0.8, knees: 1, sway: 1 }, { seconds: 1, sway: -1 }, { seconds: 1 }] })!)).toBe(true);
    let lowest = hips.y;
    let widest = 0;
    let slid = 0;
    play(vrm, player, () => {
      lowest = Math.min(lowest, at(vrm, "hips").y);
      widest = Math.max(widest, Math.abs(at(vrm, "hips").x - hips.x));
      FEET.forEach((bone, index) => (slid = Math.max(slid, at(vrm, bone).distanceTo(feet[index]))));
    });
    settle(vrm);
    expect(slid).toBeLessThan(FLOOR_TOLERANCE);
    expect(hips.y - lowest).toBeGreaterThan(0.05);
    expect(widest).toBeGreaterThan(0.04);
    expect(at(vrm, "hips").distanceTo(hips)).toBeLessThan(1e-4);
  });
});

describe("the motion of a move", () => {
  const thrashing: Move = {
    steps: Array.from({ length: 6 }, (_, index) => ({
      seconds: 0.1,
      head: { turn: index % 2 ? 60 : -60, nod: 0, tilt: 0 },
      rightArm: { raise: index % 2 ? 170 : 0, forward: 90, elbow: index % 2 ? 0 : 140 },
    })),
  };

  it("never turns a joint faster than a natural fast wave", async () => {
    const vrm = await loadPlaceholder(1);
    const player = playerFor(vrm);
    expect(player.play(thrashing)).toBe(true);
    let previous = turns(vrm);
    let fastest = 0;
    play(vrm, player, () => {
      const now = turns(vrm);
      fastest = Math.max(fastest, widestTurn(previous, now) / FRAME);
      previous = now;
    });
    expect(fastest).toBeGreaterThan(1);
    expect(fastest).toBeLessThanOrEqual(MAX_TURN_PER_SECOND * 1.001);
  });

  it("refuses a move that cannot be done in time at that speed", async () => {
    const steps = Array.from({ length: MOVE_LIMITS.maxSteps }, (_, index) => ({ seconds: 0.1, rightArm: { raise: index % 2 ? 0 : 170, forward: 0, elbow: 0 } }));
    const player = playerFor(await loadPlaceholder(1));
    expect(player.play({ steps })).toBe(false);
    expect(player.active).toBe(false);
  });

  it("blends in from the pose it found and out to rest", async () => {
    const vrm = await loadPlaceholder(1);
    const player = playerFor(vrm);
    const before = turns(vrm);
    player.play(EXAMPLE_MOVES[1]);
    frame(vrm, player);
    expect(widestTurn(before, turns(vrm))).toBeLessThan(0.05);
    let farthest = 0;
    play(vrm, player, () => (farthest = Math.max(farthest, widestTurn(before, turns(vrm)))));
    expect(farthest).toBeGreaterThan(0.8);
    expect(player.active).toBe(false);
    expect(widestTurn(before, turns(vrm))).toBeLessThan(0.01);
  });

  it("goes back to rest smoothly when stopped half way", async () => {
    const vrm = await loadPlaceholder(1);
    const player = playerFor(vrm);
    const before = turns(vrm);
    player.play(EXAMPLE_MOVES[5]);
    for (let count = 0; count < 100; count += 1) frame(vrm, player);
    let previous = turns(vrm);
    player.stop();
    let fastest = 0;
    let frames = 0;
    play(vrm, player, () => {
      const now = turns(vrm);
      fastest = Math.max(fastest, widestTurn(previous, now) / FRAME);
      previous = now;
      frames += 1;
    });
    expect(frames * FRAME).toBeLessThan(1.2);
    expect(fastest).toBeLessThanOrEqual(MAX_TURN_PER_SECOND * 1.001);
    expect(widestTurn(before, turns(vrm))).toBeLessThan(0.01);
  });

  it("leaves a pose written by someone else alone when it lets go", async () => {
    const vrm = await loadPlaceholder(1);
    const player = playerFor(vrm);
    player.play(EXAMPLE_MOVES[1]);
    for (let count = 0; count < 30; count += 1) frame(vrm, player);
    const head = vrm.humanoid.getNormalizedBoneNode("head")!;
    head.rotation.set(0.3, 0, 0);
    const taken = head.quaternion.clone();
    player.cancel();
    expect(head.quaternion.equals(taken)).toBe(true);
  });
});

describe("the limits of the player", () => {
  const TURN_PER_SECOND = 4;
  const KNEES_PER_SECOND = 2;
  const SWAY_PER_SECOND = 4;
  const THIGH_AT_FULL_CROUCH = 0.55;
  const HIPS_AT_FULL_SWAY = 0.07;
  const LONGEST_FRAME = 0.1;
  const SLACK = 1.001;
  const turnedHead: Move = { steps: [{ seconds: 1, head: { turn: 60, nod: 0, tilt: 0 } }] };

  function bone(vrm: VRM, name: VRMHumanBoneName): THREE.Object3D {
    return vrm.humanoid.getNormalizedBoneNode(name)!;
  }

  it("follows a pose that changes under it no faster than the cap, and waits to arrive before it lets go", async () => {
    const vrm = await loadPlaceholder(1);
    const player = playerFor(vrm);
    const head = bone(vrm, "head");
    expect(player.play(turnedHead)).toBe(true);
    for (let count = 0; count < 90; count += 1) frame(vrm, player);
    let previous = head.quaternion.clone();
    player.restore();
    head.rotation.set(0, -1.5, 0);
    let fastest = 0;
    play(vrm, player, () => {
      fastest = Math.max(fastest, previous.angleTo(head.quaternion) / FRAME);
      previous = head.quaternion.clone();
    });
    expect(player.active).toBe(false);
    expect(fastest).toBeLessThanOrEqual(TURN_PER_SECOND * SLACK);
  });

  it("moves no further in a late frame than in the longest one it counts", async () => {
    const vrm = await loadPlaceholder(1);
    const player = playerFor(vrm);
    player.play(EXAMPLE_MOVES[2]);
    const before = turns(vrm);
    player.apply(5);
    expect(player.active).toBe(true);
    expect(widestTurn(before, turns(vrm))).toBeLessThanOrEqual(TURN_PER_SECOND * LONGEST_FRAME * SLACK);
  });

  it("straightens the knees no faster than its knee rate when it is stopped", async () => {
    const vrm = await loadPlaceholder(1);
    const player = playerFor(vrm);
    player.play({ steps: [{ seconds: 1, knees: 1 }, { seconds: 2 }] });
    for (let count = 0; count < 90; count += 1) frame(vrm, player);
    const leg = bone(vrm, "leftUpperLeg");
    let previous = leg.quaternion.clone();
    let fastest = 0;
    player.stop();
    play(vrm, player, () => {
      fastest = Math.max(fastest, previous.angleTo(leg.quaternion) / FRAME);
      previous = leg.quaternion.clone();
    });
    expect(fastest).toBeGreaterThan(1);
    expect(fastest).toBeLessThanOrEqual(KNEES_PER_SECOND * THIGH_AT_FULL_CROUCH * SLACK);
  });

  it("sways the hips no faster than its sway rate", async () => {
    const vrm = await loadPlaceholder(1);
    const player = playerFor(vrm);
    const { scale } = measureBody(vrm, mirroredOf(vrm));
    const hips = bone(vrm, "hips");
    expect(player.play({ steps: [{ seconds: 0.1, sway: 1 }, { seconds: 0.1, sway: -1 }, { seconds: 0.5 }] })).toBe(true);
    let previous = hips.position.x;
    let fastest = 0;
    play(vrm, player, () => {
      fastest = Math.max(fastest, Math.abs(hips.position.x - previous) / FRAME);
      previous = hips.position.x;
    });
    expect(fastest).toBeGreaterThan(0.1);
    expect(fastest).toBeLessThanOrEqual(SWAY_PER_SECOND * HIPS_AT_FULL_SWAY * scale * SLACK);
  });

  it("brings the hips back no faster than its sway rate when stopped far out", async () => {
    const vrm = await loadPlaceholder(1);
    const player = playerFor(vrm);
    const { scale } = measureBody(vrm, mirroredOf(vrm));
    const hips = bone(vrm, "hips");
    expect(player.play({ steps: [{ seconds: 4, sway: 3 }, { seconds: 1 }] })).toBe(true);
    for (let count = 0; count < 270; count += 1) frame(vrm, player);
    let previous = hips.position.x;
    let fastest = 0;
    player.stop();
    play(vrm, player, () => {
      fastest = Math.max(fastest, Math.abs(hips.position.x - previous) / FRAME);
      previous = hips.position.x;
    });
    expect(fastest).toBeGreaterThan(0.1);
    expect(fastest).toBeLessThanOrEqual(SWAY_PER_SECOND * HIPS_AT_FULL_SWAY * scale * SLACK);
  });

  it("takes no second move while it is busy", async () => {
    const player = playerFor(await loadPlaceholder(1));
    expect(player.play(turnedHead)).toBe(true);
    expect(player.play(EXAMPLE_MOVES[1])).toBe(false);
  });

  it("forgets the running move when another character is attached", async () => {
    const player = playerFor(await loadPlaceholder(1));
    player.play(turnedHead);
    const next = await loadPlaceholder(1);
    player.attach(next, mirroredOf(next));
    expect(player.active).toBe(false);
    expect(player.play(turnedHead)).toBe(true);
  });
});

describe("the six moves that ship", () => {
  beforeEach(() => vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1, close: () => undefined })));
  afterEach(() => vi.unstubAllGlobals());

  it("are each valid", () => {
    expect(EXAMPLE_MOVES).toHaveLength(6);
    for (const move of EXAMPLE_MOVES) expect(parseMove(JSON.parse(JSON.stringify(move))), move.name).toEqual(move);
  });

  it.each(CHARACTERS)("play to the end on the %s character with hands out of the body and feet down", async (character) => {
    const loaded = await loadCharacter(character);
    const vrm = loaded.vrm;
    const feet = FEET.map((bone) => at(vrm, bone));
    const problems: string[] = [];
    for (const move of EXAMPLE_MOVES) {
      const player = playerFor(vrm);
      expect(player.play(move), move.name).toBe(true);
      let deepest = { depth: 0, where: "" };
      let slid = 0;
      play(vrm, player, () => {
        const inside = deepestPenetration(loaded);
        if (inside.depth > deepest.depth) deepest = { depth: inside.depth, where: `${inside.side} hand in ${inside.into}` };
        FEET.forEach((bone, index) => (slid = Math.max(slid, at(vrm, bone).distanceTo(feet[index]))));
      });
      expect(player.active, move.name).toBe(false);
      if (deepest.depth >= PENETRATION_TOLERANCE) problems.push(`${move.name}: ${deepest.where} by ${deepest.depth.toFixed(3)}`);
      if (slid >= FLOOR_TOLERANCE) problems.push(`${move.name}: a foot slid ${slid.toFixed(3)}`);
    }
    expect(problems).toEqual([]);
  }, 120_000);
});

describe("the simple hand targets", () => {
  beforeEach(() => vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1, close: () => undefined })));
  afterEach(() => vi.unstubAllGlobals());

  it.each(CHARACTERS)("keep each hand out of the body of the %s character on the way there and back", async (character) => {
    const loaded = await loadCharacter(character);
    const problems: string[] = [];
    for (const target of HAND_TARGETS.filter((name) => name !== "rest")) {
      for (const side of ["leftHand", "rightHand"] as const) {
        const player = playerFor(loaded.vrm);
        expect(player.play(parseMove({ steps: [{ seconds: 1, [side]: target }, { seconds: 0.5 }] })!)).toBe(true);
        let depth = 0;
        play(loaded.vrm, player, () => (depth = Math.max(depth, deepestPenetration(loaded).depth)));
        if (depth >= PENETRATION_TOLERANCE) problems.push(`${side} ${target}: ${depth.toFixed(3)}`);
      }
    }
    expect(problems).toEqual([]);
  }, 120_000);
});
