import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OutfitChange } from "../src/addons/change";
import { Avatar, CLIP_SPACING_S } from "../src/avatar";
import { veilShade } from "../src/changecover";
import { EXAMPLE_MOVES } from "../src/moves/examples";
import { fittedTo } from "../src/moves/player";
import { ROOM_FADE_SECONDS } from "../src/roomfade";
import { exampleFile, installProgressEvent, makeRig, placeholderVrm } from "./helpers/addon-rig";

const FRAME = 1 / 60;
const CLIP_ID = "wave";
const LONG_CLIP_ID = "long-wave";
const LONG_CLIP_SECONDS = 9;
const BOW = EXAMPLE_MOVES[4];
const COVER_NAMES = ["change-veil", "change-glitter"];

function changeOf(fields: Partial<OutfitChange>): OutfitChange {
  return { animationId: null, move: null, seconds: 2, swapAt: 0.5, cover: "none", ...fields };
}

async function dressed(): Promise<Avatar> {
  const { avatar } = makeRig();
  await avatar.loadFromFile(new File([(await placeholderVrm()) as BlobPart], "pal.vrm"));
  await avatar.loadUserClip(CLIP_ID, await exampleFile("Animations/wave.vrma").blob());
  run(avatar, 1);
  return avatar;
}

function longWave(avatar: Avatar): THREE.AnimationClip {
  const wave = avatar["userClips"].get(CLIP_ID)!.clone();
  const clip = Object.assign(wave, { uuid: LONG_CLIP_ID, duration: LONG_CLIP_SECONDS });
  avatar.addUserClip(LONG_CLIP_ID, clip);
  return clip;
}

function run(avatar: Avatar, seconds: number, each: () => void = () => undefined): void {
  for (let frame = 0; frame < Math.round(seconds / FRAME); frame += 1) {
    avatar.update(FRAME);
    each();
  }
}

function hips(avatar: Avatar): THREE.Object3D {
  return avatar.vrm!.humanoid.getNormalizedBoneNode("hips")!;
}

function facing(avatar: Avatar): number {
  return new THREE.Vector3(0, 0, 1).applyQuaternion(hips(avatar).quaternion).z;
}

function armTurn(avatar: Avatar, from: THREE.Quaternion): number {
  return avatar.vrm!.humanoid.getNormalizedBoneNode("rightUpperArm")!.quaternion.angleTo(from);
}

function armNow(avatar: Avatar): THREE.Quaternion {
  return avatar.vrm!.humanoid.getNormalizedBoneNode("rightUpperArm")!.quaternion.clone();
}

function covers(avatar: Avatar): string[] {
  return COVER_NAMES.filter((name) => avatar.root.getObjectByName(name));
}

