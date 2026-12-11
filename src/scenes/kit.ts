import * as THREE from "three";

export interface BackgroundFrame {
  clock: number;
  delta: number;
  ambience: number;
  reduced: boolean;
}

export interface SceneFog {
  color: number;
  near: number;
  far: number;
}

export interface BackgroundScene {
  readonly group: THREE.Group;
  readonly clearColor: number;
  readonly fog?: SceneFog;
  update(frame: BackgroundFrame): void;
}

export type SceneBuilder = (ledger: Ledger) => BackgroundScene;

export type Resource = THREE.BufferGeometry | THREE.Material | THREE.Texture | THREE.InstancedMesh;

const SKY_DOME_RADIUS = 50;
const SKY_DOME_WIDTH_SEGMENTS = 16;
const SKY_DOME_HEIGHT_SEGMENTS = 8;
export const AVATAR_CLEAR_DISTANCE = 12;
const SKY_MIDDLE_HEIGHT = 0.35;
const SOFT_DOT_SIZE = 32;
const RANDOM_MODULUS = 4294967296;

export class Ledger {
  private readonly live = new Set<Resource>();

  track<T extends Resource>(resource: T): T {
    this.live.add(resource);
    return resource;
  }

  has(resource: Resource): boolean {
    return this.live.has(resource);
  }

  get size(): number {
    return this.live.size;
  }

  disposeAll(): void {
    for (const resource of this.live) resource.dispose();
    this.live.clear();
  }
}

export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / RANDOM_MODULUS;
  };
}

export function glowMaterial(ledger: Ledger, color: THREE.ColorRepresentation, options: THREE.MeshBasicMaterialParameters = {}): THREE.MeshBasicMaterial {
  return ledger.track(new THREE.MeshBasicMaterial({ color, ...options }));
}

export function litMaterial(ledger: Ledger, color: THREE.ColorRepresentation, options: THREE.MeshLambertMaterialParameters = {}): THREE.MeshLambertMaterial {
  return ledger.track(new THREE.MeshLambertMaterial({ color, ...options }));
}

export function addMesh(group: THREE.Object3D, ledger: Ledger, geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(ledger.track(geometry), ledger.track(material));
  group.add(mesh);
  return mesh;
}

export function addBox(group: THREE.Object3D, ledger: Ledger, material: THREE.Material, size: THREE.Vector3Tuple, position: THREE.Vector3Tuple): THREE.Mesh {
  const mesh = addMesh(group, ledger, new THREE.BoxGeometry(...size), material);
  mesh.position.set(...position);
  return mesh;
}

export type InstancePlacement = (index: number, dummy: THREE.Object3D) => THREE.ColorRepresentation | void;

