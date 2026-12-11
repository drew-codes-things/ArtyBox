import * as THREE from "three";
import { Ledger, addAvatarLights, addBoxes, sceneFog, type BoxSpec, addGlow, addInstances, addMesh, flicker, glowMaterial, litMaterial, seededRandom, softDotTexture, type BackgroundFrame, type BackgroundScene } from "./kit";

const ROOM_HALF_WIDTH = 4;
const BACK_WALL_Z = -3.2;
const ROOM_HEIGHT = 3.6;
const BOOKS_PER_SHELF = 11;
const SHELF_COUNT = 4;
const BOOK_SEED = 11;
const COSY_FOG_FAR = 40;
const LAMP_X = -2.3;
const LAMP_Z = -1.9;
const BOOK_COLORS = [0x8c3b3b, 0x3b5a8c, 0x4f7a4a, 0xb48a3c, 0x6b4a8c, 0x2f2f3a];

function addShell(group: THREE.Group, ledger: Ledger, lit: BoxSpec[]): void {
  const wall = litMaterial(ledger, 0x7a5a64);
  const floor = litMaterial(ledger, 0x5a3c2a);
  const depth = Math.abs(BACK_WALL_Z) + 4;
  const back = addMesh(group, ledger, new THREE.PlaneGeometry(ROOM_HALF_WIDTH * 2, ROOM_HEIGHT), wall);
  back.position.set(0, ROOM_HEIGHT / 2, BACK_WALL_Z);
  for (const side of [-1, 1]) {
    const sideWall = addMesh(group, ledger, new THREE.PlaneGeometry(depth, ROOM_HEIGHT), wall);
    sideWall.position.set(side * ROOM_HALF_WIDTH, ROOM_HEIGHT / 2, BACK_WALL_Z + depth / 2);
    sideWall.rotation.y = -side * Math.PI / 2;
  }
  const ground = addMesh(group, ledger, new THREE.PlaneGeometry(ROOM_HALF_WIDTH * 2, depth), floor);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, 0, BACK_WALL_Z + depth / 2);
  const ceiling = addMesh(group, ledger, new THREE.PlaneGeometry(ROOM_HALF_WIDTH * 2, depth), wall);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.set(0, ROOM_HEIGHT, BACK_WALL_Z + depth / 2);
  lit.push({ size: [ROOM_HALF_WIDTH * 2, 0.18, 0.06], position: [0, 0.09, BACK_WALL_Z + 0.03], color: 0x3a2418 });
}

function addRug(group: THREE.Group, ledger: Ledger): void {
  const outer = addMesh(group, ledger, new THREE.CircleGeometry(1.9, 28), litMaterial(ledger, 0x7a2f45));
  outer.rotation.x = -Math.PI / 2;
  outer.position.set(0, 0.01, -0.3);
  const inner = addMesh(group, ledger, new THREE.CircleGeometry(1.3, 28), litMaterial(ledger, 0xb08a5a));
  inner.rotation.x = -Math.PI / 2;
  inner.position.set(0, 0.015, -0.3);
}

function addWindow(group: THREE.Group, ledger: Ledger, lit: BoxSpec[], glow: BoxSpec[]): void {
  const z = BACK_WALL_Z + 0.02;
  glow.push({ size: [2.2, 1.6, 0.02], position: [1.3, 2.0, z], color: 0x0d1736 });
  const moon = addMesh(group, ledger, new THREE.CircleGeometry(0.16, 16), glowMaterial(ledger, 0xf2efd8));
  moon.position.set(1.8, 2.5, z + 0.02);
  lit.push({ size: [2.4, 0.1, 0.1], position: [1.3, 2.85, z + 0.03], color: 0x2a1c14 });
  lit.push({ size: [2.4, 0.1, 0.1], position: [1.3, 1.15, z + 0.03], color: 0x2a1c14 });
  lit.push({ size: [0.1, 1.8, 0.1], position: [0.15, 2.0, z + 0.03], color: 0x2a1c14 });
  lit.push({ size: [0.1, 1.8, 0.1], position: [2.45, 2.0, z + 0.03], color: 0x2a1c14 });
  lit.push({ size: [0.06, 1.7, 0.06], position: [1.3, 2.0, z + 0.03], color: 0x2a1c14 });
  lit.push({ size: [2.3, 0.06, 0.06], position: [1.3, 2.0, z + 0.03], color: 0x2a1c14 });
}