beforeEach(() => {
  installProgressEvent();
  vi.stubGlobal("self", globalThis);
  vi.spyOn(Math, "random").mockReturnValue(0.5);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a change on the character", () => {
  it.each([
    ["an animation", { animationId: CLIP_ID }],
    ["a move from words", { move: BOW }],
  ])("plays %s, swaps in the middle and comes back to rest", async (_what, motion) => {
    const avatar = await dressed();
    const swap = vi.fn();
    const rest = armNow(avatar);
    expect(avatar.playChange(changeOf(motion), swap)).toBe(true);
    let farthest = 0;
    run(avatar, 0.95, () => (farthest = Math.max(farthest, armTurn(avatar, rest))));
    expect(swap).not.toHaveBeenCalled();
    run(avatar, 0.1);
    expect(swap).toHaveBeenCalledTimes(1);
    expect(farthest).toBeGreaterThan(0.3);
    run(avatar, 3);
    expect([avatar.isChanging, avatar.isGesturing(), swap.mock.calls.length]).toEqual([false, false, 1]);
    expect(armTurn(avatar, rest)).toBeLessThan(0.1);
  });

  it.each([1, 4])("fits the animation to a length of %s s", async (seconds) => {
    const avatar = await dressed();
    avatar.playChange(changeOf({ animationId: CLIP_ID, seconds }), vi.fn());
    run(avatar, seconds - 0.1);
    expect(avatar.isGesturing()).toBe(true);
    run(avatar, 0.2);
    expect(avatar.isGesturing()).toBe(false);
  });

  it("plays the animation at its own pace again afterwards", async () => {
    const avatar = await dressed();
    avatar.playChange(changeOf({ animationId: CLIP_ID, seconds: 10 }), vi.fn());
    avatar.finishChange();
    avatar.playUserClip(CLIP_ID);
    run(avatar, 5);
    expect(avatar.isGesturing()).toBe(false);
  });

  it("goes back to the animation it interrupted", async () => {
    const avatar = await dressed();
    avatar.addUserClip("sway", Object.assign(avatar["userClips"].get(CLIP_ID)!.clone(), { uuid: "sway" }));
    avatar.playUserClip("sway", { loop: true, holdsStill: false, calm: false });
    const swayed = avatar["activeAction"]!.getClip();
    run(avatar, CLIP_SPACING_S + 0.1);
    avatar.playChange(changeOf({ animationId: CLIP_ID }), vi.fn());
    expect(avatar["activeAction"]!.getClip()).not.toBe(swayed);
    run(avatar, 2.1);
    expect(avatar["activeAction"]!.getClip()).toBe(swayed);
    run(avatar, CLIP_SPACING_S + 0.1);
    avatar.playChange(changeOf({ animationId: CLIP_ID }), vi.fn());
    avatar.finishChange();
    expect(avatar["activeAction"]!.getClip()).toBe(swayed);
  });

  it("changes without its motion right after another moving animation began", async () => {
    const avatar = await dressed();
    avatar.addUserClip("sway", Object.assign(avatar["userClips"].get(CLIP_ID)!.clone(), { uuid: "sway" }));
    avatar.playUserClip("sway", { loop: true, holdsStill: false, calm: false });
    const swayed = avatar["activeAction"]!.getClip();
    const swap = vi.fn();
    avatar.playChange(changeOf({ animationId: CLIP_ID, cover: "none" }), swap);
    expect(swap).toHaveBeenCalledOnce();
    expect(avatar["activeAction"]!.getClip()).toBe(swayed);
  });

  it("keeps an animation the viewer chose waiting when a change ends early", async () => {
    const avatar = await dressed();
    avatar.playChange(changeOf({ animationId: CLIP_ID }), vi.fn());
    const chosen = Object.assign(avatar["userClips"].get(CLIP_ID)!.clone(), { uuid: "chosen" });
    avatar["waitingClip"] = { clip: chosen, loop: true };
    avatar.finishChange();
    expect(avatar["waitingClip"]?.clip).toBe(chosen);
    run(avatar, CLIP_SPACING_S + 0.1);
    expect(avatar["activeAction"]!.getClip()).toBe(chosen);
  });

  it.each([
    ["at its own pace", 1, 0.2],
    ["faster, while the pick waits for its turn", 0.5, 0.2],
    ["faster, after the pick started it anew", 0.5, CLIP_SPACING_S + 0.1],
  ])("lets an animation that the viewer chose go on when speech ends a change that plays it %s", async (_how, lengths, pickedAfter) => {
    const avatar = await dressed();
    const long = longWave(avatar);
    avatar.playChange(changeOf({ animationId: LONG_CLIP_ID, seconds: long.duration * lengths }), vi.fn());
    run(avatar, pickedAfter);
    avatar.playUserClip(LONG_CLIP_ID);
    avatar.setState("speaking");
    expect(avatar.isChanging).toBe(false);
    run(avatar, CLIP_SPACING_S + 0.1, () => expect(avatar["activeAction"]?.getClip()).toBe(long));
    expect(avatar["activeAction"]!.timeScale).toBe(1);
  });

  it("starts an animation at its own pace when the viewer chooses it while a change plays it faster", async () => {
    const avatar = await dressed();
    const long = longWave(avatar);
    avatar.playChange(changeOf({ animationId: LONG_CLIP_ID, seconds: long.duration / 2 }), vi.fn());
    run(avatar, CLIP_SPACING_S + 0.1);
    avatar.playUserClip(LONG_CLIP_ID);
    expect([avatar["activeAction"]!.timeScale, avatar["activeAction"]!.time]).toEqual([1, 0]);
  });

  it.each([1, 4])("ends the animation of a change of %s s on the last frame that still shows it", async (seconds) => {
    const avatar = await dressed();
    const { duration } = avatar["userClips"].get(CLIP_ID)!;
    avatar.playChange(changeOf({ animationId: CLIP_ID, seconds }), vi.fn());
    let shownUntil = 0;
    run(avatar, seconds + 0.5, () => {
      const action = avatar["activeAction"];
      if (!action) return;
      expect(action.isRunning()).toBe(true);
      shownUntil = action.time;
    });
    const step = (FRAME * duration) / seconds;
    expect(duration - shownUntil).toBeGreaterThan(0);
    expect(duration - shownUntil).toBeLessThanOrEqual(step + 1e-6);
  });

  it("turns the body once around, back to the viewer at the swap", async () => {
    const avatar = await dressed();
    const atSwap: number[] = [];
    avatar.playChange(changeOf({ cover: "turn" }), () => atSwap.push(1));
    run(avatar, 1);
    expect(facing(avatar)).toBeLessThan(-0.95);
    run(avatar, 1.2);
    expect(atSwap).toEqual([1]);
    expect(facing(avatar)).toBeGreaterThan(0.95);
  });

  it("does not add the turn twice when an animation starts during it", async () => {
    const avatar = await dressed();
    avatar.playChange(changeOf({ cover: "turn", seconds: 4 }), vi.fn());
    run(avatar, 1.99);
    const before = facing(avatar);
    avatar.playUserClip(CLIP_ID);
    avatar.update(0);
    expect(facing(avatar)).toBeCloseTo(before, 1);
  });

  it("draws the cover only while it is needed", async () => {
    const avatar = await dressed();
    avatar.playChange(changeOf({ cover: "sparkle" }), vi.fn());
    run(avatar, 1);
    expect(covers(avatar)).toEqual(COVER_NAMES);
    run(avatar, 1.3);
    expect(covers(avatar)).toEqual([]);
    avatar.playChange(changeOf({ cover: "fade" }), vi.fn());
    run(avatar, 1);
    expect(covers(avatar)).toEqual(["change-veil"]);
  });

  it("frees the picture of the veil and the shape of the glitter", async () => {
    const avatar = await dressed();
    avatar.playChange(changeOf({ cover: "sparkle" }), vi.fn());
    run(avatar, 1);
    const [veil, glitter] = COVER_NAMES.map((name) => avatar.root.getObjectByName(name)!) as [THREE.Sprite, THREE.Points];
    const freed: string[] = [];
    veil.material.map!.addEventListener("dispose", () => freed.push("picture"));
    glitter.geometry.addEventListener("dispose", () => freed.push("shape"));
    run(avatar, 1.3);
    expect(freed).toEqual(["picture", "shape"]);
  });

  it("takes the cover away with the character", async () => {
    const avatar = await dressed();
    avatar.playChange(changeOf({ cover: "sparkle" }), vi.fn());
    run(avatar, 1);
    expect(covers(avatar)).toEqual(COVER_NAMES);
    await avatar.loadFromFile(new File([(await placeholderVrm()) as BlobPart], "next.vrm"));
    expect(covers(avatar)).toEqual([]);
    avatar.update(FRAME);
    expect(covers(avatar)).toEqual([]);
  });

  it("covers the whole body", async () => {
    const avatar = await dressed();
    avatar.playChange(changeOf({ cover: "fade" }), vi.fn());
    run(avatar, 1);
    const veil = avatar.root.getObjectByName("change-veil")!;
    const body = new THREE.Box3().setFromObject(avatar.vrm!.scene);
    expect(veil.position.y + veil.scale.y / 2).toBeGreaterThan(body.max.y);
    expect(veil.position.y - veil.scale.y / 2).toBeLessThan(body.min.y);
    expect(veil.renderOrder).toBeGreaterThan(50);
    const size = body.getSize(new THREE.Vector3());
    const [headUp, feetDown] = [body.max.y, body.min.y].map((height) => (height - veil.position.y) / (veil.scale.y / 2));
    const shoulder = size.y / 7 / (veil.scale.x / 2);
    for (const [across, up] of [[0, headUp], [0, feetDown], [shoulder, headUp / 2], [shoulder, feetDown]]) expect(veilShade(across, up)).toBeGreaterThan(0.9);
    expect(veilShade(1, 1)).toBe(0);
  });
});