export function addInstances(group: THREE.Object3D, ledger: Ledger, geometry: THREE.BufferGeometry, material: THREE.Material, count: number, place: InstancePlacement): THREE.InstancedMesh {
  const mesh = ledger.track(new THREE.InstancedMesh(ledger.track(geometry), ledger.track(material), count));
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  for (let index = 0; index < count; index += 1) {
    dummy.position.set(0, 0, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    const tint = place(index, dummy);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
    if (tint !== undefined) mesh.setColorAt(index, color.set(tint));
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  group.add(mesh);
  return mesh;
}

export interface BoxSpec {
  size: THREE.Vector3Tuple;
  position: THREE.Vector3Tuple;
  color: THREE.ColorRepresentation;
}

export function addBoxes(group: THREE.Object3D, ledger: Ledger, material: THREE.Material, boxes: BoxSpec[]): THREE.InstancedMesh {
  return addInstances(group, ledger, new THREE.BoxGeometry(1, 1, 1), material, boxes.length, (index, dummy) => {
    const box = boxes[index]!;
    dummy.position.set(...box.position);
    dummy.scale.set(...box.size);
    return box.color;
  });
}

export function sceneFog(color: number, far: number): SceneFog {
  return { color, near: AVATAR_CLEAR_DISTANCE, far };
}

export function softDotTexture(ledger: Ledger): THREE.Texture {
  const data = new Uint8Array(SOFT_DOT_SIZE * SOFT_DOT_SIZE * 4);
  const half = SOFT_DOT_SIZE / 2;
  for (let row = 0; row < SOFT_DOT_SIZE; row += 1) {
    for (let column = 0; column < SOFT_DOT_SIZE; column += 1) {
      const distance = Math.hypot(column + 0.5 - half, row + 0.5 - half) / half;
      const alpha = Math.max(0, 1 - distance);
      data.set([255, 255, 255, Math.round(alpha * 255)], (row * SOFT_DOT_SIZE + column) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, SOFT_DOT_SIZE, SOFT_DOT_SIZE, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return ledger.track(texture);
}

export function addSkyDome(group: THREE.Object3D, ledger: Ledger, zenith: THREE.ColorRepresentation, horizon: THREE.ColorRepresentation, middle?: THREE.ColorRepresentation): THREE.Mesh {
  const geometry = new THREE.SphereGeometry(SKY_DOME_RADIUS, SKY_DOME_WIDTH_SEGMENTS, SKY_DOME_HEIGHT_SEGMENTS);
  const top = new THREE.Color(zenith);
  const bottom = new THREE.Color(horizon);
  const mid = new THREE.Color(middle ?? horizon);
  const blended = new THREE.Color();
  const positions = geometry.getAttribute("position");
  const colors = new Float32Array(positions.count * 3);
  for (let index = 0; index < positions.count; index += 1) {
    const height = Math.min(1, Math.max(0, positions.getY(index) / SKY_DOME_RADIUS));
    if (height < SKY_MIDDLE_HEIGHT) blended.copy(bottom).lerp(mid, height / SKY_MIDDLE_HEIGHT);
    else blended.copy(mid).lerp(top, (height - SKY_MIDDLE_HEIGHT) / (1 - SKY_MIDDLE_HEIGHT));
    colors.set([blended.r, blended.g, blended.b], index * 3);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const material = glowMaterial(ledger, 0xffffff, { vertexColors: true, side: THREE.BackSide, depthWrite: false, fog: false });
  return addMesh(group, ledger, geometry, material);
}

export const AVATAR_FILL = { color: 0xffffff, intensity: 1.1 } as const;
export const AVATAR_KEY = { color: 0xffffff, intensity: 1.6, position: [0.6, 1.4, 1.6] } as const;

export type LightRole = "fill" | "key" | "rim";

export interface Rim {
  color: THREE.ColorRepresentation;
  intensity: number;
  position: THREE.Vector3Tuple;
}

function tagged<T extends THREE.Light>(light: T, role: LightRole): T {
  light.userData.role = role;
  return light;
}

export function addAvatarLights(group: THREE.Object3D, rim: Rim): void {
  group.add(tagged(new THREE.AmbientLight(AVATAR_FILL.color, AVATAR_FILL.intensity), "fill"));
  const key = tagged(new THREE.DirectionalLight(AVATAR_KEY.color, AVATAR_KEY.intensity), "key");
  key.position.set(...AVATAR_KEY.position);
  group.add(key);
  const rimLight = tagged(new THREE.DirectionalLight(rim.color, rim.intensity), "rim");
  rimLight.position.set(...rim.position);
  group.add(rimLight);
}

export function addGlow(group: THREE.Object3D, ledger: Ledger, texture: THREE.Texture, color: THREE.ColorRepresentation, size: number, position: THREE.Vector3Tuple): THREE.Mesh {
  const material = glowMaterial(ledger, color, { map: texture, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const mesh = addMesh(group, ledger, new THREE.PlaneGeometry(size, size), material);
  mesh.position.set(...position);
  return mesh;
}

export function flicker(clock: number, phase: number, reduced: boolean): number {
  if (reduced) return 1;
  const wobble = Math.sin(clock * 9 + phase) * 0.5 + Math.sin(clock * 23 + phase * 1.7) * 0.5;
  return 1 + wobble * 0.18;
}
