import { join } from "node:path";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { BUNDLED_ANIMATIONS } from "../build/bundled-animations";
import { easeFace } from "../src/expression";
import { sampleLights } from "../src/mirror/lights";
import { MAX_CAPTION_CHARS, type Pose, type StreamLights } from "../src/mirror/message";
import { samplePose } from "../src/mirror/pose";
import { LightSwings, isSpokenOn, movesLikeABody } from "../src/mirror/steps";
import { SceneryLayer } from "../src/scenery/layer";
import { addAvatarLights } from "../src/scenes/kit";
import { CHARACTERS, PUBLIC_DIR, loadAnimation, loadCharacter, playback } from "./helpers/motion-rig";

const FRAME = 1 / 30;
const still: Pose = { bones: { hips: [0, 0, 0, 1], leftHand: [0, 0, 0, 1] }, hips: [0, 0.8, 0], expressions: { aa: 0, happy: 0 }, waving: false };
const turned = (angle: number): [number, number, number, number] => [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)];

describe("a pose that moves like a body", () => {
  it.each(CHARACTERS)("covers every step of the starter animations on the %s character", async (name) => {
    const character = await loadCharacter(name);
    for (const { path } of BUNDLED_ANIMATIONS) {
      const player = playback(character, await loadAnimation(join(PUBLIC_DIR, path)));
      let before: Pose | null = null;
      for (let time = 0; time < player.clip.duration; time += FRAME) {
        player.seek(time);
        const pose = samplePose(character.vrm, false);
        if (before) expect(movesLikeABody(before, pose, FRAME), `${path} at ${time.toFixed(2)} s`).toBe(true);
        before = pose;
      }
      player.close();
    }
  });

  it.each([
    ["the hips", { hips: [0.2, 0.8, 0] }],
    ["the trunk", { bones: { hips: turned(1) } }],
    ["a hand", { bones: { leftHand: turned(2) } }],
    ["a joint not seen before", { bones: { head: turned(0) } }],
    ["the face", { expressions: { happy: 1 } }],
  ] as [string, Partial<Pose>][])("does not cover a jump of %s, however long the pause before it", (_name, change) => {
    expect(movesLikeABody(still, { ...still, ...change }, 60)).toBe(false);
  });

  const hipsMoved = (distance: number): Partial<Pose> => ({ hips: [distance, 0.8, 0] });
  const boneTurned = (name: string) => (angle: number): Partial<Pose> => ({ bones: { ...still.bones, [name]: turned(angle) } });
  const faceAt = (name: string) => (value: number): Partial<Pose> => ({ expressions: { ...still.expressions, [name]: value } });

  it.each([
    ["the hips", hipsMoved, 0.05],
    ["the trunk", boneTurned("hips"), 0.42],
    ["a limb", boneTurned("leftHand"), 1.2],
    ["the face", faceAt("happy"), 0.9],
  ] as [string, (amount: number) => Partial<Pose>, number][])("draws the line for %s at a tenth of a second's worth of movement", (_name, change, most) => {
    expect(movesLikeABody(still, { ...still, ...change(most * 0.98) }, 0.1)).toBe(true);
    expect(movesLikeABody(still, { ...still, ...change(most * 1.02) }, 0.1)).toBe(false);
  });

  it.each(["aa", "blink"])("draws the line for %s at twenty times its whole way a second", (name) => {
    expect(movesLikeABody(still, { ...still, ...faceAt(name)(0.98) }, 0.05)).toBe(true);
    expect(movesLikeABody(still, { ...still, ...faceAt(name)(0.7) }, 0.034)).toBe(false);
  });

  it.each([0.034, 0.05, 0.1])("covers a face that eases in at one picture every %f s", (seconds) => {
    let face: Record<string, number> = { happy: 0 };
    for (let step = 0; step < 10; step += 1) {
      const next = { happy: 0, ...easeFace(face, { happy: 1 }, seconds) };
      expect(movesLikeABody({ ...still, expressions: face }, { ...still, expressions: next }, seconds)).toBe(true);
      face = next;
    }
  });

  it("takes a rotation written with the opposite sign for the same one", () => {
    expect(movesLikeABody(still, { ...still, bones: { hips: [0, 0, 0, -1] } }, FRAME)).toBe(true);
  });
});

