import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { Avatar } from "../src/avatar";

interface Measuring {
  withStraightBody<Result>(measure: () => Result): Result;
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
