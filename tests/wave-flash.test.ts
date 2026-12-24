import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { Avatar } from "../src/avatar";
import { waveArm, waveRaise } from "../src/wave";

const SAMPLES = 2000;
const MAX_TURNS_IN_A_WAVE = 4;
const SHORTEST_RAISE = 0.25;

describe("a wave stays slow enough not to flash", () => {
  it("turns the forearm back no more than four times", () => {
    const angles = Array.from({ length: SAMPLES + 1 }, (_, sample) => waveArm(sample / SAMPLES).lower.z);
    const slopes = angles.slice(1).map((angle, index) => Math.sign(angle - angles[index]!)).filter((slope) => slope !== 0);
    const turns = slopes.filter((slope, index) => index > 0 && slope !== slopes[index - 1]).length;
    expect(turns).toBeLessThanOrEqual(MAX_TURNS_IN_A_WAVE);
  });

  it("takes at least a quarter of the wave to raise the arm and another to lower it", () => {
    const isUpAt = Array.from({ length: SAMPLES + 1 }, (_, sample) => waveRaise(sample / SAMPLES) === 1);
    expect(isUpAt.indexOf(true) / SAMPLES).toBeGreaterThanOrEqual(SHORTEST_RAISE);
    expect(1 - isUpAt.lastIndexOf(true) / SAMPLES).toBeGreaterThanOrEqual(SHORTEST_RAISE);
  });
});

describe("an animation that is already playing", () => {
  it("is not snapped back to its start by playing it again", () => {
    const avatar = new Avatar({ reducedMotion: false });
    const root = new THREE.Group();
    const mixer = new THREE.AnimationMixer(root);
    const vrm = { humanoid: { getNormalizedBoneNode: () => null }, update: () => undefined };
    Object.assign(avatar, { mixer, vrm });
    const clip = new THREE.AnimationClip("wave", 2, [new THREE.NumberKeyframeTrack(".position[x]", [0, 2], [0, 1])]);
    avatar.addUserClip("wave", clip);
    expect(avatar.playUserClip("wave")).toBe(true);
    mixer.update(1);
    expect(avatar.playUserClip("wave")).toBe(true);
    expect(mixer.clipAction(clip).time).toBe(1);
    avatar.update(1.5, 2.5);
    expect(avatar.playUserClip("wave")).toBe(true);
    expect(mixer.clipAction(clip).time).toBe(0);
  });
});
