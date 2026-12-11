import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { BACKGROUNDS, BackgroundHost, DEFAULT_BACKGROUND, applyBackground, failureNotice, parseBackground, type BackgroundEntry, type BackgroundId } from "../src/backgrounds";
import { avatarClearDistance, closeUpFraming, fullLengthDistance } from "../src/framing";
import { Ledger } from "../src/scenes/kit";

const SWITCH_CYCLES = 20;
const MIN_SCENES = 5;
const FRAME = { clock: 3.7, delta: 0.016, ambience: 0.4, reduced: false };
const TRIANGLE_BUDGET = 12000;
const DRAW_CALL_BUDGET = 20;
const WAVE_VERTEX_FLOOR = 300;
const FOV = 28;
const TALLEST_BODY = 2.0;
const NARROWEST_ASPECT = 390 / 844;
const ROOM_LIGHT_COUNT = 3;
const STARRY_RIM_INTENSITY = 0.8;
const OTHER_RIM_CEILING = 0.5;

type Disposable = THREE.BufferGeometry | THREE.Material | THREE.Texture | THREE.InstancedMesh;

const ids = BACKGROUNDS.map((entry) => entry.id);

function entryFor(id: BackgroundId): BackgroundEntry {
  return BACKGROUNDS.find((entry) => entry.id === id)!;
}

function resourcesOf(root: THREE.Object3D): Set<Disposable> {
  const found = new Set<Disposable>();
  root.traverse((object) => {
    const drawable = object as THREE.Mesh;
    if ((object as THREE.InstancedMesh).isInstancedMesh) found.add(object as THREE.InstancedMesh);
    if (drawable.geometry) found.add(drawable.geometry);
    const materials = Array.isArray(drawable.material) ? drawable.material : drawable.material ? [drawable.material] : [];
    for (const material of materials) {
      found.add(material);
      const map = (material as THREE.MeshBasicMaterial).map;
      if (map) found.add(map);
    }
  });
  return found;
}

function triangleCount(root: THREE.Object3D): number {
  let total = 0;
  root.traverse((object) => {
    const drawable = object as THREE.Mesh;
    if (!drawable.geometry) return;
    const geometry = drawable.geometry;
    const vertices = geometry.index ? geometry.index.count : geometry.getAttribute("position").count;
    const instances = (object as THREE.InstancedMesh).isInstancedMesh ? (object as THREE.InstancedMesh).count : 1;
    total += (vertices / 3) * instances;
  });
  return total;
}

function drawCallCount(root: THREE.Object3D): number {
  let total = 0;
  root.traverse((object) => {
    if ((object as THREE.Mesh).isMesh || (object as THREE.Points).isPoints || (object as THREE.Line).isLine) total += 1;
  });
  return total;
}

function lightsOf(root: THREE.Object3D): THREE.Light[] {
  const found: THREE.Light[] = [];
  root.traverse((object) => {
    if ((object as THREE.Light).isLight) found.push(object as THREE.Light);
  });
  return found;
}

function stillnessSnapshot(group: THREE.Group): string {
  group.updateMatrixWorld(true);
  const parts: number[] = [];
  group.traverse((object) => {
    parts.push(...object.matrixWorld.elements);
    if ((object as THREE.Light).isLight) parts.push((object as THREE.Light).intensity);
    const mesh = object as THREE.Mesh;
    if (mesh.geometry) parts.push(...Array.from(mesh.geometry.getAttribute("position").array.slice(0, 600)));
    if ((object as THREE.InstancedMesh).isInstancedMesh) parts.push(...Array.from((object as THREE.InstancedMesh).instanceMatrix.array.slice(0, 160)));
    const material = mesh.material as THREE.PointsMaterial | undefined;
    if (material && "opacity" in material) parts.push(material.opacity);
  });
  return parts.join(",");
}

describe("background choices", () => {
  it("offers at least five scenes with unique ids and labels", () => {
    expect(BACKGROUNDS.length).toBeGreaterThanOrEqual(MIN_SCENES);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(BACKGROUNDS.map((entry) => entry.label)).size).toBe(BACKGROUNDS.length);
  });

  it("keeps the starry sky as the default", () => {
    expect(DEFAULT_BACKGROUND).toBe("starry");
    expect(parseBackground(null)).toBe("starry");
  });

  it("falls back to the default for an unknown stored value", () => {
    expect(parseBackground("volcano")).toBe(DEFAULT_BACKGROUND);
    expect(parseBackground("")).toBe(DEFAULT_BACKGROUND);
  });

  it("accepts every offered id", () => {
    for (const id of ids) expect(parseBackground(id)).toBe(id);
  });
});

