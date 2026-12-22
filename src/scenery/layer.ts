import * as THREE from "three";
import type { LightRole } from "../scenes/kit";
import type { Emotion } from "../cues/protocol";
import { MoodDirector, WeatherFader, sceneryMoodFor, weatherForMood, type SceneryChoice, type SceneryMood, type Weather } from "./mood";
import { QualityGovernor, createField, particleCount, stepField, PARTICLE_LIMITS, type ParticleField } from "./particles";

interface LightTint {
  color: number;
  gain: number;
}

interface Look {
  lights: Record<LightRole, LightTint>;
  color: number;
  size: number;
  opacity: number;
  blending: THREE.Blending;
  shape: (u: number, v: number) => number;
}

const SHAPE_SIZE = 32;

const LOOKS: Record<Weather, Look> = {
  petals: {
    lights: { fill: { color: 0xfff0e8, gain: 1 }, key: { color: 0xfff1dc, gain: 1.08 }, rim: { color: 0xff9ec4, gain: 1.3 } },
    color: 0xffb3cf,
    size: 0.3,
    opacity: 0.9,
    blending: THREE.NormalBlending,
    shape: (u, v) => (1 - Math.hypot((u + v) * 0.75, (u - v) * 1.5)) * 3,
  },
  rain: {
    lights: { fill: { color: 0xc4d4ff, gain: 0.9 }, key: { color: 0xdbe6ff, gain: 0.85 }, rim: { color: 0x5f86c8, gain: 1.1 } },
    color: 0xaac4ee,
    size: 0.6,
    opacity: 0.9,
    blending: THREE.NormalBlending,
    shape: (u, v) => (1 - Math.abs(u) * 8) * (1 - v * v) * 1.3,
  },
  snow: {
    lights: { fill: { color: 0xe6efff, gain: 1.05 }, key: { color: 0xf2f6ff, gain: 0.95 }, rim: { color: 0xbcd4ff, gain: 1.2 } },
    color: 0xffffff,
    size: 0.18,
    opacity: 0.85,
    blending: THREE.NormalBlending,
    shape: (u, v) => 1 - (u * u + v * v),
  },
  fireflies: {
    lights: { fill: { color: 0xe4e0ff, gain: 0.9 }, key: { color: 0xfff6e2, gain: 0.9 }, rim: { color: 0xdcf5b0, gain: 1.15 } },
    color: 0xe6ff8a,
    size: 0.4,
    opacity: 1,
    blending: THREE.AdditiveBlending,
    shape: (u, v) => Math.max(0, 1 - Math.hypot(u, v)) ** 2 * 2,
  },
};