function addShelves(group: THREE.Group, ledger: Ledger, lit: BoxSpec[]): void {
  lit.push({ size: [2.2, 2.2, 0.4], position: [-2.4, 1.1, BACK_WALL_Z + 0.25], color: 0x4a2e1e });
  const random = seededRandom(BOOK_SEED);
  addInstances(group, ledger, new THREE.BoxGeometry(0.1, 0.34, 0.26), litMaterial(ledger, 0xffffff), BOOKS_PER_SHELF * SHELF_COUNT, (index, dummy) => {
    const shelf = Math.floor(index / BOOKS_PER_SHELF);
    const slot = index % BOOKS_PER_SHELF;
    dummy.position.set(-3.35 + slot * 0.19 + random() * 0.03, 0.36 + shelf * 0.5, BACK_WALL_Z + 0.46);
    dummy.scale.y = 0.8 + random() * 0.4;
    dummy.rotation.z = (random() - 0.5) * 0.08;
    return BOOK_COLORS[Math.floor(random() * BOOK_COLORS.length)];
  });
  for (const row of [1.5, 2.2]) lit.push({ size: [1.1, 0.05, 0.25], position: [3.3, row, BACK_WALL_Z + 0.2], color: 0x4a2e1e });
}

function addSofa(lit: BoxSpec[]): void {
  const x = 1.3;
  const z = BACK_WALL_Z + 0.8;
  lit.push({ size: [2.2, 0.35, 0.9], position: [x, 0.3, z], color: 0x4a3a5a });
  lit.push({ size: [2.2, 0.6, 0.2], position: [x, 0.75, z - 0.35], color: 0x4a3a5a });
  lit.push({ size: [0.2, 0.55, 0.9], position: [x - 1.1, 0.5, z], color: 0x4a3a5a });
  lit.push({ size: [0.2, 0.55, 0.9], position: [x + 1.1, 0.5, z], color: 0x4a3a5a });
  lit.push({ size: [0.9, 0.14, 0.7], position: [x - 0.5, 0.55, z + 0.05], color: 0x5c4a70 });
  lit.push({ size: [0.9, 0.14, 0.7], position: [x + 0.5, 0.55, z + 0.05], color: 0x5c4a70 });
}

function addLamp(group: THREE.Group, ledger: Ledger, glowTexture: THREE.Texture): THREE.Mesh {
  const dark = litMaterial(ledger, 0x1c1410);
  const pole = addMesh(group, ledger, new THREE.CylinderGeometry(0.03, 0.05, 1.5, 6), dark);
  pole.position.set(LAMP_X, 0.75, LAMP_Z);
  const base = addMesh(group, ledger, new THREE.CylinderGeometry(0.2, 0.22, 0.05, 10), dark);
  base.position.set(LAMP_X, 0.025, LAMP_Z);
  const shade = addMesh(group, ledger, new THREE.CylinderGeometry(0.18, 0.3, 0.36, 10, 1, true), glowMaterial(ledger, 0xffd9a0, { side: THREE.DoubleSide }));
  shade.position.set(LAMP_X, 1.62, LAMP_Z);
  return addGlow(group, ledger, glowTexture, 0xffb060, 2.6, [LAMP_X, 1.62, LAMP_Z - 0.2]);
}

export function buildCosy(ledger: Ledger): BackgroundScene {
  const group = new THREE.Group();
  const glowTexture = softDotTexture(ledger);
  const lit: BoxSpec[] = [];
  const glow: BoxSpec[] = [];
  addShell(group, ledger, lit);
  addRug(group, ledger);
  addWindow(group, ledger, lit, glow);
  addShelves(group, ledger, lit);
  addSofa(lit);
  addBoxes(group, ledger, litMaterial(ledger, 0xffffff), lit);
  addBoxes(group, ledger, glowMaterial(ledger, 0xffffff), glow);
  const lampGlow = addLamp(group, ledger, glowTexture);
  addAvatarLights(group, { color: 0xffb870, intensity: 0.4, position: [1.2, 1.2, -1] });

  function update(frame: BackgroundFrame): void {
    (lampGlow.material as THREE.MeshBasicMaterial).opacity = 0.55 * (1 + (flicker(frame.clock, 0, frame.reduced) - 1) * 0.3);
  }

  return { group, clearColor: 0x120d14, fog: sceneFog(0x120d14, COSY_FOG_FAR), update };
}