describe("each scene", () => {
  it.each(ids)("%s builds, tracks every resource it uses and stays cheap", (id) => {
    const ledger = new Ledger();
    const built = entryFor(id).build(ledger);
    for (const resource of resourcesOf(built.group)) expect(ledger.has(resource)).toBe(true);
    expect(triangleCount(built.group)).toBeLessThan(TRIANGLE_BUDGET);
    built.update(FRAME);
    ledger.disposeAll();
    expect(ledger.size).toBe(0);
  });

  it.each(ids)("%s stays within the draw call budget", (id) => {
    expect(drawCallCount(entryFor(id).build(new Ledger()).group)).toBeLessThanOrEqual(DRAW_CALL_BUDGET);
  });

  it.each(ids)("%s is still when reduced motion is set, objects included", (id) => {
    const built = entryFor(id).build(new Ledger());
    built.update({ ...FRAME, clock: 0, reduced: true });
    const first = stillnessSnapshot(built.group);
    built.update({ ...FRAME, clock: 41.3, reduced: true });
    expect(stillnessSnapshot(built.group)).toBe(first);
  });
});

describe("avatar lighting", () => {
  const withRole = (lights: THREE.Light[], role: string): THREE.Light[] => lights.filter((light) => light.userData.role === role);
  const lightsFor = (id: BackgroundId): THREE.Light[] => lightsOf(entryFor(id).build(new Ledger()).group);

  it.each(ids)("%s uses the neutral key and fill from the original starry rig", (id) => {
    const lights = lightsFor(id);
    const keys = withRole(lights, "key");
    const fills = withRole(lights, "fill");
    expect(keys).toHaveLength(1);
    expect(fills).toHaveLength(1);
    expect(keys[0]!.color.getHex()).toBe(0xffffff);
    expect(keys[0]!.intensity).toBe(1.6);
    expect(keys[0]!.position.toArray()).toEqual([0.6, 1.4, 1.6]);
    expect(fills[0]!.color.getHex()).toBe(0xffffff);
    expect(fills[0]!.intensity).toBe(1.1);
  });

  it("keeps the starry rim exactly as it was before backgrounds existed", () => {
    const [rim] = withRole(lightsFor("starry"), "rim");
    expect(rim!.color.getHex()).toBe(0x8fa8ff);
    expect(rim!.intensity).toBe(STARRY_RIM_INTENSITY);
    expect(rim!.position.toArray()).toEqual([-1, 1, -1]);
  });

  it.each(ids)("%s has one directional rim and the same three lights as every other scene (rims may differ in colour)", (id) => {
    const lights = lightsFor(id);
    expect(lights).toHaveLength(ROOM_LIGHT_COUNT);
    expect(lights.some((light) => (light as THREE.PointLight).isPointLight || (light as THREE.SpotLight).isSpotLight)).toBe(false);
    const rims = withRole(lights, "rim");
    expect(rims).toHaveLength(1);
    if (id !== "starry") expect(rims[0]!.intensity).toBeLessThanOrEqual(OTHER_RIM_CEILING);
  });
});

describe("fog", () => {
  const worstCameraDistance = Math.max(
    fullLengthDistance(TALLEST_BODY, FOV, NARROWEST_ASPECT),
    closeUpFraming(TALLEST_BODY * 0.9, TALLEST_BODY, FOV, NARROWEST_ASPECT).distance,
  );
  const FOG_MARGIN = 1.5;

  it("is present in every scene, so switching never changes the shader variant", () => {
    const scene = new THREE.Scene();
    const host = new BackgroundHost(scene);
    for (const id of ids) {
      host.select(id);
      expect(scene.fog).toBeInstanceOf(THREE.Fog);
    }
  });

  it("starts beyond the furthest camera, portrait full length of a tall model on a 390 wide phone", () => {
    const scene = new THREE.Scene();
    const host = new BackgroundHost(scene);
    host.setFogFloor(avatarClearDistance(TALLEST_BODY, FOV, NARROWEST_ASPECT, FOG_MARGIN));
    for (const id of ids) {
      host.select(id);
      const fog = scene.fog as THREE.Fog;
      expect(fog.near).toBeGreaterThan(worstCameraDistance);
      expect(fog.far).toBeGreaterThan(fog.near);
    }
  });

  it("clears with the host", () => {
    const scene = new THREE.Scene();
    const host = new BackgroundHost(scene);
    host.select("forest");
    host.dispose();
    expect(scene.fog).toBeNull();
  });
});

