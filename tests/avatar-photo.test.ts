import { describe, expect, it } from "vitest";
import { Avatar } from "../src/avatar";
import { CLOSED_MOUTH } from "../src/visemes";
import { adoptFake } from "./helpers/fake-vrm";

const STEP = 0.05;

function loaded(options: { reducedMotion?: boolean } = {}) {
  const avatar = new Avatar({ reducedMotion: options.reducedMotion ?? true });
  const fake = adoptFake(avatar);
  return { avatar, ...fake };
}

function run(avatar: Avatar, seconds: number): void {
  for (let elapsed = 0; elapsed < seconds; elapsed += STEP) avatar.update(STEP);
}

describe("freezing for a photo", () => {
  it("is a new look for every choice and when it ends", () => {
    const { avatar } = loaded();
    const seen = [avatar.look];
    for (const change of [
      () => avatar.holdForPhoto({ pose: "wave", expression: "current" }),
      () => avatar.holdForPhoto({ pose: "wave", expression: "sad" }),
      () => avatar.releasePhoto(),
    ]) {
      change();
      seen.push(avatar.look);
    }
    expect(new Set(seen).size).toBe(4);
    avatar.releasePhoto();
    expect(avatar.look).toBe(seen.at(-1));
  });

  it("holds the bones, the face and the clock still", () => {
    const { avatar, bone, weights } = loaded({ reducedMotion: false });
    run(avatar, 1);
    avatar.holdForPhoto({ pose: "current", expression: "current" });
    const held = bone("chest").quaternion.toArray();
    const face = [...weights.entries()];
    avatar.setMouth({ ...CLOSED_MOUTH, aa: 1 });
    avatar.setFeeling({ emotion: "happy", strength: 1 });
    run(avatar, 1.3);
    expect(bone("chest").quaternion.toArray()).toEqual(held);
    expect([...weights.entries()].filter(([, value]) => value !== 0)).toEqual(face.filter(([, value]) => value !== 0));
  });

  it("does not report a wave while held", () => {
    const { avatar } = loaded({ reducedMotion: false });
    avatar.triggerGesture("wave");
    expect(avatar.isWaving()).toBe(true);
    avatar.holdForPhoto({ pose: "current", expression: "current" });
    expect(avatar.isWaving()).toBe(false);
  });

  it("puts the pose and the face back exactly", () => {
    const { avatar, bone, weights, vrm } = loaded();
    run(avatar, 1);
    weights.set("happy", 0.3);
    weights.set("aa", 0.6);
    const pose = bone("rightUpperArm").quaternion.toArray();
    avatar.holdForPhoto({ pose: "cheer", expression: "sad" });
    avatar.holdForPhoto({ pose: "wave", expression: "surprised" });
    expect(bone("rightUpperArm").quaternion.toArray()).not.toEqual(pose);
    vrm.update.mockClear();
    avatar.releasePhoto();
    expect(bone("rightUpperArm").quaternion.toArray()).toEqual(pose);
    expect([weights.get("happy"), weights.get("aa"), weights.get("sad"), weights.get("surprised")]).toEqual([0.3, 0.6, 0, 0]);
    expect(vrm.update).toHaveBeenCalledWith(0);
  });

  it("keeps the pose as it was, and returns to it after another pose", () => {
    const { avatar, bone } = loaded();
    run(avatar, 1);
    bone("head").rotation.z = 0.5;
    const pose = () => ["head", "rightUpperArm"].map((name) => bone(name).quaternion.toArray());
    const before = pose();
    avatar.holdForPhoto({ pose: "current", expression: "current" });
    expect(pose()).toEqual(before);
    avatar.holdForPhoto({ pose: "wave", expression: "current" });
    avatar.holdForPhoto({ pose: "current", expression: "current" });
    expect(pose()).toEqual(before);
  });

  it("releases quietly after the character was removed", () => {
    const { avatar } = loaded();
    avatar.holdForPhoto({ pose: "wave", expression: "happy" });
    avatar.dispose();
    expect(() => avatar.releasePhoto()).not.toThrow();
  });

  it("shows the chosen face alone and keeps the current one otherwise", () => {
    const { avatar, weights } = loaded();
    run(avatar, 0.5);
    weights.set("happy", 0.3);
    weights.set("aa", 0.6);
    avatar.holdForPhoto({ pose: "current", expression: "current" });
    expect([weights.get("happy"), weights.get("aa")]).toEqual([0.3, 0.6]);
    avatar.holdForPhoto({ pose: "current", expression: "sad" });
    expect([weights.get("sad"), weights.get("happy"), weights.get("aa")]).toEqual([0.8, 0, 0]);
    avatar.holdForPhoto({ pose: "current", expression: "neutral" });
    expect([weights.get("sad"), weights.get("happy")]).toEqual([0, 0]);
  });

  it("strikes each pose from the arms down", () => {
    const { avatar, bone } = loaded();
    run(avatar, 1);
    const moved = () => ["rightUpperArm", "leftUpperArm", "head"].map((name) => bone(name).quaternion.toArray().join());
    avatar.holdForPhoto({ pose: "relaxed", expression: "current" });
    const relaxed = moved();
    const raised = (pose: "wave" | "tilt" | "cheer") => {
      avatar.holdForPhoto({ pose, expression: "current" });
      return moved().map((value, index) => value !== relaxed[index]);
    };
    expect(raised("wave")).toEqual([true, false, false]);
    expect(raised("tilt")).toEqual([false, false, true]);
    expect(raised("cheer")).toEqual([true, true, false]);
  });

  it("survives being released or held with no character", () => {
    const avatar = new Avatar({ reducedMotion: true });
    avatar.holdForPhoto({ pose: "wave", expression: "happy" });
    expect(() => avatar.releasePhoto()).not.toThrow();
  });

  it("releases quietly when nothing was held", () => {
    const { avatar, vrm } = loaded();
    avatar.releasePhoto();
    expect(vrm.update).not.toHaveBeenCalled();
  });
});

