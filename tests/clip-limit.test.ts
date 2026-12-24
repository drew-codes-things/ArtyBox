import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { Avatar } from "../src/avatar";

const FRAME = 0.05;
const FLOAT_SLACK = 1e-9;

function rig(duration = 8) {
  const avatar = new Avatar({ reducedMotion: false });
  const scene = new THREE.Group();
  avatar.vrm = { scene, humanoid: { getNormalizedBoneNode: () => null }, update: () => undefined } as unknown as NonNullable<Avatar["vrm"]>;
  const mixer = new THREE.AnimationMixer(scene);
  (avatar as unknown as { mixer: THREE.AnimationMixer }).mixer = mixer;
  const clips = new Map(["a", "b", "c"].map((id) => [id, new THREE.AnimationClip(id, duration, [])]));
  for (const [id, clip] of clips) avatar.addUserClip(id, clip);
  const playing = (): string | null => [...clips].find(([, clip]) => mixer.existingAction(clip)?.isRunning())?.[0] ?? null;
  const starts: { at: number; clip: string }[] = [];
  let time = 0;
  let seen: { clip: string; at: number } | null = null;
  const note = (): void => {
    const clip = playing();
    if (!clip) {
      seen = null;
      return;
    }
    const at = mixer.existingAction(clips.get(clip)!)!.time;
    if (seen?.clip !== clip || at < seen.at) starts.push({ at: time, clip });
    seen = { clip, at };
  };
  const run = (seconds: number, realStep = FRAME): void => {
    for (let passed = 0; passed < seconds - FLOAT_SLACK; passed += realStep) {
      time += realStep;
      avatar.update(Math.min(0.1, realStep), realStep);
      note();
    }
  };
  const tap = (id: string): boolean => {
    const accepted = avatar.playUserClip(id);
    note();
    return accepted;
  };
  return { avatar, playing, starts, run, tap };
}

const gaps = (starts: { at: number }[]): number[] => starts.slice(1).map((start, index) => start.at - starts[index]!.at);

describe("changing between animations", () => {
  it("starts no two of them within two seconds, however they are tapped", () => {
    const set = rig();
    for (let turn = 0; turn < 24; turn += 1) {
      expect(set.tap(turn % 2 === 0 ? "a" : "b")).toBe(true);
      set.run(0.5);
    }
    expect(set.starts.length).toBeGreaterThan(4);
    for (const gap of gaps(set.starts)) expect(gap).toBeGreaterThanOrEqual(2 - FLOAT_SLACK);
  });

  it("ends on the last choice and forgets the ones in between", () => {
    const set = rig();
    set.tap("a");
    set.tap("b");
    set.tap("c");
    set.run(3);
    expect(set.starts.map((start) => start.clip)).toEqual(["a", "c"]);
  });

  it("drops the waiting choice when the running one is chosen again", () => {
    const set = rig();
    set.tap("a");
    set.tap("b");
    set.tap("a");
    set.run(3);
    expect(set.starts.map((start) => start.clip)).toEqual(["a"]);
  });

  it("stops at once, and a stop cancels what was waiting", () => {
    const set = rig();
    set.tap("a");
    set.tap("b");
    set.avatar.stopClips();
    expect(set.playing()).toBeNull();
    set.run(3);
    expect(set.playing()).toBeNull();
  });

  it("forgets the waiting choice when the character settles into its idle", () => {
    const set = rig();
    set.tap("a");
    set.tap("b");
    set.avatar.settleInIdle();
    set.run(3);
    expect(set.starts.map((start) => start.clip)).toEqual(["a"]);
  });

  it("counts a start after a stop against the one before", () => {
    const set = rig();
    set.tap("a");
    set.run(0.5);
    set.avatar.stopClips();
    set.tap("a");
    expect(set.playing()).toBeNull();
    set.run(1.6);
    expect(set.playing()).toBe("a");
  });

  it("keeps the waiting choice when the running clip ends by itself", () => {
    const set = rig(0.5);
    set.tap("a");
    set.tap("b");
    set.run(3);
    expect(set.starts.map((start) => start.clip)).toEqual(["a", "b"]);
  });

  it("forgets a waiting clip that was removed", () => {
    const set = rig();
    set.tap("a");
    set.tap("b");
    set.avatar.clearUserClips((id) => id === "a");
    set.run(3);
    expect(set.starts.map((start) => start.clip)).toEqual(["a"]);
  });

  it("waits no longer than two seconds of real time when frames are slow", () => {
    const set = rig();
    set.tap("a");
    set.tap("b");
    set.run(2.5, 0.5);
    expect(set.playing()).toBe("b");
  });

  it("keeps a gesture clip two seconds behind the last moving start, not behind a calm one", () => {
    const set = rig();
    const clips = (set.avatar as unknown as { clips: Map<string, THREE.AnimationClip> }).clips;
    const tilt = new THREE.AnimationClip("tilt", 0.2, []);
    const mixer = (set.avatar as unknown as { mixer: THREE.AnimationMixer }).mixer;
    clips.set("tilt", tilt);
    set.tap("a");
    set.avatar.stopClips();
    set.avatar.triggerGesture("tilt");
    expect(mixer.existingAction(tilt)).toBeNull();
    set.run(2.5);
    set.avatar.playUserClip("b", { loop: true, holdsStill: false, calm: true });
    expect(set.avatar.triggerGesture("tilt")).toBe(true);
    expect(mixer.existingAction(tilt)!.isRunning()).toBe(true);
  });

  it("lets no gesture take the place of a waiting choice", () => {
    const set = rig();
    const calm = { loop: true, holdsStill: false, calm: true };
    set.avatar.playUserClip("a", calm);
    set.avatar.playUserClip("b", calm);
    expect(set.avatar.triggerGesture("tilt")).toBe(false);
  });
});
