import * as THREE from "three";
import type { VRM } from "@pixiv/three-vrm";
import { describe, expect, it, vi } from "vitest";
import { Avatar, type AvatarState } from "../src/avatar";
import { DIRECTOR_KEY, Direction, FILM_NOTICE, STILL_NOTICE, type DirectedStage } from "../src/direction";
import { initialOrbit, type OrbitState } from "../src/orbit";
import type { Figure } from "../src/shotframing";
import { IDLE_AFTER_SECONDS, USER_QUIET_SECONDS, type ShotName } from "../src/shots";
import { STEP_LENGTH, type Spot } from "../src/walk";

const FIGURE: Figure = { footY: 0, hipsY: 0.85, headY: 1.35, topY: 1.63, headHalfWidth: 0.13, bodyHeight: 1.6 };

function rig(saved: string | null = null, onChange: (direction: Direction) => void = () => {}, random?: () => number) {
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
    hearing: false,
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
      bodyHeld: false,
    },
  };
  const direction: Direction = new Direction({
    stage: () => stage,
    inView: () => seen.inView,
    reducedMotion: () => seen.reduced,
    hearing: () => seen.hearing,
    topInset: () => 0.12,
    storage: { getItem: (key) => seen.stored.get(key) ?? null, setItem: (key, value) => void seen.stored.set(key, value) },
    notify: (message) => seen.notices.push(message),
    onChange: () => onChange(direction),
    measure: () => FIGURE,
    random,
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

  it("stands at home beside a film, however it was asked to move, and directs again afterwards", () => {
    const { direction, stage, seen, run } = rig("1");
    direction.command("step closer");
    run(1);
    expect(seen.spot).not.toEqual({ x: 0, z: 0 });
    direction.stayBesideFilm(true);
    expect([seen.spot, seen.shot, stage.avatar.root.rotation.y]).toEqual([{ x: 0, z: 0 }, null, 0]);
    stage.avatar.root.rotation.y = 0.4;
    expect(direction.command("step closer")).toBe(true);
    expect(direction.move("wander")).toBe(true);
    run(5);
    expect(seen.notices).toEqual([FILM_NOTICE, FILM_NOTICE]);
    expect([seen.spot, seen.shot, stage.avatar.root.rotation.y]).toEqual([{ x: 0, z: 0 }, null, 0.4]);
    direction.stayBesideFilm(false);
    direction.command("step closer");
    run(1);
    expect(seen.shot).not.toBeNull();
    expect(seen.spot).not.toEqual({ x: 0, z: 0 });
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

  it("asks for the body pose to be let go before it poses the legs of a walk", () => {
    const { direction, stage, run, boneNode } = rig("1");
    const legWhenReleased: number[] = [];
    stage.avatar.releasePose = () => void legWhenReleased.push(boneNode("leftUpperLeg").rotation.x);
    direction.command("Step closer.");
    run(0.3);
    expect(legWhenReleased[0]).toBe(0);
    expect(boneNode("leftUpperLeg").rotation.x).not.toBe(0);
  });

  it("steps closer on the bare command and settles with straight legs", () => {
    const { direction, stage, seen, run, boneNode } = rig("1");
    expect(direction.command("Step closer.")).toBe(true);
    run(0.3);
    expect(boneNode("leftUpperLeg").rotation.x).not.toBe(0);
    run(3);
    expect(stage.avatar.root.position.z).toBeCloseTo(STEP_LENGTH, 6);
    expect(seen.spot.z).toBeCloseTo(STEP_LENGTH, 6);
    expect(Math.abs(boneNode("leftUpperLeg").rotation.x)).toBe(0);
    expect((direction as unknown as { walker: { busy: boolean } }).walker.busy).toBe(false);
  });

  it("leaves any other message to the chat", () => {
    const { direction } = rig("1");
    expect(direction.command("could you step closer to an answer")).toBe(false);
    expect((direction as unknown as { walker: { busy: boolean } }).walker.busy).toBe(false);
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
    const { direction, stage, seen } = rig("1");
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

describe("handing the camera over", () => {
  it("clears the shot on screen as soon as the director is switched off", () => {
    const { direction, seen, run } = rig("1");
    run(1);
    expect(seen.shot).not.toBeNull();
    direction.setEnabled(false);
    expect(seen.shot).toBeNull();
  });

  it("levels the person's view when it takes over a shot", () => {
    const { direction, seen, run } = rig("1");
    seen.orbit = { zoom: 0, yaw: 0.4, pitch: 0.3 };
    run(1);
    direction.cameraTouched();
    expect(seen.orbit).toEqual({ zoom: 0.5, yaw: 0.4, pitch: 0 });
  });

  it("has nothing to pause while the director is off", () => {
    const onChange = vi.fn();
    const { direction } = rig(null, onChange);
    direction.cameraTouched();
    expect(direction.paused).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps attending while the person is being heard", () => {
    const { seen, run } = rig("1");
    seen.hearing = true;
    run(IDLE_AFTER_SECONDS * 2);
    expect(seen.shot).not.toBe("full");
  });
});

describe("who owns the body", () => {
  it("turns towards the way it is wandering", () => {
    let seed = 0;
    const { direction, stage, run } = rig(null, () => {}, () => [1, 0.5][seed++ % 2]);
    direction.move("wander");
    run(0.5);
    expect(stage.avatar.root.rotation.y).toBeGreaterThan(0.1);
  });

  it("stops walking where it is when told to halt", () => {
    const { direction, stage, run, boneNode } = rig();
    direction.move("closer");
    run(0.4);
    direction.halt();
    const stopped = stage.avatar.root.position.z;
    run(3);
    expect(stage.avatar.root.position.z).toBe(stopped);
    expect(Math.abs(boneNode("leftUpperLeg").rotation.x)).toBe(0);
    expect(direction.active).toBe(false);
  });

  it("leaves the root and legs alone while something else holds the body", () => {
    const { direction, stage, run, boneNode } = rig("1");
    direction.move("closer");
    run(0.4);
    stage.avatar.bodyHeld = true;
    stage.avatar.root.position.set(2, 0, 2);
    stage.avatar.root.rotation.y = 1;
    boneNode("leftUpperLeg").rotation.x = 0.7;
    run(3);
    direction.figureLoaded();
    expect(direction.move("back")).toBe(false);
    expect(direction.command("step back")).toBe(false);
    run(3);
    expect(stage.avatar.root.position.toArray()).toEqual([2, 0, 2]);
    expect(stage.avatar.root.rotation.y).toBe(1);
    expect(boneNode("leftUpperLeg").rotation.x).toBe(0.7);
  });

  it("does not resume the old walk when the body is handed back", () => {
    const { direction, stage, run } = rig();
    direction.move("closer");
    run(0.4);
    const held = stage.avatar.root.position.z;
    stage.avatar.bodyHeld = true;
    run(1);
    stage.avatar.bodyHeld = false;
    run(3);
    expect(stage.avatar.root.position.z).toBe(held);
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
