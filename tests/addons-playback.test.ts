import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { Avatar, type GestureName } from "../src/avatar";

interface AvatarInternals {
  vrm: object | null;
  mixer: { clipAction: (clip: THREE.AnimationClip) => FakeAction; stopAllAction: () => void; update: () => void } | null;
}

interface FakeAction {
  reset: () => void;
  setLoop: () => void;
  crossFadeFrom: () => void;
  play: () => void;
  isRunning: () => boolean;
  clampWhenFinished: boolean;
}

function fakeAction(): FakeAction {
  return { reset: vi.fn(), setLoop: vi.fn(), crossFadeFrom: vi.fn(), play: vi.fn(), isRunning: () => true, clampWhenFinished: false };
}

function avatarWithUserClips(ids: string[]): { avatar: Avatar; clipAction: ReturnType<typeof vi.fn> } {
  const avatar = new Avatar({ reducedMotion: false });
  const internals = avatar as unknown as AvatarInternals;
  const clipAction = vi.fn(() => fakeAction());
  internals.vrm = { scene: new THREE.Group() };
  internals.mixer = { clipAction, stopAllAction: vi.fn(), update: vi.fn() };
  for (const id of ids) avatar.addUserClip(id, new THREE.AnimationClip(id, 1, []));
  return { avatar, clipAction };
}

const GESTURES: GestureName[] = ["wave", "tilt", "bounce", "check"];

describe("add-on animations", () => {
  it("are never used by Arty's automatic gestures, even when an add-on animation shares a gesture name", () => {
    const { avatar, clipAction } = avatarWithUserClips(GESTURES);
    for (const gesture of GESTURES) {
      const fresh = avatarWithUserClips(GESTURES);
      expect(fresh.avatar.triggerGesture(gesture)).toBe(true);
      expect(fresh.clipAction).not.toHaveBeenCalled();
    }
    expect(avatar.hasClip("wave")).toBe(false);
    expect(clipAction).not.toHaveBeenCalled();
  });

  it("play only when the user picks one", () => {
    const { avatar, clipAction } = avatarWithUserClips(["dance"]);
    expect(clipAction).not.toHaveBeenCalled();
    expect(avatar.playUserClip("dance")).toBe(true);
    expect(clipAction).toHaveBeenCalledTimes(1);
  });

  it("do not play for an unknown id or without a loaded character", () => {
    const { avatar } = avatarWithUserClips(["dance"]);
    expect(avatar.playUserClip("missing")).toBe(false);
    const empty = new Avatar({ reducedMotion: false });
    empty.addUserClip("dance", new THREE.AnimationClip("dance", 1, []));
    expect(empty.playUserClip("dance")).toBe(false);
  });
});
