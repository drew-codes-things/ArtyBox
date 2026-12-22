import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, type VRMHumanBoneName } from "@pixiv/three-vrm";
import { createVRMAnimationClip } from "@pixiv/three-vrm-animation";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Avatar, type GestureName } from "../src/avatar";
import { STARTER_CLIPS } from "../src/starterpack";
import { installProgressEvent } from "./helpers/addon-rig";
import { CHARACTERS, PUBLIC_DIR, loadAnimation, type CharacterName } from "./helpers/motion-rig";

const FRAME = 1 / 60;
const LARGEST_STEP_DEGREES = 10;
const TEST_TIMEOUT_MS = 180_000;

beforeAll(() => {
  installProgressEvent();
  vi.stubGlobal("self", globalThis);
  vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1, close: () => undefined }));
  vi.spyOn(Math, "random").mockReturnValue(0.5);
});

afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

interface Stage {
  avatar: Avatar;
  largest: number;
  worst: string;
  label: string;
  run(seconds: number): void;
  play(id: string): void;
  pose(): THREE.Quaternion[];
}

async function stage(character: CharacterName, reducedMotion = false): Promise<Stage> {
  const avatar = new Avatar({ reducedMotion });
  const bytes = new Uint8Array(readFileSync(join(PUBLIC_DIR, "avatars", `${character}.vrm`)));
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  (avatar as unknown as { loader: { loadAsync: () => Promise<unknown> } }).loader.loadAsync = () => new Promise((resolve, reject) => loader.parse(bytes.buffer as ArrayBuffer, "", resolve, reject));
  await avatar.loadFromUrl("model.vrm");
  for (const clip of STARTER_CLIPS) avatar.addUserClip(clip.id, createVRMAnimationClip(await loadAnimation(join(PUBLIC_DIR, clip.file.path)), avatar.vrm!));
  const humanoid = avatar.vrm!.humanoid;
  const names = Object.keys(humanoid.humanBones) as VRMHumanBoneName[];
  const nodes = names.map((name) => humanoid.getNormalizedBoneNode(name)!);
  const shown = nodes.map((node) => node.quaternion.clone());
  const result: Stage = {
    avatar,
    largest: 0,
    worst: "",
    label: "",
    pose: () => nodes.map((node) => node.quaternion.clone()),
    run(seconds) {
      for (let frame = 0; frame < Math.round(seconds / FRAME); frame += 1) {
        avatar.update(FRAME);
        nodes.forEach((node, index) => {
          const step = THREE.MathUtils.radToDeg(shown[index].angleTo(node.quaternion));
          shown[index].copy(node.quaternion);
          if (step <= result.largest) return;
          result.largest = step;
          result.worst = `${names[index]} ${result.label}`;
        });
      }
    },
    play(id) {
      const clip = STARTER_CLIPS.find((entry) => entry.id === `starter:${id}`)!;
      result.label = id;
      expect(avatar.playUserClip(clip.id, clip.playback)).toBe(true);
    },
  };
  result.run(1);
  result.largest = 0;
  return result;
}

const IDS = STARTER_CLIPS.map((clip) => clip.id.slice("starter:".length));
const ONE_SHOTS = STARTER_CLIPS.filter((clip) => !clip.playback.loop);
const GESTURES: GestureName[] = ["wave", "tilt", "check", "bounce"];

function widestDegrees(a: THREE.Quaternion[], b: THREE.Quaternion[]): number {
  return THREE.MathUtils.radToDeg(Math.max(...a.map((value, index) => value.angleTo(b[index]))));
}

describe.each(CHARACTERS)("clip changes on the %s character", (character) => {
  it(
    "never step more than 10 degrees when clips start and stop",
    async () => {
      const set = await stage(character);
      for (const id of IDS) {
        set.play(id);
        set.run(1.3);
        set.avatar.stopClips();
        set.run(0.6);
      }
      expect(set.largest, set.worst).toBeLessThan(LARGEST_STEP_DEGREES);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "never step more than 10 degrees when one clip follows another, even mid-fade",
    async () => {
      const set = await stage(character);
      for (const [index, hold] of [1.7, 0.1, 0.9].entries()) {
        for (const id of [...IDS.slice(index), ...IDS.slice(0, index)]) {
          set.play(id);
          set.run(hold);
        }
      }
      set.play("stretch");
      set.run(2);
      set.avatar.stopClips();
      set.run(0.1);
      set.play("dance-step");
      set.run(1);
      expect(set.largest, set.worst).toBeLessThan(LARGEST_STEP_DEGREES);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "never step more than 10 degrees when a clip ends by itself, and rest afterwards",
    async () => {
      const set = await stage(character);
      for (const clip of ONE_SHOTS) {
        const resting = set.pose();
        set.play(clip.id.slice("starter:".length));
        set.run(7);
        expect(widestDegrees(set.pose(), resting), clip.id).toBeLessThan(5);
      }
      expect(set.largest, set.worst).toBeLessThan(LARGEST_STEP_DEGREES);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "never step more than 10 degrees with automatic gestures over a calm idle",
    async () => {
      for (const name of GESTURES) {
        const set = await stage(character);
        set.play("idle-shift");
        set.run(1);
        expect(set.avatar.triggerGesture(name)).toBe(true);
        set.run(3);
        expect(set.largest, `${name} ${set.worst}`).toBeLessThan(LARGEST_STEP_DEGREES);
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "cut straight to idle under reduced motion",
    async () => {
      const set = await stage(character, true);
      const resting = set.pose();
      set.play("dance-twist");
      set.run(0.5);
      expect(widestDegrees(set.pose(), resting)).toBeGreaterThan(20);
      set.avatar.stopClips();
      set.run(FRAME);
      expect(widestDegrees(set.pose(), resting)).toBeLessThan(2);
    },
    TEST_TIMEOUT_MS,
  );
});
