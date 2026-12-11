import * as THREE from "three";

const corner = new THREE.Vector3();

function isShown(object: THREE.Object3D): boolean {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) {
    if (!node.visible) return false;
  }
  return true;
}

function widestInBand(mesh: THREE.Mesh, bottom: number, top: number): number {
  const positions = mesh.geometry.getAttribute("position");
  if (!positions) return 0;
  let widest = 0;
  for (let index = 0; index < positions.count; index += 1) {
    corner.fromBufferAttribute(positions, index).applyMatrix4(mesh.matrixWorld);
    if (!Number.isFinite(corner.x) || !Number.isFinite(corner.y)) continue;
    if (corner.y < bottom || corner.y > top) continue;
    widest = Math.max(widest, Math.abs(corner.x));
  }
  return widest;
}

export function halfWidthInBand(root: THREE.Object3D, bottom: number, top: number): number {
  root.updateMatrixWorld(true);
  let widest = 0;
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh || !isShown(mesh)) return;
    widest = Math.max(widest, widestInBand(mesh, bottom, top));
  });
  return widest;
}
