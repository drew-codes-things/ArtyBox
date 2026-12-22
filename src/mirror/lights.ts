import type * as THREE from "three";
import type { LightRole } from "../scenes/kit";
import { LIGHT_ROLES, type StreamLights } from "./message";

const PRECISION = 10000;

function round(value: number): number {
  return Math.round(value * PRECISION) / PRECISION;
}

function roleLights(scene: THREE.Object3D): Map<LightRole, THREE.Light> {
  const found = new Map<LightRole, THREE.Light>();
  scene.traverse((object) => {
    const light = object as THREE.Light;
    const role = LIGHT_ROLES.find((candidate) => candidate === light.userData.role);
    if (light.isLight && role) found.set(role, light);
  });
  return found;
}

export function sampleLights(scene: THREE.Object3D): StreamLights {
  const lights: StreamLights = {};
  for (const [role, light] of roleLights(scene)) {
    lights[role] = {
      color: [round(light.color.r), round(light.color.g), round(light.color.b)],
      intensity: round(light.intensity),
      position: [round(light.position.x), round(light.position.y), round(light.position.z)],
    };
  }
  return lights;
}

export function applyLights(scene: THREE.Object3D, lights: StreamLights): void {
  for (const [role, light] of roleLights(scene)) {
    const wanted = lights[role];
    if (!wanted) continue;
    light.color.fromArray(wanted.color);
    light.intensity = wanted.intensity;
    light.position.fromArray(wanted.position);
  }
}