describe("animated scenes move when motion is allowed", () => {
  it("the chapel candles flicker", () => {
    const built = entryFor("chapel").build(new Ledger());
    const flameMatrices = (): number[] => {
      const found: number[] = [];
      built.group.traverse((object) => {
        if ((object as THREE.InstancedMesh).isInstancedMesh) found.push(...Array.from((object as THREE.InstancedMesh).instanceMatrix.array));
      });
      return found;
    };
    built.update({ ...FRAME, clock: 0.1 });
    const early = flameMatrices();
    built.update({ ...FRAME, clock: 0.37 });
    expect(flameMatrices()).not.toEqual(early);
  });

  it("the beach waves move", () => {
    const built = entryFor("beach").build(new Ledger());
    const water = built.group.children.find((child) => (child as THREE.Mesh).isMesh && (child as THREE.Mesh).geometry.getAttribute("position").count > WAVE_VERTEX_FLOOR) as THREE.Mesh;
    built.update({ ...FRAME, clock: 0 });
    const early = Array.from(water.geometry.getAttribute("position").array);
    built.update({ ...FRAME, clock: 2 });
    expect(Array.from(water.geometry.getAttribute("position").array)).not.toEqual(early);
  });

  it("the beach foam moves", () => {
    const built = entryFor("beach").build(new Ledger());
    const stillnessBefore = (): string => stillnessSnapshot(built.group);
    built.update({ ...FRAME, clock: 0 });
    const early = stillnessBefore();
    built.update({ ...FRAME, clock: 2.2 });
    expect(stillnessBefore()).not.toBe(early);
  });
});

