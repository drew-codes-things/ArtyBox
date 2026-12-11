import * as THREE from "three";

export interface VisibilityRules {
  showMeshes: readonly string[];
  hideMeshes: readonly string[];
  showMaterials: readonly string[];
  hideMaterials: readonly string[];
  matchNodeNames: boolean;
}

interface BaseVisibility {
  objects: Map<THREE.Object3D, boolean>;
  materials: Map<THREE.Material, boolean>;
}

const baseVisibility = new WeakMap<THREE.Object3D, BaseVisibility>();

function meshesOf(root: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.traverse((node) => {
    if ((node as THREE.Mesh).isMesh) meshes.push(node as THREE.Mesh);
  });
  return meshes;
}

function materialsOf(mesh: THREE.Mesh): THREE.Material[] {
  return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

function rememberBase(root: THREE.Object3D): BaseVisibility {
  const existing = baseVisibility.get(root);
  if (existing) return existing;
  const base: BaseVisibility = { objects: new Map(), materials: new Map() };
  for (const mesh of meshesOf(root)) {
    base.objects.set(mesh, mesh.visible);
    for (const material of materialsOf(mesh)) base.materials.set(material, material.visible);
  }
  baseVisibility.set(root, base);
  return base;
}

export function restoreVisibility(root: THREE.Object3D): void {
  const base = baseVisibility.get(root);
  if (!base) return;
  for (const [object, visible] of base.objects) object.visible = visible;
  for (const [material, visible] of base.materials) material.visible = visible;
}

function namesOf(mesh: THREE.Mesh, root: THREE.Object3D, matchNodeNames: boolean): string[] {
  const names = [mesh.name];
  if (!matchNodeNames) return names;
  for (let node: THREE.Object3D | null = mesh; node; node = node === root ? null : node.parent) {
    const nodeName: unknown = node.userData?.name;
    if (typeof nodeName === "string") names.push(nodeName);
  }
  return names;
}

export function applyVisibility(root: THREE.Object3D, rules: VisibilityRules): void {
  rememberBase(root);
  restoreVisibility(root);
  const showMeshes = new Set(rules.showMeshes);
  const hideMeshes = new Set(rules.hideMeshes);
  const showMaterials = new Set(rules.showMaterials);
  const hideMaterials = new Set(rules.hideMaterials);
  for (const mesh of meshesOf(root)) {
    const names = namesOf(mesh, root, rules.matchNodeNames);
    if (names.some((name) => showMeshes.has(name))) mesh.visible = true;
    if (names.some((name) => hideMeshes.has(name))) mesh.visible = false;
    for (const material of materialsOf(mesh)) {
      if (showMaterials.has(material.name)) material.visible = true;
      if (hideMaterials.has(material.name)) material.visible = false;
    }
  }
}
