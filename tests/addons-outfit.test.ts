import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { applyVisibility, restoreVisibility } from "../src/addons/outfit";

function namedMesh(name: string, materialNames: string[]): THREE.Mesh {
  const materials = materialNames.map((materialName) => Object.assign(new THREE.MeshBasicMaterial(), { name: materialName }));
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), materials.length === 1 ? materials[0] : materials);
  mesh.name = name;
  return mesh;
}

function avatarLike(): { root: THREE.Group; body: THREE.Mesh; hoodie: THREE.Mesh; jacket: THREE.Mesh } {
  const root = new THREE.Group();
  const body = namedMesh("Body", ["Skin"]);
  const hoodie = namedMesh("Hoodie", ["Cloth", "Trim"]);
  const jacket = namedMesh("Jacket", ["Leather"]);
  jacket.visible = false;
  root.add(body, hoodie, jacket);
  return { root, body, hoodie, jacket };
}

const NONE = { showMeshes: [], hideMeshes: [], showMaterials: [], hideMaterials: [], matchNodeNames: false };

describe("applyVisibility", () => {
  it("hides and shows meshes by name and leaves the others as they were", () => {
    const { root, body, hoodie, jacket } = avatarLike();
    applyVisibility(root, { ...NONE, hideMeshes: ["Hoodie"], showMeshes: ["Jacket"] });
    expect(hoodie.visible).toBe(false);
    expect(jacket.visible).toBe(true);
    expect(body.visible).toBe(true);
  });

  it("hides and shows materials by name", () => {
    const { root, hoodie } = avatarLike();
    const [cloth, trim] = hoodie.material as THREE.Material[];
    applyVisibility(root, { ...NONE, hideMaterials: ["Trim"] });
    expect(trim.visible).toBe(false);
    expect(cloth.visible).toBe(true);
  });

  it("starts each outfit from the original state, so switching outfits does not accumulate", () => {
    const { root, hoodie, jacket } = avatarLike();
    applyVisibility(root, { ...NONE, hideMeshes: ["Hoodie"], showMeshes: ["Jacket"] });
    applyVisibility(root, { ...NONE, hideMeshes: ["Body"] });
    expect(hoodie.visible).toBe(true);
    expect(jacket.visible).toBe(false);
  });

  it("lets hide win when a name is listed as both", () => {
    const { root, hoodie } = avatarLike();
    applyVisibility(root, { ...NONE, showMeshes: ["Hoodie"], hideMeshes: ["Hoodie"] });
    expect(hoodie.visible).toBe(false);
  });

  it("ignores names that are not in the model", () => {
    const { root, body } = avatarLike();
    expect(() => applyVisibility(root, { ...NONE, hideMeshes: ["Nope"], hideMaterials: ["Nope"] })).not.toThrow();
    expect(body.visible).toBe(true);
  });

  it("restores everything", () => {
    const { root, hoodie, jacket } = avatarLike();
    applyVisibility(root, { ...NONE, hideMeshes: ["Hoodie"], showMeshes: ["Jacket"] });
    restoreVisibility(root);
    expect(hoodie.visible).toBe(true);
    expect(jacket.visible).toBe(false);
  });
});

function wardrobeLike(): { root: THREE.Group; gothSkirt: THREE.Mesh; gothBody: THREE.Group; bodyParts: THREE.Mesh[]; casualSkirt: THREE.Mesh } {
  const root = new THREE.Group();
  const gothSkirt = namedMesh("gothskirt", ["Cloth"]);
  gothSkirt.userData.name = "goth.skirt";
  const gothBody = new THREE.Group();
  gothBody.name = "gothBody";
  gothBody.userData.name = "goth.Body";
  const bodyParts = [namedMesh("BodyBaseTemplate002", ["Skin"]), namedMesh("BodyBaseTemplate002_1", ["Skin"])];
  gothBody.add(...bodyParts);
  const casualSkirt = namedMesh("casualskirt", ["Cloth"]);
  casualSkirt.userData.name = "casual.skirt";
  root.add(gothSkirt, gothBody, casualSkirt);
  return { root, gothSkirt, gothBody, bodyParts, casualSkirt };
}

describe("applyVisibility by glTF node name", () => {
  const BY_NODE = { ...NONE, matchNodeNames: true };

  it("hides a mesh by the node name kept in userData, dots included", () => {
    const { root, gothSkirt, casualSkirt } = wardrobeLike();
    applyVisibility(root, { ...BY_NODE, hideMeshes: ["goth.skirt"] });
    expect(gothSkirt.visible).toBe(false);
    expect(casualSkirt.visible).toBe(true);
  });

  it("hides every mesh under a node whose name matches", () => {
    const { root, bodyParts, gothSkirt } = wardrobeLike();
    applyVisibility(root, { ...BY_NODE, hideMeshes: ["goth.Body"] });
    expect(bodyParts.map((part) => part.visible)).toEqual([false, false]);
    expect(gothSkirt.visible).toBe(true);
  });

  it("shows the meshes under a node, and still lets hide win", () => {
    const { root, bodyParts } = wardrobeLike();
    for (const part of bodyParts) part.visible = false;
    applyVisibility(root, { ...BY_NODE, showMeshes: ["goth.Body"] });
    expect(bodyParts.map((part) => part.visible)).toEqual([true, true]);
    applyVisibility(root, { ...BY_NODE, showMeshes: ["goth.Body"], hideMeshes: ["goth.Body"] });
    expect(bodyParts.map((part) => part.visible)).toEqual([false, false]);
  });

  it("still matches the mesh name three.js gave the object", () => {
    const { root, gothSkirt } = wardrobeLike();
    applyVisibility(root, { ...BY_NODE, hideMeshes: ["gothskirt"] });
    expect(gothSkirt.visible).toBe(false);
  });

  it("does not match node names when the rules are not asking for it", () => {
    const { root, gothSkirt, bodyParts } = wardrobeLike();
    applyVisibility(root, { ...NONE, hideMeshes: ["goth.skirt", "goth.Body"] });
    expect(gothSkirt.visible).toBe(true);
    expect(bodyParts.every((part) => part.visible)).toBe(true);
  });

  it("restores the base state between outfits", () => {
    const { root, gothSkirt, casualSkirt } = wardrobeLike();
    applyVisibility(root, { ...BY_NODE, hideMeshes: ["goth.skirt"] });
    applyVisibility(root, { ...BY_NODE, hideMeshes: ["casual.skirt"] });
    expect(gothSkirt.visible).toBe(true);
    expect(casualSkirt.visible).toBe(false);
  });
});
