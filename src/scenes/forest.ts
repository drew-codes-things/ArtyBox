import * as THREE from "three";
import { Ledger, addAvatarLights, sceneFog, addInstances, addMesh, addSkyDome, glowMaterial, litMaterial, seededRandom, softDotTexture, type BackgroundFrame, type BackgroundScene } from "./kit";

const PINE_COUNT = 30;
const ROUND_COUNT = 16;
const BUSH_COUNT = 40;
const FLOWER_COUNT = 50;
const TREE_SEED = 31;
const CLEARING_RADIUS = 3.2;
const FOREST_RADIUS = 16;
const FIREFLY_COUNT = 36;
const FIREFLY_SEED = 37;
const FIREFLY_SPREAD = 6;
const FIREFLY_MAX_HEIGHT = 2.6;
const PINE_COLORS = [0x1f4a34, 0x265a3c, 0x1b3f40, 0x2d5a2f];
const ROUND_COLORS = [0x3a6a3a, 0x4a7a3a, 0x2f5a44];
const FLOWER_COLORS = [0xf4d35e, 0xf28cb1, 0xc8a2ff, 0xffffff];
const FOG_COLOR = 0x3a2a55;

interface Site {
  x: number;
  z: number;
  scale: number;
}

function planSites(count: number, seed: number, innerRadius: number, outerRadius: number): Site[] {
  const random = seededRandom(seed);
  return Array.from({ length: count }, () => {
    const angle = Math.PI * (0.03 + random() * 0.94);
    const radius = innerRadius + random() * (outerRadius - innerRadius);
    return { x: Math.cos(angle) * radius * (random() < 0.5 ? -1 : 1), z: -Math.sin(angle) * radius - 1.2, scale: 0.7 + random() * 1.2 };
  });
}

function addPines(group: THREE.Group, ledger: Ledger): void {
  const sites = planSites(PINE_COUNT, TREE_SEED, CLEARING_RADIUS, FOREST_RADIUS);
  const tint = new THREE.Color();
  addInstances(group, ledger, new THREE.CylinderGeometry(0.1, 0.16, 1.4, 5), litMaterial(ledger, 0x4a3426), sites.length, (index, dummy) => {
    dummy.position.set(sites[index]!.x, 0.7 * sites[index]!.scale, sites[index]!.z);
    dummy.scale.setScalar(sites[index]!.scale);
  });
  for (const [lift, radius, height] of [[1.7, 1.0, 2.2], [2.9, 0.75, 1.9]] as const) {
    addInstances(group, ledger, new THREE.ConeGeometry(radius, height, 6), litMaterial(ledger, 0xffffff), sites.length, (index, dummy) => {
      dummy.position.set(sites[index]!.x, lift * sites[index]!.scale, sites[index]!.z);
      dummy.scale.setScalar(sites[index]!.scale);
      dummy.rotation.y = index;
      return tint.set(PINE_COLORS[index % PINE_COLORS.length]!).getHex();
    });
  }
}

function addRoundTrees(group: THREE.Group, ledger: Ledger): void {
  const sites = planSites(ROUND_COUNT, TREE_SEED + 5, CLEARING_RADIUS + 1, FOREST_RADIUS - 2);
  const tint = new THREE.Color();
  addInstances(group, ledger, new THREE.CylinderGeometry(0.14, 0.2, 1.8, 5), litMaterial(ledger, 0x5a4030), sites.length, (index, dummy) => {
    dummy.position.set(sites[index]!.x, 0.9 * sites[index]!.scale, sites[index]!.z);
    dummy.scale.setScalar(sites[index]!.scale);
  });
  addInstances(group, ledger, new THREE.IcosahedronGeometry(1.1, 0), litMaterial(ledger, 0xffffff, { flatShading: true }), sites.length, (index, dummy) => {
    dummy.position.set(sites[index]!.x, 2.5 * sites[index]!.scale, sites[index]!.z);
    dummy.scale.set(sites[index]!.scale, sites[index]!.scale * 0.85, sites[index]!.scale);
    dummy.rotation.y = index * 0.7;
    return tint.set(ROUND_COLORS[index % ROUND_COLORS.length]!).getHex();
  });
}