describe("lip-sync while a photo pose holds", () => {
  const speaking = { aa: 0.8, ih: 0, ou: 0, ee: 0, oh: 0 };

  it("keeps the mouth of the frozen moment and follows the voice again afterwards", () => {
    const { avatar, weights } = loaded();
    avatar.setMouth(speaking);
    run(avatar, 0.5);
    avatar.holdForPhoto({ pose: "current", expression: "current" });
    avatar.setMouth({ aa: 0, ih: 0, ou: 0.6, ee: 0, oh: 0 });
    run(avatar, 0.5);
    expect([weights.get("aa"), weights.get("ou")]).toEqual([0.8, 0]);
    avatar.holdForPhoto({ pose: "current", expression: "neutral" });
    run(avatar, 0.5);
    expect([weights.get("aa"), weights.get("ou")]).toEqual([0, 0]);
    avatar.releasePhoto();
    run(avatar, 0.5);
    expect([weights.get("aa"), weights.get("ou")]).toEqual([0, 0.6]);
  });
});

describe("a character that loads in photo mode", () => {
  it("is held with its arms down, not in the model's rest pose", () => {
    const avatar = new Avatar({ reducedMotion: true });
    avatar.holdForPhoto({ pose: "current", expression: "current" });
    const { bone, vrm } = adoptFake(avatar);
    avatar.update(STEP);
    expect(Math.abs(bone("rightUpperArm").rotation.z)).toBeGreaterThan(1);
    expect(Math.abs(bone("leftUpperArm").rotation.z)).toBeGreaterThan(1);
    expect(vrm.springBoneManager.reset).toHaveBeenCalledTimes(1);
    avatar.releasePhoto();
    expect(Math.abs(bone("rightUpperArm").rotation.z)).toBeGreaterThan(1);
  });

  it("does not put the earlier character's pose on the new one", () => {
    const { avatar } = loaded();
    run(avatar, 0.5);
    avatar.holdForPhoto({ pose: "current", expression: "current" });
    const next = adoptFake(avatar);
    avatar.update(STEP);
    const arm = next.bone("rightUpperArm").quaternion.toArray();
    avatar.holdForPhoto({ pose: "wave", expression: "current" });
    avatar.holdForPhoto({ pose: "current", expression: "current" });
    expect(next.bone("rightUpperArm").quaternion.toArray()).toEqual(arm);
    avatar.releasePhoto();
    expect(Math.abs(next.bone("rightUpperArm").rotation.z)).toBeGreaterThan(1);
    expect(next.bone("hips").position.y).toBeCloseTo(0.9);
  });
});

describe("a pose struck while a clip has moved the whole body", () => {
  function moved() {
    const { avatar, bone, vrm } = loaded();
    run(avatar, 1);
    bone("hips").position.set(0.3, 0.4, -0.2);
    bone("leftHand").rotation.x = 1;
    const sent = () => [bone("hips").position.toArray(), bone("leftHand").quaternion.toArray()];
    vrm.springBoneManager.reset.mockClear();
    return { avatar, bone, vrm, sent };
  }

  it("starts from the model's rest, not from where the clip left it", () => {
    const { avatar, sent } = moved();
    const clip = sent();
    avatar.holdForPhoto({ pose: "relaxed", expression: "current" });
    expect(sent()).toEqual([[0, 0.9, 0], [0, 0, 0, 1]]);
    avatar.holdForPhoto({ pose: "current", expression: "current" });
    expect(sent()).toEqual(clip);
  });

  it("settles hair and cloth once for each new pose, not on every frame or face", () => {
    const { avatar, vrm } = moved();
    const settled = () => vrm.springBoneManager.reset.mock.calls.length;
    avatar.holdForPhoto({ pose: "current", expression: "current" });
    expect(settled()).toBe(0);
    avatar.holdForPhoto({ pose: "relaxed", expression: "current" });
    avatar.holdForPhoto({ pose: "relaxed", expression: "happy" });
    run(avatar, 1);
    expect(settled()).toBe(1);
    avatar.holdForPhoto({ pose: "current", expression: "happy" });
    expect(settled()).toBe(2);
  });

  it("keeps the rest height of the hips when a clip played before the first pose", () => {
    const { avatar, bone } = loaded();
    bone("hips").position.y = 0.4;
    avatar.holdForPhoto({ pose: "relaxed", expression: "current" });
    expect(bone("hips").position.y).toBe(0.9);
  });
});
