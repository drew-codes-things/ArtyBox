import * as THREE from "three";
import type { VRM } from "@pixiv/three-vrm";
import { describe, expect, it, vi } from "vitest";
import { Avatar, type AvatarState } from "../src/avatar";
import { DIRECTOR_KEY, Direction, STILL_NOTICE, type DirectedStage } from "../src/direction";
import { initialOrbit, type OrbitState } from "../src/orbit";
import type { Figure } from "../src/shotframing";
import { IDLE_AFTER_SECONDS, USER_QUIET_SECONDS, type ShotName } from "../src/shots";
import { STEP_LENGTH, type Spot } from "../src/walk";

const FIGURE: Figure = { footY: 0, hipsY: 0.85, headY: 1.35, topY: 1.63, headHalfWidth: 0.13, bodyHeight: 1.6 };

function rig(saved: string | null = null, onChange: (direction: Direction) => void = () => {}) {
  const bones = new Map<string, THREE.Object3D>();
  const boneNode = (name: string) => {
    if (!bones.has(name)) bones.set(name, new THREE.Object3D());
    return bones.get(name)!;
  };
  const seen = {
    orbit: initialOrbit() as OrbitState,
    shot: null as ShotName | null,
    spot: { x: 0, z: 0 } as Spot,
    state: "listening" as AvatarState,
    reduced: false,
    inView: true,
    notices: [] as string[],
    stored: new Map<string, string>(saved === null ? [] : [[DIRECTOR_KEY, saved]]),
  };
  const stage: DirectedStage = {
    room: {
      orbitState: () => seen.orbit,
      setOrbit: (orbit) => (seen.orbit = orbit),
      setShot: vi.fn((shot: ShotName | null) => {
        seen.shot = shot;
      }),
      directedShot: () => seen.shot,
      setSubject: vi.fn(),
      setSpot: vi.fn((spot: Spot) => {
        seen.spot = spot;
      }),
      setTopInset: vi.fn(),
    },
    avatar: {
      root: new THREE.Group(),
      vrm: { scene: new THREE.Group(), humanoid: { getNormalizedBoneNode: boneNode } } as unknown as VRM,
      currentState: () => seen.state,
      needsWholeBody: () => false,
    },
  };
  const direction: Direction = new Direction({
    stage: () => stage,
    inView: () => seen.inView,
    reducedMotion: () => seen.reduced,
    hearing: () => false,
    topInset: () => 0.12,
    storage: { getItem: (key) => seen.stored.get(key) ?? null, setItem: (key, value) => void seen.stored.set(key, value) },
    notify: (message) => seen.notices.push(message),
    onChange: () => onChange(direction),
    measure: () => FIGURE,
  });
  const run = (seconds: number) => {
    for (let elapsed = 0; elapsed < seconds; elapsed += 0.1) direction.tick(0.1);
  };
  return { direction, stage, seen, run, boneNode };
}

describe("camera direction", () => {
  it("is off until asked for and does nothing per frame while off", () => {
    const { direction, stage, run } = rig();
    expect(direction.enabled).toBe(false);
    expect(direction.active).toBe(false);
    run(5);
    expect(stage.room.setShot).not.toHaveBeenCalled();
    expect(stage.room.setSpot).not.toHaveBeenCalled();
  });

  it("remembers the setting", () => {
    const first = rig();
    first.direction.setEnabled(true);
    expect(rig(first.seen.stored.get(DIRECTOR_KEY)!).direction.enabled).toBe(true);
    first.direction.setEnabled(false);
    expect(rig(first.seen.stored.get(DIRECTOR_KEY)!).direction.enabled).toBe(false);
    expect(first.seen.shot).toBeNull();
  });

  it("hands the person the view they were seeing and takes it back after a quiet spell", () => {
    const { direction, seen, run } = rig("1");
    seen.state = "speaking";
    run(1);
    expect(seen.shot).toBe("face");
    direction.cameraTouched();
    expect(seen.shot).toBeNull();
    expect(direction.paused).toBe(true);
    run(USER_QUIET_SECONDS + 1);
    expect(seen.shot).not.toBeNull();
    expect(direction.paused).toBe(false);
  });

  it("keeps the person's view at full length when they take over a full shot", () => {
    const { direction, seen, run } = rig("1");
    run(IDLE_AFTER_SECONDS + 5);
    expect(seen.shot).toBe("full");
    direction.grab(1);
    expect(seen.orbit.zoom).toBe(1);
  });

  it("stays away while a finger rests on the view", () => {
    const { direction, seen, run } = rig("1");
    direction.grab(7);
    run(USER_QUIET_SECONDS * 2);
    expect(seen.shot).toBeNull();
    direction.letGo(7);
    run(USER_QUIET_SECONDS + 1);
    expect(seen.shot).not.toBeNull();
  });

  it("switches between the person and the director with one press each", () => {
    const { direction, seen, run } = rig("1");
    run(1);
    direction.toggleHold();
    run(USER_QUIET_SECONDS * 2);
    expect(seen.shot).toBeNull();
    direction.toggleHold();
    run(0.1);
    expect(seen.shot).not.toBeNull();
  });
});

