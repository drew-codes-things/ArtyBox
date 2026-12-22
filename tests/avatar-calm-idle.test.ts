import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { Avatar } from "../src/avatar";
import { REACTION_SECONDS } from "../src/reactions";
import { adoptFake } from "./helpers/fake-vrm";

const STEP = 0.05;
const IDLE_SECONDS = 4;

function idleClip(): THREE.AnimationClip {
  return new THREE.AnimationClip("idle", IDLE_SECONDS, [new THREE.NumberKeyframeTrack(".visible", [0, IDLE_SECONDS], [1, 1])]);
}

const calmIdles: Record<string, (avatar: Avatar) => boolean> = {
  "the manifest idle": (avatar) => {
    (avatar as unknown as { clips: Map<string, THREE.AnimationClip> }).clips.set("idle", idleClip());
    return avatar.playClip("idle", true);
  },
  "a calm starter idle": (avatar) => {
    avatar.addUserClip("starter", idleClip());
    return avatar.playUserClip("starter", { loop: true, calm: true, holdsStill: false });
  },
};

function run(avatar: Avatar, seconds: number): void {
  for (let elapsed = 0; elapsed < seconds; elapsed += STEP) avatar.update(STEP);
}

describe.each(Object.entries(calmIdles))("over %s", (_name, play) => {
  function idling() {
    const avatar = new Avatar({ reducedMotion: true });
    const fake = adoptFake(avatar);
    expect(play(avatar)).toBe(true);
    run(avatar, 1);
    return { avatar, ...fake };
  }

  it("ends a gesture made in code after its own length, so a touch is answered", () => {
    const { avatar } = idling();
    expect(avatar.triggerGesture("check")).toBe(true);
    expect(avatar.react("head", null)).toBeNull();
    run(avatar, 60);
    expect(avatar.react("head", null)).toBe("all");
  });

  it("moves the body for a touch and puts it back afterwards", () => {
    const { avatar, bone } = idling();
    const arm = bone("rightUpperArm").quaternion.toArray();
    expect(avatar.react("arm", "right")).toBe("all");
    run(avatar, REACTION_SECONDS / 2);
    expect(bone("rightUpperArm").quaternion.toArray()).not.toEqual(arm);
    run(avatar, REACTION_SECONDS);
    expect(bone("rightUpperArm").quaternion.toArray()).toEqual(arm);
  });

  it("leaves the body alone while it is held for the app", () => {
    const { avatar, bone } = idling();
    avatar.bodyHeld = true;
    const arm = bone("rightUpperArm").quaternion.toArray();
    expect(avatar.react("arm", "right")).toBe("face");
    run(avatar, REACTION_SECONDS / 2);
    expect(bone("rightUpperArm").quaternion.toArray()).toEqual(arm);
  });
});

describe("a clip that takes the body during a touch", () => {
  it("is not bent by the touch", () => {
    const avatar = new Avatar({ reducedMotion: true });
    const { bone } = adoptFake(avatar);
    run(avatar, 1);
    avatar.react("arm", "right");
    run(avatar, REACTION_SECONDS / 4);
    avatar.addUserClip("dance", idleClip());
    avatar.playUserClip("dance");
    run(avatar, REACTION_SECONDS / 3);
    const arm = bone("rightUpperArm").quaternion.toArray();
    run(avatar, REACTION_SECONDS / 4);
    expect(bone("rightUpperArm").quaternion.toArray()).toEqual(arm);
  });
});