describe("a change that cannot play", () => {
  const FULL = changeOf({ animationId: CLIP_ID, cover: "sparkle" });
  const refusals: [string, (avatar: Avatar) => void, OutfitChange | null][] = [
    ["with reduced motion", (avatar) => (avatar.reducedMotion = true), FULL],
    ["while the character speaks", (avatar) => avatar.setState("speaking"), FULL],
    ["while the page does not show it", (avatar) => (avatar.isShown = () => false), FULL],
    ["while the body is held", (avatar) => (avatar.bodyHeld = true), FULL],
    ["in a photo", (avatar) => avatar.holdForPhoto({ pose: "current", expression: "current" }), FULL],
    ["without a change", () => undefined, null],
    ["with nothing in it", () => undefined, changeOf({})],
    ["when its animation is not loaded", () => undefined, changeOf({ animationId: "gone" })],
  ];
  it.each(refusals)("swaps at once %s", async (_when, prepare, change) => {
    const avatar = await dressed();
    prepare(avatar);
    const swap = vi.fn();
    expect(avatar.playChange(change, swap)).toBe(false);
    expect([swap.mock.calls.length, avatar.isChanging]).toEqual([1, false]);
    run(avatar, 0.5, () => expect(covers(avatar)).toEqual([]));
    expect(avatar.isGesturing()).toBe(false);
  });

  it("still plays its cover when the animation is missing", async () => {
    const avatar = await dressed();
    const swap = vi.fn();
    expect(avatar.playChange(changeOf({ animationId: "gone", cover: "fade" }), swap)).toBe(true);
    run(avatar, 1.1);
    expect(swap).toHaveBeenCalledTimes(1);
  });
});

