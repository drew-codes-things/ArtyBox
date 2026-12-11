import * as THREE from "three";
import { Ledger, addAvatarLights, sceneFog, addBox, addInstances, addMesh, flicker, glowMaterial, litMaterial, softDotTexture, type BackgroundFrame, type BackgroundScene } from "./kit";

const BACK_WALL_Z = -7.5;
const NAVE_HALF_WIDTH = 3.6;
const NAVE_HEIGHT = 7;
const PILLAR_ROWS = 4;
const CANDLE_COUNT = 14;
const WINDOW_HALF_WIDTH = 1.3;
const WINDOW_SPRING_HEIGHT = 3.4;
const WINDOW_APEX_HEIGHT = 5.8;
const RIB_OPENING_HALF_WIDTH = 2.5;
const RIB_SPRING_HEIGHT = 4.2;
const RIB_APEX_HEIGHT = 6.4;
const RIB_ZS = [-1.6, -3.6, -5.6];
const GLASS_COLUMNS = 4;
const GLASS_ROWS = 6;
const GLASS_COLORS = [0x7a2fd0, 0xc03fa0, 0x3f6ad0, 0xe0a040, 0x5a2fa0];
const PEW_ROWS = 4;

function archShape(halfWidth: number, spring: number, apex: number): THREE.Shape {
  const shape = new THREE.Shape();
  shape.moveTo(-NAVE_HALF_WIDTH, 0);
  shape.lineTo(NAVE_HALF_WIDTH, 0);
  shape.lineTo(NAVE_HALF_WIDTH, NAVE_HEIGHT);
  shape.lineTo(-NAVE_HALF_WIDTH, NAVE_HEIGHT);
  const opening = new THREE.Path();
  opening.moveTo(-halfWidth, 0);
  opening.lineTo(-halfWidth, spring);
  opening.quadraticCurveTo(-halfWidth * 0.4, apex * 0.85, 0, apex);
  opening.quadraticCurveTo(halfWidth * 0.4, apex * 0.85, halfWidth, spring);
  opening.lineTo(halfWidth, 0);
  opening.lineTo(-halfWidth, 0);
  shape.holes.push(opening);
  return shape;
}

function addBackWall(group: THREE.Group, ledger: Ledger): void {
  const stone = litMaterial(ledger, 0x3a3748, { side: THREE.DoubleSide });
  const wall = addMesh(group, ledger, new THREE.ShapeGeometry(archShape(WINDOW_HALF_WIDTH, WINDOW_SPRING_HEIGHT, WINDOW_APEX_HEIGHT), 8), stone);
  wall.position.set(0, 0, BACK_WALL_Z);
  const glow = addMesh(group, ledger, new THREE.PlaneGeometry(WINDOW_HALF_WIDTH * 2 + 0.4, WINDOW_APEX_HEIGHT + 0.2), glowMaterial(ledger, 0x2a1060));
  glow.position.set(0, (WINDOW_APEX_HEIGHT + 0.2) / 2, BACK_WALL_Z - 0.2);
  const cell = (WINDOW_HALF_WIDTH * 2) / GLASS_COLUMNS;
  addInstances(group, ledger, new THREE.PlaneGeometry(cell * 0.86, 0.5), glowMaterial(ledger, 0xffffff), GLASS_COLUMNS * GLASS_ROWS, (index, dummy) => {
    const column = index % GLASS_COLUMNS;
    const row = Math.floor(index / GLASS_COLUMNS);
    dummy.position.set(-WINDOW_HALF_WIDTH + cell * (column + 0.5), 0.5 + row * 0.62, BACK_WALL_Z - 0.18);
    return GLASS_COLORS[(column * 3 + row * 2) % GLASS_COLORS.length];
  });
  const bars = litMaterial(ledger, 0x14121a);
  addBox(group, ledger, bars, [0.08, WINDOW_APEX_HEIGHT - 0.4, 0.08], [0, (WINDOW_APEX_HEIGHT - 0.4) / 2, BACK_WALL_Z - 0.1]);
}

function addRibs(group: THREE.Group, ledger: Ledger): void {
  const geometry = new THREE.ShapeGeometry(archShape(RIB_OPENING_HALF_WIDTH, RIB_SPRING_HEIGHT, RIB_APEX_HEIGHT), 8);
  const stone = litMaterial(ledger, 0x2e2b3a, { side: THREE.DoubleSide });
  for (const z of RIB_ZS) {
    const rib = addMesh(group, ledger, geometry, stone);
    rib.position.set(0, 0, z);
  }
}

