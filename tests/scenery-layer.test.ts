import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BACKGROUNDS, BackgroundHost } from "../src/backgrounds";
import { SCENERY_KEY, bindScenery, storedScenery } from "../src/scenery/control";
import { SceneryLayer } from "../src/scenery/layer";
import { PARTICLE_LIMITS, QUALITY_WINDOW_FRAMES } from "../src/scenery/particles";

const STEP = 0.05;
const SWITCHES = 100;

function setup() {
  const scene = new THREE.Scene();
  const host = new BackgroundHost(scene);
  host.select("starry");
  const layer = new SceneryLayer(scene);
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 1.4, 3);
  let clock = 0;
  const run = (seconds: number, reduced = false, delta = STEP): void => {
    for (let elapsed = 0; elapsed < seconds - 1e-9; elapsed += delta) {
      clock += delta;
      layer.update(delta, clock, reduced, camera);
    }
  };
  return { scene, host, layer, camera, run };
}

function particlesIn(scene: THREE.Scene): THREE.Points[] {
  return scene.children.filter((child): child is THREE.Points => child.name === "scenery");
}

function lights(scene: THREE.Scene): Record<string, { color: number; intensity: number }> {
  const found: Record<string, { color: number; intensity: number }> = {};
  scene.traverse((object) => {
    const light = object as THREE.Light;
    if (light.isLight) found[light.userData.role as string] = { color: light.color.getHex(), intensity: light.intensity };
  });
  return found;
}