describe("BackgroundHost", () => {
  it("shows exactly one scene group at a time", () => {
    const scene = new THREE.Scene();
    const host = new BackgroundHost(scene);
    for (const id of ids) {
      host.select(id);
      expect(scene.children).toHaveLength(1);
      expect(host.id).toBe(id);
    }
  });

  it("returns the clear colour of the selected scene", () => {
    const host = new BackgroundHost(new THREE.Scene());
    const colours = new Set(ids.map((id) => host.select(id)));
    expect(colours.size).toBeGreaterThan(1);
  });

  it("disposes everything it created over 20 switches, instanced meshes included", () => {
    const scene = new THREE.Scene();
    const host = new BackgroundHost(scene);
    const created = new Set<Disposable>();
    const disposed = new Set<Disposable>();
    const watch = (): void => {
      for (const resource of resourcesOf(scene)) {
        if (created.has(resource)) continue;
        created.add(resource);
        (resource as THREE.BufferGeometry).addEventListener("dispose", () => disposed.add(resource));
      }
    };
    for (let cycle = 0; cycle < SWITCH_CYCLES; cycle += 1) {
      host.select(ids[cycle % ids.length]!);
      watch();
    }
    expect([...created].some((resource) => (resource as THREE.InstancedMesh).isInstancedMesh)).toBe(true);
    host.dispose();
    expect(disposed.size).toBe(created.size);
    expect(host.ledger.size).toBe(0);
  });

  it("keeps the old scene, lights and fog when a new scene fails to build", () => {
    const scene = new THREE.Scene();
    const broken: BackgroundEntry = { id: "cosy", label: "Cosy room", build: () => { throw new Error("broken scene"); } };
    const host = new BackgroundHost(scene, [entryFor("starry"), broken]);
    host.select("starry");
    expect(() => host.select("cosy")).toThrow("broken scene");
    expect(host.id).toBe("starry");
    expect(lightsOf(scene)).toHaveLength(ROOM_LIGHT_COUNT);
    expect(scene.fog).toBeInstanceOf(THREE.Fog);
  });

  it("releases what a failed build had already created", () => {
    let disposedCount = 0;
    const broken: BackgroundEntry = {
      id: "cosy",
      label: "Cosy room",
      build: (ledger) => {
        ledger.track(new THREE.BoxGeometry(1, 1, 1)).addEventListener("dispose", () => { disposedCount += 1; });
        throw new Error("broken scene");
      },
    };
    const host = new BackgroundHost(new THREE.Scene(), [entryFor("starry"), broken]);
    expect(() => host.select("cosy")).toThrow("broken scene");
    expect(disposedCount).toBe(1);
  });

  it("applyBackground falls back to starry with the avatar lit and reports the failure", () => {
    const scene = new THREE.Scene();
    const broken: BackgroundEntry = { id: "cosy", label: "Cosy room", build: () => { throw new Error("broken scene"); } };
    const host = new BackgroundHost(scene, [entryFor("starry"), broken]);
    const applied = applyBackground(host, "cosy");
    expect(applied.id).toBe("starry");
    expect(applied.failure?.message).toBe("broken scene");
    expect(host.id).toBe("starry");
    expect(lightsOf(scene)).toHaveLength(ROOM_LIGHT_COUNT);
  });

  it("applyBackground reports no failure for a good scene", () => {
    const applied = applyBackground(new BackgroundHost(new THREE.Scene()), "chapel");
    expect(applied.id).toBe("chapel");
    expect(applied.failure).toBeNull();
  });

  it("does not run scene updates again while reduced motion keeps the scene still", () => {
    const host = new BackgroundHost(new THREE.Scene());
    host.select("chapel");
    const flames = (host as unknown as { current: { group: THREE.Group } }).current.group.children.find((child) => (child as THREE.InstancedMesh).isInstancedMesh && (child as THREE.InstancedMesh).count === 14 && child.type === "Mesh" && (child as THREE.Mesh).geometry.type === "ConeGeometry") as THREE.InstancedMesh;
    host.update({ ...FRAME, reduced: true });
    const version = flames.instanceMatrix.version;
    host.update({ ...FRAME, clock: 9, reduced: true });
    expect(flames.instanceMatrix.version).toBe(version);
    host.update({ ...FRAME, clock: 9.5, reduced: false });
    expect(flames.instanceMatrix.version).toBeGreaterThan(version);
  });

  it("keeps the previous scene's resources alive until the next frame has been drawn", () => {
    const scene = new THREE.Scene();
    const host = new BackgroundHost(scene);
    host.select("cosy");
    host.afterRender();
    const outgoing = [...resourcesOf(scene)];
    let disposedCount = 0;
    for (const resource of outgoing) (resource as THREE.BufferGeometry).addEventListener("dispose", () => { disposedCount += 1; });
    host.select("neon");
    expect(disposedCount).toBe(0);
    host.afterRender();
    expect(disposedCount).toBe(outgoing.length);
  });

  it("holds at most one queued scene when 30 switches happen with no frame drawn", () => {
    const host = new BackgroundHost(new THREE.Scene());
    for (let round = 0; round < 30; round += 1) {
      host.select(ids[round % ids.length]!);
      expect(host.queuedCount).toBeLessThanOrEqual(1);
    }
    expect(host.queuedCount).toBe(0);
  });

  it("frees an undrawn scene at once but queues a drawn one", () => {
    const scene = new THREE.Scene();
    const host = new BackgroundHost(scene);
    host.select("cosy");
    const undrawn = [...resourcesOf(scene)];
    let disposedCount = 0;
    for (const resource of undrawn) (resource as THREE.BufferGeometry).addEventListener("dispose", () => { disposedCount += 1; });
    host.select("neon");
    expect(disposedCount).toBe(undrawn.length);
    host.afterRender();
    host.select("forest");
    expect(host.queuedCount).toBe(1);
  });

  it("logs and reports it when the default scene also fails during the fallback", () => {
    const failing = (id: BackgroundId): BackgroundEntry => ({ id, label: id, build: () => { throw new Error(`${id} broke`); } });
    const host = new BackgroundHost(new THREE.Scene(), [entryFor("cosy"), failing("starry"), failing("forest")]);
    host.select("cosy");
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const applied = applyBackground(host, "forest");
    expect(applied.defaultAlsoFailed).toBe(true);
    expect(logged).toHaveBeenCalledTimes(2);
    expect(String(logged.mock.calls[1]![0])).toContain("Starry night");
    expect(String(logged.mock.calls[1]![0])).toContain("starry broke");
    expect(failureNotice("forest", applied.id, applied.defaultAlsoFailed)).toContain("default scene also failed");
    logged.mockRestore();
  });

  it("logs the requested scene's label, message and stack when it fails and the fallback works", () => {
    const broken: BackgroundEntry = { id: "neon", label: "Neon rooftop", build: () => { throw new Error("neon broke"); } };
    const host = new BackgroundHost(new THREE.Scene(), [entryFor("starry"), broken]);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    applyBackground(host, "neon");
    expect(logged).toHaveBeenCalledTimes(1);
    const message = String(logged.mock.calls[0]![0]);
    expect(message).toContain("Neon rooftop");
    expect(message).toContain("neon broke");
    expect(message).toMatch(/\n\s+at /);
    logged.mockRestore();
  });

  it("logs the requested scene when starry itself is the one that fails", () => {
    const failing: BackgroundEntry = { id: "starry", label: "Starry night", build: () => { throw new Error("starry broke"); } };
    const host = new BackgroundHost(new THREE.Scene(), [entryFor("cosy"), failing]);
    host.select("cosy");
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    applyBackground(host, "starry");
    expect(logged).toHaveBeenCalledTimes(1);
    expect(String(logged.mock.calls[0]![0])).toContain("Starry night");
    expect(String(logged.mock.calls[0]![0])).toContain("starry broke");
    logged.mockRestore();
  });

  it("frees the queued scene when two switches happen before a frame is drawn", () => {
    const scene = new THREE.Scene();
    const host = new BackgroundHost(scene);
    host.select("cosy");
    host.afterRender();
    const drawn = [...resourcesOf(scene)];
    let disposedCount = 0;
    for (const resource of drawn) (resource as THREE.BufferGeometry).addEventListener("dispose", () => { disposedCount += 1; });
    host.select("neon");
    expect(host.queuedCount).toBe(1);
    expect(disposedCount).toBe(0);
    host.select("forest");
    expect(host.queuedCount).toBe(0);
    expect(disposedCount).toBe(drawn.length);
  });

  it("does not claim the default also failed when only the requested scene failed", () => {
    const broken: BackgroundEntry = { id: "cosy", label: "Cosy room", build: () => { throw new Error("cosy broke"); } };
    const applied = applyBackground(new BackgroundHost(new THREE.Scene(), [entryFor("starry"), broken]), "cosy");
    expect(applied.defaultAlsoFailed).toBe(false);
    expect(failureNotice("cosy", applied.id, applied.defaultAlsoFailed)).not.toContain("also failed");
  });

  it("keeps the previous scene and the matching selection when even starry fails to build", () => {
    const scene = new THREE.Scene();
    const failing = (id: BackgroundId): BackgroundEntry => ({ id, label: id, build: () => { throw new Error(`${id} broke`); } });
    const host = new BackgroundHost(scene, [entryFor("cosy"), failing("starry"), failing("forest")]);
    host.select("cosy");
    const applied = applyBackground(host, "forest");
    expect(applied.id).toBe("cosy");
    expect(applied.failure?.message).toBe("forest broke");
    expect(host.id).toBe("cosy");
    expect(lightsOf(scene)).toHaveLength(ROOM_LIGHT_COUNT);
  });

  it("still throws when starry fails and nothing is on screen yet", () => {
    const failing: BackgroundEntry = { id: "starry", label: "Starry night", build: () => { throw new Error("starry broke"); } };
    expect(() => applyBackground(new BackgroundHost(new THREE.Scene(), [failing]), "starry")).toThrow("starry broke");
  });

  it("names backgrounds by label in the failure notice", () => {
    const notice = failureNotice("cosy", "starry");
    expect(notice).toContain("Cosy room");
    expect(notice).toContain("Starry night");
    expect(notice).not.toMatch(/\bcosy\b|\bstarry\b/);
  });
});