function addNave(group: THREE.Group, ledger: Ledger): void {
  const stone = litMaterial(ledger, 0x403c50);
  const floor = addMesh(group, ledger, new THREE.PlaneGeometry(NAVE_HALF_WIDTH * 2, 18), litMaterial(ledger, 0x2a2836));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0, BACK_WALL_Z + 9);
  const sideWall = new THREE.PlaneGeometry(18, NAVE_HEIGHT);
  for (const side of [-1, 1]) {
    const wall = addMesh(group, ledger, sideWall, litMaterial(ledger, 0x2e2b3a));
    wall.position.set(side * NAVE_HALF_WIDTH, NAVE_HEIGHT / 2, BACK_WALL_Z + 9);
    wall.rotation.y = -side * Math.PI / 2;
  }
  addInstances(group, ledger, new THREE.CylinderGeometry(0.22, 0.26, NAVE_HEIGHT, 8), stone, PILLAR_ROWS * 2, (index, dummy) => {
    const side = index % 2 === 0 ? -1 : 1;
    dummy.position.set(side * (NAVE_HALF_WIDTH - 0.5), NAVE_HEIGHT / 2, BACK_WALL_Z + 1.4 + Math.floor(index / 2) * 2.2);
  });
}

function addPews(group: THREE.Group, ledger: Ledger): void {
  const wood = litMaterial(ledger, 0x3a2420);
  const place = (index: number): { side: number; z: number } => ({ side: index % 2 === 0 ? -1 : 1, z: -1.2 - Math.floor(index / 2) * 1.4 });
  addInstances(group, ledger, new THREE.BoxGeometry(1.3, 0.45, 0.5), wood, PEW_ROWS * 2, (index, dummy) => {
    const { side, z } = place(index);
    dummy.position.set(side * 2.1, 0.23, z);
  });
  addInstances(group, ledger, new THREE.BoxGeometry(1.3, 0.55, 0.08), wood, PEW_ROWS * 2, (index, dummy) => {
    const { side, z } = place(index);
    dummy.position.set(side * 2.1, 0.75, z - 0.25);
  });
}

function addCandles(group: THREE.Group, ledger: Ledger): { flames: THREE.InstancedMesh; sites: THREE.Vector3[]; halo: THREE.PointsMaterial } {
  const sites = Array.from({ length: CANDLE_COUNT }, (_, index) => {
    const side = index % 2 === 0 ? -1 : 1;
    const row = Math.floor(index / 2);
    return new THREE.Vector3(side * (0.9 + (row % 3) * 0.55), 0.2 + (row % 2) * 0.1, -0.6 - row * 0.45);
  });
  addInstances(group, ledger, new THREE.CylinderGeometry(0.035, 0.04, 0.3, 6), litMaterial(ledger, 0xe8e0cc), CANDLE_COUNT, (index, dummy) => {
    dummy.position.copy(sites[index]!).setY(sites[index]!.y - 0.05);
  });
  const flames = addInstances(group, ledger, new THREE.ConeGeometry(0.03, 0.1, 5), glowMaterial(ledger, 0xffc060), CANDLE_COUNT, () => undefined);
  const geometry = ledger.track(new THREE.BufferGeometry());
  const positions = new Float32Array(CANDLE_COUNT * 3);
  sites.forEach((site, index) => positions.set([site.x, site.y + 0.2, site.z], index * 3));
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const halo = ledger.track(new THREE.PointsMaterial({
    size: 0.55, map: softDotTexture(ledger), color: 0xffa04a, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  group.add(new THREE.Points(geometry, halo));
  return { flames, sites, halo };
}

export function buildChapel(ledger: Ledger): BackgroundScene {
  const group = new THREE.Group();
  addBackWall(group, ledger);
  addRibs(group, ledger);
  addNave(group, ledger);
  addPews(group, ledger);
  const { flames, sites, halo } = addCandles(group, ledger);
  addAvatarLights(group, { color: 0x9a4cff, intensity: 0.5, position: [-1, 1.2, -1.2] });
  const dummy = new THREE.Object3D();

  function update(frame: BackgroundFrame): void {
    halo.opacity = 0.55 * flicker(frame.clock, 0.7, frame.reduced);
    for (let index = 0; index < sites.length; index += 1) {
      const site = sites[index]!;
      dummy.position.set(site.x, site.y + 0.17, site.z);
      dummy.scale.set(1, flicker(frame.clock, index * 1.9, frame.reduced), 1);
      dummy.updateMatrix();
      flames.setMatrixAt(index, dummy.matrix);
    }
    flames.instanceMatrix.needsUpdate = true;
  }

  return { group, clearColor: 0x0b0814, fog: sceneFog(0x0b0814, 32), update };
}