describe("a change that is interrupted before the swap", () => {
  const interruptions: [string, (avatar: Avatar) => void][] = [
    ["speech", (avatar) => avatar.setState("speaking")],
    ["Stop", (avatar) => avatar.stopMove()],
    ["a hidden tab", (avatar) => avatar.finishChange()],
    ["a photo", (avatar) => avatar.holdForPhoto({ pose: "current", expression: "current" })],
    ["another character", (avatar) => avatar.dispose()],
    ["another change", (avatar) => void avatar.playChange(null, () => undefined)],
  ];
  it.each(interruptions)("by %s swaps at once and only once", async (_by, interrupt) => {
    for (const motion of [{ animationId: CLIP_ID }, { move: BOW }]) {
      const avatar = await dressed();
      const swap = vi.fn();
      avatar.playChange(changeOf({ ...motion, cover: "turn" }), swap);
      run(avatar, 0.5);
      expect(swap).not.toHaveBeenCalled();
      interrupt(avatar);
      expect([swap.mock.calls.length, avatar.isChanging]).toEqual([1, false]);
      run(avatar, 3);
      expect(swap).toHaveBeenCalledTimes(1);
    }
  });

  it.each([
    ["reduced motion", (avatar: Avatar) => (avatar.reducedMotion = true)],
    ["a held body", (avatar: Avatar) => (avatar.bodyHeld = true)],
  ])("by %s swaps on the next frame", async (_by, interrupt) => {
    const avatar = await dressed();
    const swap = vi.fn();
    avatar.playChange(changeOf({ cover: "fade" }), swap);
    run(avatar, 0.5);
    interrupt(avatar);
    avatar.update(FRAME);
    expect(swap).toHaveBeenCalledTimes(1);
  });

  it("stands still at once when reduced motion is switched on", async () => {
    const avatar = await dressed();
    avatar.playChange(changeOf({ cover: "turn" }), vi.fn());
    run(avatar, 0.9);
    expect(facing(avatar)).toBeLessThan(0);
    avatar.reducedMotion = true;
    avatar.update(FRAME);
    expect(facing(avatar)).toBeGreaterThan(0.95);
    expect(covers(avatar)).toEqual([]);
  });

  it("lets go of the body", async () => {
    for (const motion of [{ animationId: CLIP_ID }, { move: BOW }]) {
      const avatar = await dressed();
      avatar.playChange(changeOf({ ...motion, seconds: 8 }), vi.fn());
      run(avatar, 1);
      avatar.setState("speaking");
      run(avatar, 1);
      expect(avatar.isGesturing()).toBe(false);
    }
  });

  it("leaves a move alone that started after the change was over", async () => {
    const avatar = await dressed();
    avatar.playChange(changeOf({ cover: "fade" }), vi.fn());
    run(avatar, 2.5);
    avatar.playMove(BOW);
    run(avatar, 0.5);
    avatar.setState("speaking");
    run(avatar, 1);
    expect(avatar.isGesturing()).toBe(true);
  });

  it("leaves a move alone that the change did not start", async () => {
    const avatar = await dressed();
    avatar.playMove(BOW);
    avatar.playChange(changeOf({ cover: "fade" }), vi.fn());
    run(avatar, 0.5);
    avatar.setState("speaking");
    run(avatar, 1);
    expect(avatar.isGesturing()).toBe(true);
  });

  it("leaves a move alone that took the place of its own", async () => {
    const avatar = await dressed();
    avatar.playChange(changeOf({ move: BOW, seconds: 8 }), vi.fn());
    run(avatar, 0.5);
    avatar.playUserClip(CLIP_ID);
    avatar.stopClips();
    expect(avatar.playMove(BOW)).toBe(true);
    run(avatar, 0.5);
    avatar.setState("speaking");
    run(avatar, 1);
    expect(avatar.isGesturing()).toBe(true);
  });

  it("measures the new outfit on an unturned body", async () => {
    const avatar = await dressed();
    const turns: number[] = [];
    avatar.playChange(changeOf({ cover: "turn" }), () => turns.push(facing(avatar)));
    run(avatar, 0.9);
    avatar.finishChange();
    expect(turns[0]).toBeGreaterThan(0.95);
  });
});

