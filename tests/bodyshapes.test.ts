import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { bodyShapes, headOnScreen, screenRadius } from "../src/bodyshapes";

const BOX = { left: 0, top: 0, width: 800, height: 800 };
const BEHIND = 10;

const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 20);
camera.position.set(0, 1, 3);
camera.updateMatrixWorld(true);

function fakeAvatar(bones: Record<string, [number, number, number]>, hasModel = true) {
  return {
    hasModel,
    bodyScale: () => (hasModel ? 1 : 50),
    bonePoint: (name: string) => (bones[name] ? new THREE.Vector3(...bones[name]) : null),
  } as never;
}

const areas = (bones: Record<string, [number, number, number]>) => bodyShapes(fakeAvatar(bones), camera, BOX).map((shape) => shape.area);

describe("the character on screen", () => {
  it("finds nothing for a character without bones", () => {
    expect(headOnScreen(fakeAvatar({}), camera, BOX)).toBeNull();
    expect(bodyShapes(fakeAvatar({}), camera, BOX)).toEqual([]);
  });

  it("drops a head that is behind the camera", () => {
    const behind = fakeAvatar({ head: [0, 1, BEHIND] });
    expect(headOnScreen(behind, camera, BOX)).toBeNull();
    expect(bodyShapes(behind, camera, BOX)).toEqual([]);
  });

  it("drops a limb with an end that is missing or behind the camera", () => {
    expect(areas({ rightUpperArm: [0, 1, 0], rightLowerArm: [0.2, 1, 0] })).toEqual(["arm"]);
    expect(areas({ rightUpperArm: [0, 1, 0] })).toEqual([]);
    expect(areas({ rightUpperArm: [0, 1, BEHIND], rightLowerArm: [0.2, 1, 0] })).toEqual([]);
    expect(areas({ rightUpperArm: [0, 1, 0], rightLowerArm: [0.2, 1, BEHIND] })).toEqual([]);
  });

  it("does not scale a character that has not loaded", () => {
    const bones: Record<string, [number, number, number]> = { rightUpperArm: [0, 1, 0], rightLowerArm: [0.2, 1, 0] };
    const [loaded] = bodyShapes(fakeAvatar(bones), camera, BOX);
    const [unloaded] = bodyShapes(fakeAvatar(bones, false), camera, BOX);
    expect(unloaded.radius).toBeCloseTo(loaded.radius);
  });

  it("gives no size to something that cannot be projected", () => {
    expect(screenRadius(new THREE.Vector3(0, 1, BEHIND), 0.2, camera, BOX)).toBe(0);
    expect(screenRadius(new THREE.Vector3(0, 1, 0), 0.2, camera, BOX)).toBeGreaterThan(0);
  });
});
