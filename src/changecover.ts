import * as THREE from "three";
import { seededRandom } from "./scenes/kit";
import type { CoverFrame } from "./outfitswap";

const VEIL_COLOR = 0x3a3350;
const GLITTER_COLOR = 0xffe2a8;
const VEIL_WIDTH = 1.35;
const VEIL_HEIGHT = 1.6;
const VEIL_PIXELS = 64;
const VEIL_EDGE = 0.35;
const VEIL_ROUNDNESS = 2.6;
const ABOVE_CHARACTER = 100;
const GLITTER_COUNT = 60;
const GLITTER_SIZE = 0.05;
const GLITTER_REACH = 0.9;
const GLITTER_RISE_PER_SECOND = 0.15;
const GLITTER_SEED = 19;

export function veilShade(across: number, up: number): number {
  const reach = (Math.abs(across) ** VEIL_ROUNDNESS + Math.abs(up) ** VEIL_ROUNDNESS) ** (1 / VEIL_ROUNDNESS);
  return THREE.MathUtils.smoothstep(1 - reach, 0, VEIL_EDGE);
}

function veilTexture(): THREE.DataTexture {
  const data = new Uint8Array(VEIL_PIXELS * VEIL_PIXELS * 4);
  const half = VEIL_PIXELS / 2;
  for (let row = 0; row < VEIL_PIXELS; row += 1) {
    for (let column = 0; column < VEIL_PIXELS; column += 1) {
      const alpha = veilShade((column + 0.5 - half) / half, (row + 0.5 - half) / half);
      data.set([255, 255, 255, Math.round(alpha * 255)], (row * VEIL_PIXELS + column) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, VEIL_PIXELS, VEIL_PIXELS, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function glitterPositions(): THREE.BufferAttribute {
  const random = seededRandom(GLITTER_SEED);
  const positions = new Float32Array(GLITTER_COUNT * 3);
  for (let index = 0; index < positions.length; index += 1) positions[index] = (random() - 0.5) * GLITTER_REACH;
  return new THREE.BufferAttribute(positions, 3);
}

export class ChangeCover {
  private veil: THREE.Sprite | null = null;
  private glitter: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial> | null = null;

  constructor(private readonly parent: THREE.Object3D) {}

  show(frame: Readonly<CoverFrame>, bodyHeight: number, deltaSeconds: number): void {
    this.showVeil(frame.veil, bodyHeight);
    if (frame.glitter) this.showGlitter(frame.veil, bodyHeight, deltaSeconds);
  }

  remove(): void {
    this.veil?.removeFromParent();
    this.veil?.material.map?.dispose();
    this.veil?.material.dispose();
    this.glitter?.removeFromParent();
    this.glitter?.geometry.dispose();
    this.glitter?.material.dispose();
    this.veil = null;
    this.glitter = null;
  }

  private showVeil(opacity: number, bodyHeight: number): void {
    this.veil ??= this.createVeil();
    this.veil.material.opacity = opacity;
    this.veil.position.y = bodyHeight / 2;
    this.veil.scale.set(bodyHeight * VEIL_WIDTH, bodyHeight * VEIL_HEIGHT, 1);
  }

  private showGlitter(opacity: number, bodyHeight: number, deltaSeconds: number): void {
    this.glitter ??= this.createGlitter(bodyHeight);
    this.glitter.material.opacity = opacity;
    this.glitter.position.y += bodyHeight * GLITTER_RISE_PER_SECOND * deltaSeconds;
  }

  private createVeil(): THREE.Sprite {
    const veil = new THREE.Sprite(
      new THREE.SpriteMaterial({ color: VEIL_COLOR, map: veilTexture(), transparent: true, depthTest: false, depthWrite: false, fog: false }),
    );
    veil.name = "change-veil";
    veil.renderOrder = ABOVE_CHARACTER;
    veil.raycast = () => undefined;
    this.parent.add(veil);
    return veil;
  }

  private createGlitter(bodyHeight: number): THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial> {
    const geometry = new THREE.BufferGeometry().setAttribute("position", glitterPositions());
    const material = new THREE.PointsMaterial({ color: GLITTER_COLOR, size: GLITTER_SIZE, transparent: true, depthTest: false, depthWrite: false, fog: false });
    const glitter = new THREE.Points(geometry, material);
    glitter.name = "change-glitter";
    glitter.renderOrder = ABOVE_CHARACTER + 1;
    glitter.frustumCulled = false;
    glitter.raycast = () => undefined;
    glitter.scale.setScalar(bodyHeight);
    glitter.position.y = bodyHeight / 2;
    this.parent.add(glitter);
    return glitter;
  }
}
