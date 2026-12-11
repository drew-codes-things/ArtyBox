import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { halfWidthInBand } from "../src/bodywidth";

function box(width: number, y: number): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, 0.2, 0.2), new THREE.MeshBasicMaterial());
  mesh.position.y = y;
  return mesh;
}

describe("halfWidthInBand", () => {
  it("reports the widest shown vertex inside the band", () => {
    const root = new THREE.Group();
    root.add(box(1, 1), box(3, 5));
    expect(halfWidthInBand(root, 0.5, 1.5)).toBeCloseTo(0.5);
  });

  it("ignores hidden meshes and meshes under hidden nodes", () => {
    const root = new THREE.Group();
    const hidden = box(2, 1);
    hidden.visible = false;
    const folder = new THREE.Group();
    folder.visible = false;
    folder.add(box(2, 1));
    root.add(hidden, folder);
    expect(halfWidthInBand(root, 0, 2)).toBe(0);
  });

  it("follows the world transform", () => {
    const root = new THREE.Group();
    root.scale.setScalar(2);
    root.add(box(1, 0.5));
    expect(halfWidthInBand(root, 0.5, 1.5)).toBeCloseTo(1);
  });

  it("skips vertices that are not finite", () => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([Number.NaN, 1, 0, 0.4, 1, 0, Number.POSITIVE_INFINITY, 1, 0]), 3));
    const root = new THREE.Group();
    root.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial()));
    expect(halfWidthInBand(root, 0, 2)).toBeCloseTo(0.4);
  });
});
