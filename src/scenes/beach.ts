import * as THREE from "three";
import { Ledger, addAvatarLights, sceneFog, addInstances, addMesh, addSkyDome, glowMaterial, litMaterial, type BackgroundFrame, type BackgroundScene } from "./kit";

const WATER_WIDTH = 80;
const WATER_DEPTH = 50;
const WATER_SEGMENTS_X = 28;
const WATER_SEGMENTS_Z = 18;
const WAVE_HEIGHT = 0.12;
const SHORE_Z = -2.2;
const SUN_Z = -45;
const SUN_Y = 3.5;
const FROND_COUNT = 7;
const FOAM_REACH = 0.25;
const PALMS: readonly { x: number; z: number; lean: number; height: number }[] = [
  { x: -3.4, z: -1.4, lean: 0.25, height: 3.2 },
  { x: -4.4, z: -2.6, lean: 0.35, height: 2.6 },
  { x: 3.8, z: -1.8, lean: -0.3, height: 3.0 },
];

function addShore(group: THREE.Group, ledger: Ledger): THREE.Mesh {
  const sand = addMesh(group, ledger, new THREE.PlaneGeometry(40, 10), litMaterial(ledger, 0xb89868));
  sand.rotation.x = -Math.PI / 2;
  sand.position.set(0, 0, SHORE_Z + 5);
  const wet = addMesh(group, ledger, new THREE.PlaneGeometry(40, 0.9), litMaterial(ledger, 0x8a6e4e));
  wet.rotation.x = -Math.PI / 2;
  wet.position.set(0, 0.004, SHORE_Z + 0.45);
  const geometry = new THREE.PlaneGeometry(WATER_WIDTH, WATER_DEPTH, WATER_SEGMENTS_X, WATER_SEGMENTS_Z);
  geometry.rotateX(-Math.PI / 2);
  const water = addMesh(group, ledger, geometry, litMaterial(ledger, 0x2c5a86, { flatShading: true }));
  water.position.set(0, -0.06, SHORE_Z - WATER_DEPTH / 2);
  return water;
}

function addFoam(group: THREE.Group, ledger: Ledger): THREE.Mesh[] {
  return [0, 1].map((layer) => {
    const strip = addMesh(group, ledger, new THREE.PlaneGeometry(40, 0.3 - layer * 0.1), glowMaterial(ledger, 0xfff4e6, { transparent: true, opacity: 0.8 - layer * 0.25, depthWrite: false }));
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(0, 0.01 + layer * 0.002, SHORE_Z + layer * 0.35);
    return strip;
  });
}

function addPalms(group: THREE.Group, ledger: Ledger): void {
  addInstances(group, ledger, new THREE.CylinderGeometry(0.07, 0.13, 1, 5), litMaterial(ledger, 0x6a4a30), PALMS.length, (index, dummy) => {
    const palm = PALMS[index]!;
    dummy.position.set(palm.x + palm.lean * palm.height * 0.25, palm.height / 2, palm.z);
    dummy.scale.y = palm.height;
    dummy.rotation.z = -palm.lean * 0.5;
  });
  addInstances(group, ledger, new THREE.ConeGeometry(0.16, 1.5, 3), litMaterial(ledger, 0x2f6a3a, { flatShading: true }), PALMS.length * FROND_COUNT, (index, dummy) => {
    const palm = PALMS[Math.floor(index / FROND_COUNT)]!;
    const angle = ((index % FROND_COUNT) / FROND_COUNT) * Math.PI * 2;
    const topX = palm.x + palm.lean * palm.height * 0.5;
    dummy.position.set(topX + Math.cos(angle) * 0.6, palm.height - 0.05 - Math.abs(Math.sin(angle)) * 0.15, palm.z + Math.sin(angle) * 0.6);
    dummy.rotation.set(Math.sin(angle) * 1.2, 0, -Math.cos(angle) * 1.2);
  });
}

function addSun(group: THREE.Group, ledger: Ledger): void {
  const halo = addMesh(group, ledger, new THREE.CircleGeometry(9, 24), glowMaterial(ledger, 0xff8a4a, { transparent: true, opacity: 0.35, depthWrite: false, fog: false }));
  halo.position.set(0, SUN_Y, SUN_Z - 1);
  const disc = addMesh(group, ledger, new THREE.CircleGeometry(4, 24), glowMaterial(ledger, 0xffd98a, { fog: false }));
  disc.position.set(0, SUN_Y, SUN_Z);
  const glitter = addMesh(group, ledger, new THREE.PlaneGeometry(5, WATER_DEPTH - 6), glowMaterial(ledger, 0xffa860, { transparent: true, opacity: 0.28, depthWrite: false }));
  glitter.rotation.x = -Math.PI / 2;
  glitter.position.set(0, 0, SHORE_Z - WATER_DEPTH / 2 - 3);
}

function waveHeight(x: number, z: number, clock: number): number {
  return (Math.sin(x * 0.35 + clock * 0.9) + Math.sin(z * 0.5 + clock * 0.7)) * 0.5 * WAVE_HEIGHT;
}

export function buildBeach(ledger: Ledger): BackgroundScene {
  const group = new THREE.Group();
  addSkyDome(group, ledger, 0x3a3a7a, 0xffb070, 0xd06a7a);
  const water = addShore(group, ledger);
  const foam = addFoam(group, ledger);
  addPalms(group, ledger);
  addSun(group, ledger);
  addAvatarLights(group, { color: 0xff8a4a, intensity: 0.5, position: [0, 0.5, -1.6] });
  const position = water.geometry.getAttribute("position") as THREE.BufferAttribute;
  const restX = Float32Array.from({ length: position.count }, (_, index) => position.getX(index));
  const restZ = Float32Array.from({ length: position.count }, (_, index) => position.getZ(index));

  function update(frame: BackgroundFrame): void {
    const clock = frame.reduced ? 0 : frame.clock;
    for (let index = 0; index < position.count; index += 1) {
      position.setY(index, waveHeight(restX[index]!, restZ[index]!, clock));
    }
    position.needsUpdate = true;
    for (let layer = 0; layer < foam.length; layer += 1) {
      foam[layer]!.position.z = SHORE_Z + layer * 0.35 + Math.sin(clock * 0.8 + layer * 1.5) * FOAM_REACH;
    }
  }

  return { group, clearColor: 0xffb070, fog: sceneFog(0xd88a80, 60), update };
}