function shapeTexture(shape: Look["shape"]): THREE.DataTexture {
  const data = new Uint8Array(SHAPE_SIZE * SHAPE_SIZE * 4);
  const half = SHAPE_SIZE / 2;
  for (let row = 0; row < SHAPE_SIZE; row += 1) {
    for (let column = 0; column < SHAPE_SIZE; column += 1) {
      const alpha = Math.min(1, Math.max(0, shape((column + 0.5 - half) / half, (row + 0.5 - half) / half)));
      data.set([255, 255, 255, Math.round(alpha * 255)], (row * SHAPE_SIZE + column) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, SHAPE_SIZE, SHAPE_SIZE, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

interface Drawn {
  field: ParticleField;
  points: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  colors: Float32Array;
  tint: THREE.Color;
}

interface LitLight {
  light: THREE.Light;
  color: THREE.Color;
  intensity: number;
}

export class SceneryLayer {
  private choice: SceneryChoice = "off";
  private mood: SceneryMood = "neutral";
  private readonly director = new MoodDirector();
  private readonly fader = new WeatherFader();
  private readonly quality = new QualityGovernor();
  private readonly target = new THREE.Color();
  private lit: LitLight[] = [];
  private drawn: Drawn | null = null;
  private hidden = false;

  constructor(private readonly scene: THREE.Scene) {}

  setChoice(choice: SceneryChoice): void {
    this.choice = choice;
  }

  setMood(mood: Emotion): void {
    this.mood = sceneryMoodFor(mood);
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    if (this.drawn) this.drawn.points.visible = !hidden;
  }

  update(deltaSeconds: number, clock: number, reduced: boolean, camera: THREE.Camera, drawn = true): void {
    if (this.choice === "off" && this.fader.shown === null) return;
    this.fader.step(this.wanted(deltaSeconds), deltaSeconds);
    const { shown, amount } = this.fader;
    if (shown === null || amount === 0) {
      this.relight();
      this.removeParticles();
      return;
    }
    this.tintLights(LOOKS[shown], amount);
    if (reduced) this.removeParticles();
    else if (drawn) this.drawParticles(shown, amount, deltaSeconds, clock, camera);
  }

  relight(): void {
    for (const { light, color, intensity } of this.lit) {
      light.color.copy(color);
      light.intensity = intensity;
    }
    this.lit = [];
  }

  dispose(): void {
    this.relight();
    this.removeParticles();
  }

  private wanted(deltaSeconds: number): Weather | null {
    if (this.choice === "auto") return weatherForMood(this.director.step(this.mood, deltaSeconds));
    this.director.reset();
    return this.choice === "off" ? null : this.choice;
  }

  private tintLights(look: Look, amount: number): void {
    if (this.lit.length === 0) this.findLights();
    for (const { light, color, intensity } of this.lit) {
      const tint = look.lights[light.userData.role as LightRole];
      light.color.copy(color).lerp(this.target.set(tint.color), amount);
      light.intensity = intensity * (1 + (tint.gain - 1) * amount);
    }
  }

  private findLights(): void {
    this.scene.traverse((object) => {
      const light = object as THREE.Light;
      if (light.isLight && light.userData.role) this.lit.push({ light, color: light.color.clone(), intensity: light.intensity });
    });
  }

  private drawParticles(kind: Weather, amount: number, deltaSeconds: number, clock: number, camera: THREE.Camera): void {
    if (this.drawn?.field.kind !== kind) this.removeParticles();
    this.drawn ??= this.createParticles(kind);
    const { field, points, colors, tint } = this.drawn;
    this.quality.sample(deltaSeconds);
    stepField(field, deltaSeconds, clock);
    for (let index = 0; index < field.count; index += 1) {
      const glow = field.glow[index]!;
      colors[index * 3] = tint.r * glow;
      colors[index * 3 + 1] = tint.g * glow;
      colors[index * 3 + 2] = tint.b * glow;
    }
    points.geometry.getAttribute("position").needsUpdate = true;
    points.geometry.getAttribute("color").needsUpdate = true;
    points.geometry.setDrawRange(0, particleCount(kind, this.quality.scale));
    points.material.opacity = LOOKS[kind].opacity * amount;
    points.rotation.y = Math.atan2(camera.position.x, camera.position.z);
  }

  private createParticles(kind: Weather): Drawn {
    const look = LOOKS[kind];
    const field = createField(kind, PARTICLE_LIMITS[kind]);
    const colors = new Float32Array(field.count * 3);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(field.positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    const material = new THREE.PointsMaterial({
      size: look.size, map: shapeTexture(look.shape), vertexColors: true, transparent: true, depthWrite: false, blending: look.blending, fog: false,
    });
    const points = new THREE.Points(geometry, material);
    points.name = "scenery";
    points.visible = !this.hidden;
    points.frustumCulled = false;
    this.scene.add(points);
    return { field, points, colors, tint: new THREE.Color(look.color) };
  }

  private removeParticles(): void {
    if (!this.drawn) return;
    const { points } = this.drawn;
    this.scene.remove(points);
    points.geometry.dispose();
    points.material.map?.dispose();
    points.material.dispose();
    this.drawn = null;
  }
}
