import * as THREE from "three";
import { Ledger, addAvatarLights, addBoxes, sceneFog, addInstances, addMesh, glowMaterial, litMaterial, seededRandom, type BackgroundScene } from "./kit";

const BUILDING_COUNT = 48;
const SKYLINE_SEED = 23;
const SKYLINE_NEAR_Z = -11;
const SKYLINE_FAR_Z = -34;
const SKYLINE_SPREAD = 44;
const WINDOW_PITCH_X = 0.55;
const WINDOW_PITCH_Y = 0.8;
const WINDOW_LIT_CHANCE = 0.45;
const WINDOW_COLORS = [0xffc66b, 0x7fd8ff, 0xff7ac8, 0xfff2b0];
const PARAPET_Z = -2.6;
const SIGN_Z = -7;
const SIGN_X = 1.3;
const SIGN_Y = 2.1;

interface Building {
  x: number;
  z: number;
  width: number;
  height: number;
}

function planSkyline(): Building[] {
  const random = seededRandom(SKYLINE_SEED);
  return Array.from({ length: BUILDING_COUNT }, () => ({
    x: (random() - 0.5) * SKYLINE_SPREAD,
    z: SKYLINE_FAR_Z + random() * (SKYLINE_NEAR_Z - SKYLINE_FAR_Z),
    width: 2.2 + random() * 3,
    height: 5 + random() * 15,
  }));
}

function windowSites(buildings: Building[]): THREE.Vector3[] {
  const random = seededRandom(SKYLINE_SEED + 1);
  const sites: THREE.Vector3[] = [];
  for (const building of buildings) {
    const columns = Math.floor((building.width - 0.4) / WINDOW_PITCH_X);
    const rows = Math.floor((building.height - 1) / WINDOW_PITCH_Y);
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        if (random() > WINDOW_LIT_CHANCE) continue;
        sites.push(new THREE.Vector3(
          building.x + (column - (columns - 1) / 2) * WINDOW_PITCH_X,
          -2 + 0.8 + row * WINDOW_PITCH_Y,
          building.z + building.width / 2 + 0.02,
        ));
      }
    }
  }
  return sites;
}

function addSkyline(group: THREE.Group, ledger: Ledger, buildings: Building[]): void {
  const shade = new THREE.Color();
  addInstances(group, ledger, new THREE.BoxGeometry(1, 1, 1), glowMaterial(ledger, 0xffffff), buildings.length, (index, dummy) => {
    const building = buildings[index]!;
    dummy.position.set(building.x, building.height / 2 - 2, building.z);
    dummy.scale.set(building.width, building.height, building.width);
    return shade.setHSL(0.72, 0.4, 0.07 + (index % 4) * 0.012).getHex();
  });
  const sites = windowSites(buildings);
  const random = seededRandom(SKYLINE_SEED + 2);
  addInstances(group, ledger, new THREE.PlaneGeometry(0.3, 0.42), glowMaterial(ledger, 0xffffff), sites.length, (index, dummy) => {
    dummy.position.copy(sites[index]!);
    return WINDOW_COLORS[Math.floor(random() * WINDOW_COLORS.length)];
  });
}

function addRoof(group: THREE.Group, ledger: Ledger): void {
  const roof = addMesh(group, ledger, new THREE.PlaneGeometry(16, 10), litMaterial(ledger, 0x2a2a38));
  roof.rotation.x = -Math.PI / 2;
  roof.position.set(0, 0, 1.5);
  addBoxes(group, ledger, litMaterial(ledger, 0xffffff), [
    { size: [16, 0.6, 0.3], position: [0, 0.3, PARAPET_Z], color: 0x2a2a38 },
    { size: [0.5, 1.4, 0.5], position: [-2.8, 0.7, PARAPET_Z - 0.3], color: 0x1a1a26 },
    { size: [0.5, 1.0, 0.5], position: [3.0, 0.5, PARAPET_Z - 0.3], color: 0x1a1a26 },
    { size: [3.4, 2.2, 0.15], position: [SIGN_X, SIGN_Y, SIGN_Z - 0.1], color: 0x14141e },
  ]);
}

function addSign(group: THREE.Group, ledger: Ledger): void {
  const pink = 0xff3fa4;
  const blue = 0x3fb4ff;
  const z = SIGN_Z;
  const letters = Array.from({ length: 4 }, (_, letter) => ({
    size: [0.14, 0.9, 0.07] as THREE.Vector3Tuple,
    position: [SIGN_X - 0.9 + letter * 0.6, SIGN_Y, z] as THREE.Vector3Tuple,
    color: letter % 2 === 0 ? pink : blue,
  }));
  addBoxes(group, ledger, glowMaterial(ledger, 0xffffff), [
    { size: [3.0, 0.07, 0.07], position: [SIGN_X, SIGN_Y + 0.9, z], color: pink },
    { size: [3.0, 0.07, 0.07], position: [SIGN_X, SIGN_Y - 0.9, z], color: pink },
    { size: [0.07, 1.8, 0.07], position: [SIGN_X - 1.5, SIGN_Y, z], color: blue },
    { size: [0.07, 1.8, 0.07], position: [SIGN_X + 1.5, SIGN_Y, z], color: blue },
    { size: [2.4, 0.07, 0.07], position: [SIGN_X, SIGN_Y + 0.5, z], color: blue },
    ...letters,
  ]);
}

export function buildNeon(ledger: Ledger): BackgroundScene {
  const group = new THREE.Group();
  addSkyline(group, ledger, planSkyline());
  addRoof(group, ledger);
  addSign(group, ledger);
  addAvatarLights(group, { color: 0xff3fa4, intensity: 0.5, position: [-1.2, 0.8, -1] });
  return { group, clearColor: 0x0a0618, fog: sceneFog(0x0a0618, 48), update: () => undefined };
}