const key = (color: [number, number, number], intensity: number, position: [number, number, number] = [0, 0, 1]): StreamLights => ({ key: { color, intensity, position } });

describe("light that turns back", () => {
  const afterRising = (lights: StreamLights): LightSwings => {
    const swings = new LightSwings();
    swings.accept(lights);
    return swings;
  };

  it.each([
    ["a strong colour at a faint intensity", key([100, 100, 100], 0.019), key([100, 100, 100], 0)],
    ["a little over a tenth of the screen's brightness", key([0, 1, 1], 1), key([0, 1, 1], 0.55)],
    ["saturated red too dim to count as brightness", key([1, 0, 0], 1), key([1, 0, 0], 0.75)],
    ["the direction alone", key([1, 1, 1], 1), key([1, 1, 1], 1, [0, 0, -1])],
  ])("is seen in %s", (_name, bright, dark) => {
    expect(afterRising(bright).turnsBack(dark)).toBe(true);
  });

  it("is judged by what is seen, not by the numbers", () => {
    expect(afterRising(key([1, 1, 1], 1)).turnsBack(key([0.01, 0.01, 0.01], 100))).toBe(false);
    expect(afterRising(key([0, 1, 1], 1)).turnsBack(key([0, 1, 1], 0.7))).toBe(false);
  });

  it("is seen in the light from behind as well", () => {
    const rim = (intensity: number): StreamLights => ({ rim: { color: [1, 1, 1], intensity, position: [-1, 1, -1] } });
    expect(afterRising(rim(1)).turnsBack(rim(0))).toBe(true);
  });

  it("is measured from the brightest moment, however slowly it got there", () => {
    const swings = afterRising(key([1, 1, 1], 1));
    for (let intensity = 1.1; intensity <= 3; intensity += 0.1) expect(swings.turnsBack(key([1, 1, 1], intensity))).toBe(false);
    expect(swings.turnsBack(key([1, 1, 1], 2.5))).toBe(true);
  });

  it("is seen however small the steps are", () => {
    const swings = afterRising(key([1, 1, 1], 1));
    const isBack = Array.from({ length: 100 }, (_, step) => swings.turnsBack(key([1, 1, 1], 1 - step / 100)));
    expect(isBack.indexOf(true)).toBeGreaterThan(5);
    expect(isBack.indexOf(true)).toBeLessThan(30);
  });

  it.each(["rain", "petals", "snow", "fireflies"] as const)("is seen once while %s fades in", (weather) => {
    const scene = new THREE.Scene();
    addAvatarLights(scene, { color: 0x8fa8ff, intensity: 0.8, position: [-1, 1, -1] });
    const layer = new SceneryLayer(scene);
    layer.setChoice(weather);
    const swings = afterRising(sampleLights(scene));
    let turns = 0;
    for (let frame = 0; frame < 60; frame += 1) {
      layer.update(FRAME, frame * FRAME, true, new THREE.PerspectiveCamera());
      if (!swings.turnsBack(sampleLights(scene))) continue;
      swings.accept(sampleLights(scene));
      turns += 1;
    }
    expect(turns).toBeLessThanOrEqual(2);
  });
});

describe("a caption that is spoken on", () => {
  const long = Array.from({ length: 200 }, (_, index) => `word${index} `).join("");
  const tail = (end: number): string => long.slice(0, end).slice(-MAX_CAPTION_CHARS);

  it("grows by a few characters, also when a long reply loses its start", () => {
    expect(isSpokenOn("Hello", "Hello there")).toBe(true);
    expect(isSpokenOn(tail(900), tail(905))).toBe(true);
  });

  it("grows by twenty characters at a time at the most", () => {
    const next = (count: number): string => `Hello${"o".repeat(count)}`;
    expect([20, 21].map((count) => isSpokenOn("Hello", next(count)))).toEqual([true, false]);
    expect([20, 21].map((count) => isSpokenOn(tail(900), tail(900 + count)))).toEqual([true, false]);
  });

  it.each([
    ["", "Hello"],
    ["Hello", ""],
    ["Hello", "Bye"],
    ["Hello", "Hello, this is much more than anyone says at once"],
    [tail(900), tail(1200)],
  ])("is not a new one", (from, to) => {
    expect(isSpokenOn(from, to)).toBe(false);
  });
});