describe("the director button", () => {
  it("shows the pause again when the camera is moved after a press gave it back", () => {
    let pressed = true;
    const { direction } = rig("1", (changed) => (pressed = !changed.paused));
    direction.cameraTouched();
    direction.toggleHold();
    expect(pressed).toBe(true);
    direction.cameraTouched();
    expect(pressed).toBe(false);
  });
});

describe("moving the character", () => {
  it("does not carry on a walk under reduced motion that was switched on out of sight", () => {
    const { direction, stage, seen, run } = rig();
    direction.move("closer");
    run(0.5);
    seen.reduced = true;
    run(2);
    expect(stage.avatar.root.position.z).toBe(0);
  });
  it("cuts to full length to walk around but not for a single step", () => {
    const { direction, seen, run } = rig("1");
    run(1);
    direction.move("closer");
    run(2);
    expect(seen.shot).toBe("waist");
    direction.move("wander");
    run(3);
    expect(seen.shot).toBe("full");
  });

  it("steps closer on the bare command and settles with straight legs", () => {
    const { direction, stage, seen, run, boneNode } = rig();
    expect(direction.command("Step closer.")).toBe(true);
    run(0.3);
    expect(boneNode("leftUpperLeg").rotation.x).not.toBe(0);
    run(3);
    expect(stage.avatar.root.position.z).toBeCloseTo(STEP_LENGTH, 6);
    expect(seen.spot.z).toBeCloseTo(STEP_LENGTH, 6);
    expect(Math.abs(boneNode("leftUpperLeg").rotation.x)).toBe(0);
    expect(direction.active).toBe(false);
  });

  it("leaves any other message to the chat", () => {
    const { direction } = rig();
    expect(direction.command("could you step closer to an answer")).toBe(false);
    expect(direction.active).toBe(false);
  });

  it("does not move under reduced motion and says why", () => {
    const { direction, stage, seen, run } = rig();
    seen.reduced = true;
    expect(direction.move("closer")).toBe(true);
    run(2);
    expect(stage.avatar.root.position.z).toBe(0);
    expect(seen.notices).toEqual([STILL_NOTICE]);
  });

  it("goes straight home when reduced motion is switched on after a walk", () => {
    const { direction, stage, seen, run } = rig();
    direction.move("closer");
    run(3);
    seen.reduced = true;
    direction.motionChanged();
    expect(stage.avatar.root.position.z).toBe(0);
    expect(seen.spot).toEqual({ x: 0, z: 0 });
  });

  it("measures a character that finished loading out of view, and leaves commands to the chat there", () => {
    const { direction, stage, seen } = rig();
    seen.inView = false;
    direction.figureLoaded();
    expect(stage.room.setSubject).toHaveBeenCalledWith(FIGURE);
    expect(direction.command("step closer")).toBe(false);
  });

  it("puts a newly loaded character at home", () => {
    const { direction, stage, seen, run } = rig();
    direction.move("back");
    run(3);
    direction.figureLoaded();
    expect(stage.avatar.root.position.z).toBe(0);
    expect(seen.spot).toEqual({ x: 0, z: 0 });
    expect(stage.room.setSubject).toHaveBeenCalledWith(FIGURE);
  });
});

describe("gestures that need the whole body", () => {
  function avatarWithModel(): Avatar {
    const avatar = new Avatar({ reducedMotion: false });
    (avatar as unknown as { vrm: object }).vrm = {};
    return avatar;
  }

  it("counts a wave but not a head tilt", () => {
    const waving = avatarWithModel();
    waving.triggerGesture("wave");
    expect(waving.needsWholeBody()).toBe(true);
    const tilting = avatarWithModel();
    tilting.triggerGesture("tilt");
    expect(tilting.needsWholeBody()).toBe(false);
  });
});