describe("a change in the room view", () => {
  async function inRoom(): Promise<Avatar> {
    const avatar = await dressed();
    avatar.inRoom = true;
    return avatar;
  }

  it.each([
    ["a turn", changeOf({ cover: "turn", seconds: 1, swapAt: 0.25 })],
    ["glitter", changeOf({ cover: "sparkle" })],
    ["an animation", changeOf({ animationId: CLIP_ID })],
    ["a move from words", changeOf({ move: BOW })],
    ["nothing", null],
  ])("is the same fade in place of %s", async (_what, change) => {
    const avatar = await inRoom();
    const seen = new Set<string>();
    const swap = vi.fn(() => expect(avatar.root.getObjectByName("change-veil")).toBeDefined());
    let leastFacing = 1;
    let isGesturing = false;
    expect(avatar.playChange(change, swap)).toBe(true);
    run(avatar, ROOM_FADE_SECONDS + 0.1, () => {
      for (const name of covers(avatar)) seen.add(name);
      leastFacing = Math.min(leastFacing, facing(avatar));
      isGesturing ||= avatar.isGesturing();
    });
    expect([swap.mock.calls.length, [...seen], isGesturing, covers(avatar)]).toEqual([1, ["change-veil"], false, []]);
    expect(leastFacing).toBeGreaterThan(0.9);
  });

  it.each([
    ["speech", (avatar: Avatar) => avatar.setState("speaking")],
    ["Stop", (avatar: Avatar) => avatar.stopMove()],
    ["another pick", (avatar: Avatar) => avatar.finishChange()],
    ["reduced motion", (avatar: Avatar) => void (avatar.reducedMotion = true)],
    ["a held body", (avatar: Avatar) => void (avatar.bodyHeld = true)],
  ])("is not hurried by %s", async (_by, interrupt) => {
    const avatar = await inRoom();
    const swap = vi.fn();
    avatar.playChange(null, swap);
    interrupt(avatar);
    run(avatar, ROOM_FADE_SECONDS / 2 - 0.1);
    expect([swap.mock.calls.length, avatar.isChanging]).toEqual([0, true]);
    run(avatar, 0.2);
    expect([swap.mock.calls.length, covers(avatar)]).toEqual([1, ["change-veil"]]);
  });

  it("is over at once, in the new outfit, when the room is left", async () => {
    const avatar = await inRoom();
    const swap = vi.fn();
    avatar.playChange(null, swap);
    run(avatar, 0.5);
    avatar.inRoom = false;
    expect([swap.mock.calls.length, avatar.isChanging, covers(avatar)]).toEqual([1, false, []]);
    const next = vi.fn();
    avatar.playChange(null, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("is a dark veil, so that it does not light up", async () => {
    const avatar = await inRoom();
    avatar.playChange(null, vi.fn());
    run(avatar, ROOM_FADE_SECONDS / 2);
    const { r, g, b } = (avatar.root.getObjectByName("change-veil") as THREE.Sprite).material.color;
    expect(0.2126 * r + 0.7152 * g + 0.0722 * b).toBeLessThan(0.1);
  });

  it("is over at once, in the new outfit, when photo mode is opened", async () => {
    const avatar = await inRoom();
    const swap = vi.fn();
    avatar.playChange(null, swap);
    run(avatar, 0.5);
    avatar.holdForPhoto({ pose: "current", expression: "current" });
    expect([swap.mock.calls.length, avatar.isChanging, covers(avatar)]).toEqual([1, false, []]);
  });

  it("leaves the room without a veil when the change throws", async () => {
    const avatar = await inRoom();
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const last = vi.fn();
    avatar.playChange(null, () => {
      throw new Error("the outfit is broken");
    });
    avatar.playChange(null, last);
    run(avatar, 0.5);
    expect(covers(avatar)).toEqual(["change-veil"]);
    expect(() => (avatar.inRoom = false)).not.toThrow();
    expect([last.mock.calls.length, avatar.inRoom, avatar.isChanging, covers(avatar)]).toEqual([1, false, false, []]);
    expect(said).toHaveBeenCalledWith("A change of clothes failed: the outfit is broken");
  });

  it("ends the turn of the page when the room is entered", async () => {
    const avatar = await dressed();
    const swap = vi.fn();
    avatar.playChange(changeOf({ cover: "turn" }), swap);
    run(avatar, 0.7);
    avatar.inRoom = true;
    run(avatar, FRAME);
    expect([swap.mock.calls.length, avatar.isChanging]).toEqual([1, false]);
    expect(facing(avatar)).toBeGreaterThan(0.9);
  });

  it("is made at once on a character that goes away", async () => {
    const avatar = await inRoom();
    const swap = vi.fn();
    avatar.playChange(null, swap);
    avatar.dispose();
    expect([swap.mock.calls.length, avatar.isChanging]).toEqual([1, false]);
  });
});

describe("the size of the veil", () => {
  const SIT_STAND = join(import.meta.dirname, "..", "public", "animations", "sit-stand.vrma");
  const SEATED_AFTER = 2.5;
  const SMALL = 0.5;
  const TALL = 1.4;
  const LARGEST_VEIL_IN_BODIES = 2;
  const sizes = [0.5, 1, 2].flatMap((scale) => [SMALL, TALL].flatMap((build) => (["standing", "sitting"] as const).map((pose) => ({ scale, build, pose }))));

  async function placedInRoom(scale: number, build: number): Promise<Avatar> {
    const { avatar } = makeRig();
    await avatar.loadFromFile(new File([(await placeholderVrm()) as BlobPart], "pal.vrm"));
    avatar.vrm!.scene.scale.setScalar(build);
    avatar.applyVisibilityRules(null);
    const anchor = new THREE.Group();
    anchor.position.set(1, -0.4, -2);
    anchor.scale.setScalar(scale);
    anchor.add(avatar.root);
    avatar.inRoom = true;
    run(avatar, 0.5);
    return avatar;
  }

  function shadeAt(veil: THREE.Object3D, point: THREE.Vector3): number {
    const from = veil.getWorldPosition(new THREE.Vector3());
    const size = veil.getWorldScale(new THREE.Vector3());
    return veilShade((point.x - from.x) / (size.x / 2), (point.y - from.y) / (size.y / 2));
  }

  function expectCovered(avatar: Avatar): void {
    avatar.root.parent!.updateMatrixWorld(true);
    const veil = avatar.root.getObjectByName("change-veil")!;
    const body = new THREE.Box3().setFromObject(avatar.vrm!.scene);
    const middle = avatar.bonePoint("head")!;
    const crown = middle.clone().setY(body.max.y);
    const feet = middle.clone().setY(body.min.y);
    for (const point of [crown, feet, avatar.bonePoint("leftUpperArm")!, avatar.bonePoint("rightUpperArm")!]) expect(shadeAt(veil, point)).toBeGreaterThan(0.9);
  }

  it.each(sizes)("covers head, shoulders and feet at scale $scale, build $build, $pose", async ({ scale, build, pose }) => {
    const avatar = await placedInRoom(scale, build);
    const standing = avatar.bodyHeight();
    const headStanding = avatar.headHeight();
    if (pose === "sitting") {
      await avatar.loadUserClip("sit", new Blob([readFileSync(SIT_STAND)]));
      avatar.playUserClip("sit");
      run(avatar, SEATED_AFTER);
      expect(headStanding - avatar.headHeight()).toBeGreaterThan(0.1 * standing);
    }
    const swap = vi.fn(() => expectCovered(avatar));
    avatar.playChange(null, swap);
    run(avatar, ROOM_FADE_SECONDS / 2 + 0.1);
    expect(swap).toHaveBeenCalledTimes(1);
    expectCovered(avatar);
    const veil = avatar.root.getObjectByName("change-veil")!;
    expect(veil.getWorldScale(new THREE.Vector3()).y).toBeLessThan(LARGEST_VEIL_IN_BODIES * standing);
  });

  it.each([0.5, 2])("follows the character when it is made %s times as large during the fade", async (scale) => {
    const avatar = await placedInRoom(1, TALL);
    avatar.playChange(null, vi.fn());
    run(avatar, 0.5);
    avatar.root.parent!.scale.setScalar(scale);
    run(avatar, 0.6);
    expectCovered(avatar);
  });

  it("stays the same from the first to the last frame of a fade", async () => {
    const avatar = await placedInRoom(1, TALL);
    const heights = new Set<number>();
    avatar.playChange(null, () => {
      avatar.vrm!.scene.getObjectByName("Head")!.scale.setScalar(4);
      avatar.applyVisibilityRules(null);
    });
    run(avatar, ROOM_FADE_SECONDS, () => {
      const veil = avatar.root.getObjectByName("change-veil");
      if (veil) heights.add(veil.scale.y);
    });
    expect(heights.size).toBe(1);
  });
});

describe("a move fitted to a length", () => {
  it("leaves time to come back to rest and keeps its poses", () => {
    const fitted = fittedTo(BOW, 5);
    expect(fitted.steps.reduce((sum, step) => sum + step.seconds, 0)).toBeCloseTo(4.4);
    expect(fitted.steps.map(({ seconds: _seconds, ...pose }) => pose)).toEqual(BOW.steps.map(({ seconds: _seconds, ...pose }) => pose));
  });
});