describe("fog and a tall model", () => {
  const MARGIN = 1.5;

  it("moves fog beyond the camera distance computed from the model's real height", () => {
    const scene = new THREE.Scene();
    const host = new BackgroundHost(scene);
    host.select("forest");
    const clearDistance = avatarClearDistance(2.6, FOV, NARROWEST_ASPECT, MARGIN);
    expect(clearDistance).toBeGreaterThan(fullLengthDistance(2.6, FOV, NARROWEST_ASPECT));
    host.setFogFloor(clearDistance);
    const fog = scene.fog as THREE.Fog;
    expect(fog.near).toBeGreaterThanOrEqual(clearDistance);
    expect(fog.far).toBeGreaterThan(fog.near);
  });

  it("keeps the fog floor when the scene changes", () => {
    const scene = new THREE.Scene();
    const host = new BackgroundHost(scene);
    host.setFogFloor(30);
    for (const id of ids) {
      host.select(id);
      expect((scene.fog as THREE.Fog).near).toBeGreaterThanOrEqual(30);
    }
  });

  it("never lets a short model pull the fog below the scene's own start", () => {
    const scene = new THREE.Scene();
    const host = new BackgroundHost(scene);
    host.select("forest");
    host.setFogFloor(2);
    expect((scene.fog as THREE.Fog).near).toBeGreaterThanOrEqual(12);
  });
});
