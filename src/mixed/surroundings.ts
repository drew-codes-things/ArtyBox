import * as THREE from "three";
import { AVATAR_FILL, AVATAR_KEY, addAvatarLights } from "../scenes/kit";

const RIM = { color: 0xffffff, intensity: 0.4, position: [-1, 1.8, -1.2] as THREE.Vector3Tuple };
const SHADOW_SIZE = 0.8;
const SHADOW_OPACITY = 0.4;
const SHADOW_LIFT = 0.005;
const SHADOW_PIXELS = 32;
const RING_INNER = 0.11;
const RING_OUTER = 0.14;
const LIGHT_EASE_PER_SECOND = 1;
export const MIN_LIGHT_GAIN = 0.6;
export const MAX_LIGHT_GAIN = 1.3;
const AMBIENT_HARMONIC = 0.282095;
const ESTIMATE_COLOR_SHARE = 0.5;

export interface LightReading {
  primaryLightDirection: { x: number; y: number; z: number };
  primaryLightIntensity: { x: number; y: number; z: number };
  sphericalHarmonicsCoefficients: ArrayLike<number>;
}

function softSpot(): THREE.DataTexture {
  const data = new Uint8Array(SHADOW_PIXELS * SHADOW_PIXELS * 4);
  const half = SHADOW_PIXELS / 2;
  for (let row = 0; row < SHADOW_PIXELS; row += 1) {
    for (let column = 0; column < SHADOW_PIXELS; column += 1) {
      const radius = Math.hypot((column + 0.5 - half) / half, (row + 0.5 - half) / half);
      const alpha = Math.max(0, 1 - radius) ** 1.5;
      data.set([255, 255, 255, Math.round(alpha * 255)], (row * SHADOW_PIXELS + column) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, SHADOW_PIXELS, SHADOW_PIXELS, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function lieFlat<G extends THREE.BufferGeometry>(geometry: G): G {
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

export class Surroundings {
  readonly anchor = new THREE.Group();
  readonly lights = new THREE.Group();
  readonly ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  readonly shadow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly fill: THREE.AmbientLight;
  private readonly key: THREE.DirectionalLight;
  private readonly color = new THREE.Color();
  private readonly white = new THREE.Color(0xffffff);
  private gain = 1;

  constructor(private readonly scene: THREE.Scene) {
    addAvatarLights(this.lights, RIM);
    this.fill = this.lights.children[0] as THREE.AmbientLight;
    this.key = this.lights.children[1] as THREE.DirectionalLight;
    this.shadow = new THREE.Mesh(
      lieFlat(new THREE.PlaneGeometry(SHADOW_SIZE, SHADOW_SIZE)),
      new THREE.MeshBasicMaterial({ color: 0x000000, map: softSpot(), transparent: true, opacity: SHADOW_OPACITY, depthWrite: false }),
    );
    this.shadow.position.y = SHADOW_LIFT;
    this.ring = new THREE.Mesh(
      lieFlat(new THREE.RingGeometry(RING_INNER, RING_OUTER, 32)),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false }),
    );
    this.ring.visible = false;
    this.anchor.visible = false;
    this.anchor.add(this.shadow);
    scene.add(this.anchor, this.lights, this.ring);
  }

  estimate(reading: LightReading, deltaSeconds: number): void {
    const blend = 1 - Math.exp(-LIGHT_EASE_PER_SECOND * deltaSeconds);
    const harmonics = reading.sphericalHarmonicsCoefficients;
    const ambient = (0.2126 * harmonics[0]! + 0.7152 * harmonics[1]! + 0.0722 * harmonics[2]!) * AMBIENT_HARMONIC;
    const wanted = Math.min(MAX_LIGHT_GAIN, Math.max(MIN_LIGHT_GAIN, MIN_LIGHT_GAIN + ambient));
    this.gain += (wanted - this.gain) * blend;
    this.fill.intensity = AVATAR_FILL.intensity * this.gain;
    this.key.intensity = AVATAR_KEY.intensity * this.gain;
    const { x, y, z } = reading.primaryLightIntensity;
    const brightest = Math.max(x, y, z);
    if (brightest > 0) this.key.color.lerp(this.color.setRGB(x / brightest, y / brightest, z / brightest).lerp(this.white, ESTIMATE_COLOR_SHARE), blend);
    const direction = reading.primaryLightDirection;
    this.lights.rotation.y = 0;
    this.key.position.set(direction.x, direction.y, direction.z);
  }

  dispose(): void {
    this.scene.remove(this.anchor, this.lights, this.ring);
    this.shadow.geometry.dispose();
    this.shadow.material.map?.dispose();
    this.shadow.material.dispose();
    this.ring.geometry.dispose();
    this.ring.material.dispose();
  }
}
