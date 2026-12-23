import * as THREE from "three";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { applyLights, sampleLights } from "../src/mirror/lights";
import { parseScene } from "../src/mirror/message";
import { applyPose, samplePose } from "../src/mirror/pose";
import { DEFAULT_SETTINGS } from "../src/mirror/settings";
import { Room } from "../src/room";
import { addAvatarLights } from "../src/scenes/kit";
import { MOTION_BONES } from "../src/speechmotion";
import { installProgressEvent, makeRig, placeholderVrm } from "./helpers/addon-rig";
import { installFakeDom } from "./helpers/fake-dom";

const renders = vi.hoisted(() => ({ count: 0 }));

vi.mock("../src/renderedframe", () => import("./helpers/fake-frame"));

vi.mock("three", async (original) => ({
  ...(await original<typeof import("three")>()),
  WebGLRenderer: class {
    domElement = { style: {} };
    setPixelRatio(): void {}
    setClearColor(): void {}
    setSize(): void {}
    dispose(): void {}
    render(): void {
      renders.count += 1;
    }
  },
}));

beforeAll(installProgressEvent);

const RIM = { color: 0x102030, intensity: 0.3, position: [0, 0, 0] as [number, number, number] };

describe("mirroring the room", () => {
  it("copies colour, strength and direction of the avatar lights", () => {
    const room = new THREE.Scene();
    addAvatarLights(room, { color: 0xff8a4a, intensity: 0.5, position: [0, 0.5, -1.6] });
    const output = new THREE.Scene();
    addAvatarLights(output, RIM);
    const lights = sampleLights(room);
    expect(Object.keys(lights).sort()).toEqual(["fill", "key", "rim"]);
    applyLights(output, lights);
    expect(sampleLights(output)).toEqual(lights);
  });

  it("accepts sampled lights and refuses damaged ones", () => {
    const room = new THREE.Scene();
    addAvatarLights(room, RIM);
    const message = { v: 1, visible: true, model: "m-1", rules: null, items: [], bones: {}, hips: [0, 0, 0], expressions: {}, waving: false, caption: "", settings: DEFAULT_SETTINGS };
    const lights = sampleLights(room);
    expect(parseScene({ ...message, lights })).toMatchObject({ lights });
    for (const bad of [null, [], { rim: 1 }, { rim: { ...lights.rim, intensity: -1 } }, { rim: { ...lights.rim, color: [1, 2] } }]) {
      expect(parseScene({ ...message, lights: bad })).toBeNull();
    }
  });

  it("changes the light for the mood while hidden without drawing", () => {
    const dom = installFakeDom();
    Object.assign(dom.window, { devicePixelRatio: 1 });
    try {
      const room = new Room({} as HTMLCanvasElement, false, "starry");
      const before = sampleLights(room.scene);
      room.setScenery("rain");
      for (let frame = 0; frame < 60; frame += 1) room.render(0.05, false);
      expect(sampleLights(room.scene).rim).not.toEqual(before.rim);
      expect(renders.count).toBe(0);
      expect(room.scene.children.filter((child) => child.name === "scenery")).toEqual([]);
      room.render(0.05);
      expect(renders.count).toBe(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("carries every bone that moves with speech, not only the hips", async () => {
    const load = async () => {
      const { avatar } = makeRig();
      await avatar.loadFromFile(new File([(await placeholderVrm()) as Uint8Array<ArrayBuffer>], "pal.vrm"));
      return avatar;
    };
    const main = await load();
    const output = await load();
    main.setState("speaking");
    const still = samplePose(main.vrm!, false);
    const moved = new Set<string>();
    let pose = still;
    for (let frame = 0; frame < 600; frame += 1) {
      main.setSpeech(frame % 20 < 5 ? 0.9 : 0.1, "Yes, really! No? Sure.".repeat(1 + Math.floor(frame / 60)));
      main.update(1 / 30);
      pose = samplePose(main.vrm!, false);
      for (const bone of MOTION_BONES) if (String(pose.bones[bone]) !== String(still.bones[bone])) moved.add(bone);
    }
    const present = MOTION_BONES.filter((bone) => still.bones[bone]);
    expect([...moved].sort()).toEqual([...present].sort());
    applyPose(output.vrm!, pose);
    expect(samplePose(output.vrm!, false).bones).toEqual(pose.bones);
  });
});
