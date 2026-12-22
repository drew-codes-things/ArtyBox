import { describe, expect, it } from "vitest";
import { Avatar } from "../src/avatar";
import { REACTION_SECONDS } from "../src/reactions";
import { adoptFake, runningClip } from "./helpers/fake-vrm";

const STEP = 0.05;

function loaded(options: { reducedMotion?: boolean } = {}) {
  const avatar = new Avatar({ reducedMotion: options.reducedMotion ?? true });
  const fake = adoptFake(avatar);
  return { avatar, ...fake };
}

function run(avatar: Avatar, seconds: number): void {
  for (let elapsed = 0; elapsed < seconds; elapsed += STEP) avatar.update(STEP);
}

describe("reacting to a touch", () => {
  it("moves and changes face when free, and takes one reaction at a time", () => {
    const { avatar } = loaded();
    expect(avatar.react("head", null)).toBe("all");
    expect(avatar.react("body", null)).toBeNull();
    run(avatar, REACTION_SECONDS + STEP);
    expect(avatar.react("body", null)).toBe("all");
  });

  it("does nothing without a character, in photo mode or during a gesture", () => {
    expect(new Avatar({ reducedMotion: true }).react("head", null)).toBeNull();
    const held = loaded().avatar;
    held.holdForPhoto({ pose: "current", expression: "current" });
    expect(held.react("head", null)).toBeNull();
    const busy = loaded().avatar;
    busy.triggerGesture("tilt");
    expect(busy.react("head", null)).toBeNull();
  });

  it("drops a running reaction when a photo starts", () => {
    const { avatar } = loaded();
    avatar.react("head", null);
    avatar.holdForPhoto({ pose: "current", expression: "current" });
    avatar.releasePhoto();
    expect(avatar.react("head", null)).toBe("all");
  });

  it("drops a running reaction when another character loads", () => {
    const { avatar } = loaded();
    avatar.react("head", null);
    adoptFake(avatar);
    expect(avatar.react("head", null)).toBe("all");
  });

  it("leaves the face to the speech while speaking", () => {
    const { avatar, weights } = loaded();
    avatar.setState("speaking");
    expect(avatar.react("head", null)).toBe("body");
    run(avatar, REACTION_SECONDS / 2);
    expect(weights.get("happy") ?? 0).toBe(0);
  });

  it("changes only the face while a clip holds the body", () => {
    const { avatar, bone, weights } = loaded();
    runningClip(avatar);
    const arm = bone("rightUpperArm").quaternion.toArray();
    expect(avatar.react("arm", "right")).toBe("face");
    run(avatar, REACTION_SECONDS / 2);
    expect(bone("rightUpperArm").quaternion.toArray()).toEqual(arm);
    expect(weights.get("surprised")).toBeGreaterThan(0);
  });

  it("refuses when a clip holds the body and speech holds the face", () => {
    const { avatar } = loaded();
    runningClip(avatar);
    avatar.setState("speaking");
    expect(avatar.react("arm", "right")).toBeNull();
  });

  it("actually lifts the arm when nothing else holds it", () => {
    const { avatar, bone } = loaded();
    run(avatar, 1);
    const arm = bone("rightUpperArm").quaternion.toArray();
    avatar.react("arm", "right");
    run(avatar, REACTION_SECONDS / 2);
    expect(bone("rightUpperArm").quaternion.toArray()).not.toEqual(arm);
  });
});
