import * as THREE from "three";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Avatar } from "../src/avatar";
import { installProgressEvent, makeRig, placeholderVrm } from "./helpers/addon-rig";

interface Measuring {
  withStraightBody<Result>(measure: () => Result): Result;
  armSpread: number;
}

describe("measuring the character while it stands in the room", () => {
  it("measures as if at home, then puts it back where it stood", () => {
    const avatar = new Avatar({ reducedMotion: false });
    const room = new THREE.Group();
    room.position.set(2, -1, -3);
    room.rotation.y = 1.2;
    room.scale.setScalar(0.5);
    room.add(avatar.root);
    const shoulder = new THREE.Object3D();
    shoulder.position.set(0.15, 1.3, 0);
    avatar.root.add(shoulder);
    const measured = (avatar as unknown as Measuring).withStraightBody(() => shoulder.getWorldPosition(new THREE.Vector3()).toArray());
    expect(measured).toEqual([expect.closeTo(0.15), expect.closeTo(1.3), expect.closeTo(0)]);
    expect(avatar.root.parent).toBe(room);
    room.updateMatrixWorld(true);
    expect(shoulder.getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(-0.35);
  });
});

describe("measuring the arms in the middle of an animation", () => {
  const FRAME = 1 / 60;
  const SIT_STAND = join(import.meta.dirname, "..", "public", "animations", "sit-stand.vrma");

  beforeEach(() => {
    installProgressEvent();
    vi.stubGlobal("self", globalThis);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function sitting() {
    const { avatar } = makeRig();
    await avatar.loadFromFile(new File([(await placeholderVrm()) as BlobPart], "pal.vrm"));
    const atRest = (avatar as unknown as Measuring).armSpread;
    await avatar.loadUserClip("sit", new Blob([readFileSync(SIT_STAND)]));
    avatar.playUserClip("sit");
    return { avatar, atRest };
  }

  function poseOf(avatar: Avatar): number[][] {
    const { humanoid } = avatar.vrm!;
    return Object.values(humanoid.humanBones).flatMap(({ node }) => [node.position.toArray(), node.quaternion.toArray()])
      .concat(Object.values(humanoid.normalizedHumanBones).flatMap(({ node }) => [node.position.toArray(), node.quaternion.toArray()]));
  }

  it("finds the same width as at rest and leaves the pose as it was", async () => {
    const { avatar, atRest } = await sitting();
    const spreads: number[] = [];
    for (let step = 0; step < 6; step += 1) {
      for (let frame = 0; frame < 30; frame += 1) avatar.update(FRAME);
      const pose = poseOf(avatar);
      avatar.applyVisibilityRules(null);
      spreads.push((avatar as unknown as Measuring).armSpread);
      expect(poseOf(avatar)).toEqual(pose);
    }
    expect(spreads).toEqual(spreads.map(() => expect.closeTo(atRest, 6)));
  });
});