describe("scenery layer", () => {
  it("adds nothing and touches no light while off, whatever the mood", () => {
    const { scene, layer, run } = setup();
    const before = lights(scene);
    const walked = vi.spyOn(scene, "traverse");
    layer.setMood("sad");
    run(10);
    expect(walked).not.toHaveBeenCalled();
    walked.mockRestore();
    expect(particlesIn(scene)).toHaveLength(0);
    expect(lights(scene)).toEqual(before);
  });

  it.each(["petals", "rain", "snow", "fireflies"] as const)("draws %s as one object within its limit and tints the lights", (kind) => {
    const { scene, layer, run } = setup();
    const before = lights(scene);
    layer.setChoice(kind);
    run(3);
    const [points, ...others] = particlesIn(scene);
    expect(others).toHaveLength(0);
    expect(points!.geometry.drawRange.count).toBe(PARTICLE_LIMITS[kind]);
    expect(lights(scene)).not.toEqual(before);
  });

  it("follows the mood when automatic and restores the lights exactly once calm", () => {
    const { scene, layer, run } = setup();
    const before = lights(scene);
    layer.setChoice("auto");
    run(1);
    expect(particlesIn(scene)).toHaveLength(0);
    layer.setMood("sad");
    run(8);
    expect(particlesIn(scene)).toHaveLength(1);
    expect(lights(scene).rim).not.toEqual(before.rim);
    layer.setMood("neutral");
    run(12);
    expect(particlesIn(scene)).toHaveLength(0);
    expect(lights(scene)).toEqual(before);
  });

  it.each([["laughing", "petals"], ["worried", "rain"], ["curious", "fireflies"]] as const)("gives a %s reply the %s weather", (emotion, weather) => {
    const { scene, layer, run } = setup();
    layer.setChoice("auto");
    layer.setMood(emotion);
    run(3);
    expect(particlesIn(scene)[0]!.geometry.drawRange.count).toBe(PARTICLE_LIMITS[weather]);
  });

  it("keeps the character clearly lit in every scene and weather", () => {
    for (const entry of BACKGROUNDS) {
      for (const kind of ["petals", "rain", "snow", "fireflies"] as const) {
        const { scene, host, layer, run } = setup();
        host.select(entry.id);
        const before = lights(scene);
        layer.setChoice(kind);
        run(3);
        const after = lights(scene);
        for (const role of ["fill", "key"]) {
          expect(after[role]!.intensity).toBeGreaterThanOrEqual(before[role]!.intensity * 0.85);
          const color = new THREE.Color(after[role]!.color);
          expect(Math.min(color.r, color.g, color.b)).toBeGreaterThanOrEqual(0.5);
        }
      }
    }
  });

  it("changes light brightness gradually", () => {
    const { scene, layer, run } = setup();
    layer.setChoice("rain");
    let previous = lights(scene).key!.intensity;
    for (let frame = 0; frame < 60; frame += 1) {
      run(STEP);
      const next = lights(scene).key!.intensity;
      expect(Math.abs(next - previous)).toBeLessThan(0.03);
      previous = next;
    }
  });

  it("shows no particles with reduced motion, and removes them when it is turned on", () => {
    const { scene, layer, run } = setup();
    layer.setChoice("snow");
    run(3, true);
    expect(particlesIn(scene)).toHaveLength(0);
    run(1);
    expect(particlesIn(scene)).toHaveLength(1);
    run(STEP, true);
    expect(particlesIn(scene)).toHaveLength(0);
  });

  it("frees everything it made over a hundred switches", () => {
    const { scene, layer, run } = setup();
    const made = new Set<THREE.BufferGeometry | THREE.Material | THREE.Texture>();
    const freed = new Set<THREE.BufferGeometry | THREE.Material | THREE.Texture>();
    const watch = (): void => {
      for (const points of particlesIn(scene)) {
        const material = points.material as THREE.PointsMaterial;
        for (const resource of [points.geometry, material, material.map!]) {
          if (made.has(resource)) continue;
          made.add(resource);
          (resource as THREE.BufferGeometry).addEventListener("dispose", () => freed.add(resource));
        }
      }
    };
    const choices = ["rain", "snow", "off", "petals", "fireflies"] as const;
    for (let round = 0; round < SWITCHES; round += 1) {
      layer.setChoice(choices[round % choices.length]!);
      run(3);
      watch();
      expect(particlesIn(scene).length).toBeLessThanOrEqual(1);
    }
    layer.setChoice("off");
    run(3);
    expect(particlesIn(scene)).toHaveLength(0);
    expect(made.size).toBeGreaterThan(SWITCHES);
    expect(freed.size).toBe(made.size);
  });

  it("lights a new background from its own values after a switch", () => {
    const { scene, host, layer, run } = setup();
    layer.setChoice("rain");
    run(3);
    layer.relight();
    host.select("forest");
    const clean = lights(scene);
    run(3);
    expect(lights(scene).rim).not.toEqual(clean.rim);
    layer.setChoice("off");
    run(3);
    expect(lights(scene)).toEqual(clean);
  });

  it("draws fewer particles once frames run slow", () => {
    const { scene, layer, run } = setup();
    layer.setChoice("rain");
    run(QUALITY_WINDOW_FRAMES * 0.1, false, 0.1);
    run(0.5);
    expect(particlesIn(scene)[0]!.geometry.drawRange.count).toBe(PARTICLE_LIMITS.rain / 2);
  });

  it("keeps the particles behind the character as the view orbits", () => {
    const { scene, layer, camera, run } = setup();
    layer.setChoice("petals");
    camera.position.set(3, 1.4, 0);
    run(2);
    const points = particlesIn(scene)[0]!;
    const behind = new THREE.Vector3(0, 1, -1).applyEuler(points.rotation);
    expect(behind.x).toBeLessThan(-0.9);
  });

  it("cleans up on dispose", () => {
    const { scene, layer, run } = setup();
    const before = lights(scene);
    layer.setChoice("fireflies");
    run(3);
    layer.dispose();
    expect(particlesIn(scene)).toHaveLength(0);
    expect(lights(scene)).toEqual(before);
  });
});

describe("scenery setting", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is remembered and applied when chosen", () => {
    vi.stubGlobal("Option", class {
      constructor(readonly text: string, readonly value: string) {}
    });
    const saved = new Map<string, string>();
    const storage = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value) };
    const added: string[] = [];
    let changed = (): void => undefined;
    const select = {
      value: "",
      add: (option: { value: string }) => void added.push(option.value),
      addEventListener: (_type: string, listener: () => void) => {
        changed = listener;
      },
    };
    const applied: string[] = [];
    bindScenery(select as unknown as HTMLSelectElement, storage, (choice) => applied.push(choice));
    expect(added).toEqual(["off", "auto", "petals", "rain", "snow", "fireflies"]);
    expect(select.value).toBe("off");
    select.value = "snow";
    changed();
    expect(applied).toEqual(["snow"]);
    expect(saved.get(SCENERY_KEY)).toBe("snow");
    expect(storedScenery(storage)).toBe("snow");
  });
});