function addGroundCover(group: THREE.Group, ledger: Ledger): void {
  const ground = addMesh(group, ledger, new THREE.CircleGeometry(FOREST_RADIUS + 8, 24), litMaterial(ledger, 0x2a4a30));
  ground.rotation.x = -Math.PI / 2;
  const moon = addMesh(group, ledger, new THREE.CircleGeometry(1.4, 20), glowMaterial(ledger, 0xf4e6c8, { fog: false }));
  moon.position.set(-8, 11, -40);
  const bushes = planSites(BUSH_COUNT, TREE_SEED + 9, CLEARING_RADIUS - 0.4, FOREST_RADIUS - 3);
  addInstances(group, ledger, new THREE.IcosahedronGeometry(0.4, 0), litMaterial(ledger, 0x2f5a35, { flatShading: true }), BUSH_COUNT, (index, dummy) => {
    dummy.position.set(bushes[index]!.x, 0.15, bushes[index]!.z);
    dummy.scale.set(bushes[index]!.scale, bushes[index]!.scale * 0.6, bushes[index]!.scale);
  });
  const flowers = planSites(FLOWER_COUNT, TREE_SEED + 13, 1.6, 7);
  const tint = new THREE.Color();
  addInstances(group, ledger, new THREE.IcosahedronGeometry(0.05, 0), glowMaterial(ledger, 0xffffff), FLOWER_COUNT, (index, dummy) => {
    dummy.position.set(flowers[index]!.x, 0.07, flowers[index]!.z + 2);
    return tint.set(FLOWER_COLORS[index % FLOWER_COLORS.length]!).getHex();
  });
}

function addFireflies(group: THREE.Group, ledger: Ledger): { points: THREE.Points; material: THREE.PointsMaterial; origins: Float32Array } {
  const random = seededRandom(FIREFLY_SEED);
  const origins = new Float32Array(FIREFLY_COUNT * 3);
  for (let index = 0; index < FIREFLY_COUNT; index += 1) {
    origins.set([(random() - 0.5) * FIREFLY_SPREAD * 2, 0.3 + random() * FIREFLY_MAX_HEIGHT, -random() * FIREFLY_SPREAD + 1], index * 3);
  }
  const geometry = ledger.track(new THREE.BufferGeometry());
  geometry.setAttribute("position", new THREE.BufferAttribute(origins.slice(), 3));
  const material = ledger.track(new THREE.PointsMaterial({
    size: 0.22, map: softDotTexture(ledger), color: 0xd8ff7a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  const points = new THREE.Points(geometry, material);
  group.add(points);
  return { points, material, origins };
}

export function buildForest(ledger: Ledger): BackgroundScene {
  const group = new THREE.Group();
  addSkyDome(group, ledger, 0x2b1f4d, 0xd9774a, 0x7a4a7a);
  addGroundCover(group, ledger);
  addPines(group, ledger);
  addRoundTrees(group, ledger);
  const { points, material, origins } = addFireflies(group, ledger);
  addAvatarLights(group, { color: 0xc78bff, intensity: 0.5, position: [1, 1, -1] });

  function update(frame: BackgroundFrame): void {
    const positions = points.geometry.getAttribute("position") as THREE.BufferAttribute;
    const clock = frame.reduced ? 0 : frame.clock;
    for (let index = 0; index < FIREFLY_COUNT; index += 1) {
      const phase = index * 1.31;
      positions.setXYZ(
        index,
        origins[index * 3]! + Math.sin(clock * 0.4 + phase) * 0.5,
        origins[index * 3 + 1]! + Math.sin(clock * 0.6 + phase * 1.7) * 0.25,
        origins[index * 3 + 2]! + Math.cos(clock * 0.35 + phase) * 0.5,
      );
    }
    positions.needsUpdate = true;
    material.opacity = frame.reduced ? 0.85 : 0.7 + Math.sin(clock * 1.5) * 0.2;
  }

  return { group, clearColor: FOG_COLOR, fog: sceneFog(FOG_COLOR, 34), update };
}
