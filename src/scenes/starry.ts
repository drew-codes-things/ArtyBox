import * as THREE from "three";
import { Ledger, addAvatarLights, sceneFog, seededRandom, softDotTexture, type BackgroundFrame, type BackgroundScene } from "./kit";

const STAR_COUNT = 900;
const STAR_RADIUS = 40;
const STAR_SEED = 7;
const TWINKLE_HZ = 0.05;
const AMBIENCE_MAX_LIFT = 0.08;
const AMBIENCE_SMOOTHING = 1.5;
const BASE_OPACITY = 0.7;
const CLEAR_COLOR = 0x05060f;
const STARRY_FOG_FAR = 200;

function starPositions(): Float32Array {
  const random = seededRandom(STAR_SEED);
  const positions = new Float32Array(STAR_COUNT * 3);
  for (let index = 0; index < STAR_COUNT; index += 1) {
    const direction = new THREE.Vector3(random() - 0.5, random() - 0.5, -random() - 0.1).normalize();
    direction.multiplyScalar(STAR_RADIUS * (0.6 + random() * 0.4));
    positions.set([direction.x, direction.y, direction.z], index * 3);
  }
  return positions;
}

export function buildStarry(ledger: Ledger): BackgroundScene {
  const group = new THREE.Group();
  const geometry = ledger.track(new THREE.BufferGeometry());
  geometry.setAttribute("position", new THREE.BufferAttribute(starPositions(), 3));
  const material = ledger.track(new THREE.PointsMaterial({
    size: 0.35, map: softDotTexture(ledger), transparent: true, opacity: BASE_OPACITY, depthWrite: false, color: 0xcfd8ff, fog: false,
  }));
  const stars = new THREE.Points(geometry, material);
  group.add(stars);
  addAvatarLights(group, { color: 0x8fa8ff, intensity: 0.8, position: [-1, 1, -1] });

  function update(frame: BackgroundFrame): void {
    if (frame.reduced) {
      material.opacity = BASE_OPACITY;
      return;
    }
    const twinkle = Math.sin(frame.clock * Math.PI * 2 * TWINKLE_HZ) * 0.05;
    const lift = frame.ambience * AMBIENCE_MAX_LIFT;
    const blend = 1 - Math.exp(-AMBIENCE_SMOOTHING * frame.delta);
    material.opacity += (BASE_OPACITY + twinkle + lift - material.opacity) * blend;
    stars.rotation.y += frame.delta * 0.004;
  }

  return { group, clearColor: CLEAR_COLOR, fog: sceneFog(CLEAR_COLOR, STARRY_FOG_FAR), update };
}
