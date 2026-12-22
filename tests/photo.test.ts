import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { capturePose, parseBackdrop, parsePhotoExpression, parsePhotoPose, photoFace, photoFileName, restorePose } from "../src/photo";
import { BackgroundHost } from "../src/backgrounds";

describe("pose restore", () => {
  it("puts every bone back exactly", () => {
    const hips = new THREE.Object3D();
    hips.position.set(0, 0.9, 0);
    hips.rotation.set(0.1, 0.2, 0.3);
    const head = new THREE.Object3D();
    head.rotation.set(-0.4, 0, 0.05);
    const before = [hips, head].map((node) => ({ q: node.quaternion.toArray(), p: node.position.toArray() }));
    const snapshot = capturePose([hips, head]);
    hips.position.set(1, 1, 1);
    hips.rotation.set(1, 1, 1);
    head.rotation.set(0, 1, 0);
    restorePose(snapshot);
    expect([hips, head].map((node) => ({ q: node.quaternion.toArray(), p: node.position.toArray() }))).toEqual(before);
  });
});

describe("photo choices", () => {
  it("falls back to the current look and the scene for unknown values", () => {
    expect(parsePhotoPose("nonsense")).toBe("current");
    expect(parsePhotoPose("wave")).toBe("wave");
    expect(parsePhotoExpression("nonsense")).toBe("current");
    expect(parsePhotoExpression("happy")).toBe("happy");
    expect(parseBackdrop("nonsense")).toBe("scene");
    expect(parseBackdrop("clear")).toBe("clear");
  });

  it("shows nothing but the chosen face", () => {
    expect(photoFace("neutral")).toEqual({ happy: 0, sad: 0, surprised: 0 });
    expect(photoFace("sad")).toEqual({ happy: 0, sad: 0.8, surprised: 0 });
  });

  it("names the file from the local time", () => {
    expect(photoFileName(new Date(2026, 11, 21, 9, 5, 3))).toBe("artybox-photo-20261221-090503.png");
  });
});

describe("hiding the scene for a photo", () => {
  function host() {
    const scene = new THREE.Scene();
    const group = new THREE.Group();
    const prop = new THREE.Mesh();
    const alreadyHidden = new THREE.Mesh();
    alreadyHidden.visible = false;
    const light = new THREE.AmbientLight();
    group.add(prop, alreadyHidden, light);
    const background = new BackgroundHost(scene, [{ id: "starry", label: "Starry", build: () => ({ group, clearColor: 1, fog: { color: 0, near: 1, far: 20 }, update: () => undefined }) }]);
    background.select("starry");
    return { scene, background, group, prop, alreadyHidden, light };
  }

  it("starts over when the background is switched while hidden", () => {
    const { background, group, prop } = host();
    background.setSceneryHidden(true);
    background.select("starry");
    expect(prop.visible).toBe(true);
    background.setSceneryHidden(true);
    expect(group.children.filter((child) => child === prop && child.visible)).toEqual([]);
  });

  it("keeps the lights on the character and restores exactly what was showing", () => {
    const { scene, background, prop, alreadyHidden, light } = host();
    const fog = scene.fog;
    background.setSceneryHidden(true);
    background.setSceneryHidden(true);
    expect([prop.visible, alreadyHidden.visible, light.visible, scene.fog]).toEqual([false, false, true, null]);
    background.setSceneryHidden(false);
    expect([prop.visible, alreadyHidden.visible, light.visible]).toEqual([true, false, true]);
    expect(scene.fog).toBe(fog);
  });
});

describe("hiding scenery when there is none", () => {
  it("does nothing before a background is chosen", () => {
    const background = new BackgroundHost(new THREE.Scene(), []);
    expect(() => background.setSceneryHidden(true)).not.toThrow();
    expect(() => background.setSceneryHidden(false)).not.toThrow();
  });
});
