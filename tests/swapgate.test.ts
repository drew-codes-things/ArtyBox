import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { Avatar } from "../src/avatar";
import { HeldDrawing, SwapGate } from "../src/swapgate";

const FRAME = 1 / 60;

function drawnTimes(gate: SwapGate, lookAt: (frame: number) => number, frames: number): { time: number; look: number }[] {
  const changes: { time: number; look: number }[] = [];
  for (let frame = 0; frame < frames; frame += 1) {
    const look = lookAt(frame);
    if (gate.allows(look, frame * FRAME) && changes.at(-1)?.look !== look) changes.push({ time: frame * FRAME, look });
  }
  return changes;
}

describe("SwapGate", () => {
  it("shows a change at once when changes are rare", () => {
    const changes = drawnTimes(new SwapGate(), (frame) => Math.floor(frame / 60), 180);
    expect(changes.map((change) => change.time)).toEqual([0, 1, 2]);
  });

  it("never shows more than three new looks in any second", () => {
    const changes = drawnTimes(new SwapGate(), (frame) => Math.floor(frame / 6), 600);
    for (const [index, change] of changes.entries()) {
      const later = changes[index + 3];
      if (later) expect(later.time - change.time).toBeGreaterThanOrEqual(1 - 1e-9);
    }
    expect(changes.length).toBeGreaterThan(15);
  });

  it("ends on the newest look and drops the ones in between", () => {
    const changes = drawnTimes(new SwapGate(), (frame) => Math.min(frame + 1, 10), 180);
    expect(changes.map((change) => change.look)).toEqual([1, 2, 3, 10]);
  });

  it("keeps drawing the look already shown while another waits", () => {
    const gate = new SwapGate();
    for (const look of [1, 2, 3]) gate.allows(look, 0);
    expect(gate.allows(4, 0.1)).toBe(false);
    expect(gate.allows(3, 0.2)).toBe(true);
  });

  it("counts a look that comes back after the picture was cleared", () => {
    const gate = new SwapGate();
    for (const look of [1, 2, 3]) gate.allows(look, 0.5);
    expect(gate.allows(3, 0.6)).toBe(true);
    gate.clear();
    expect(gate.allows(3, 1.4)).toBe(false);
    expect(gate.allows(3, 1.5)).toBe(true);
  });
});

describe("a drawing that waits for the limit", () => {
  it("draws only the newest wish, once, and nothing after it was dropped", () => {
    const drawn: string[] = [];
    const held = new HeldDrawing();
    const before = held.look;
    held.want(() => drawn.push("old"));
    held.want(() => drawn.push("new"));
    expect(held.look).not.toBe(before);
    expect(drawn).toEqual([]);
    held.show();
    held.show();
    expect(drawn).toEqual(["new"]);
    held.want(() => drawn.push("late"));
    held.drop();
    held.show();
    expect(drawn).toEqual(["new"]);
  });
});

describe("the look of a character", () => {
  it("moves on when an outfit or an item changes what is drawn", () => {
    const avatar = new Avatar({ reducedMotion: false });
    const hand = new THREE.Group();
    avatar.vrm = { scene: new THREE.Group(), humanoid: { getNormalizedBoneNode: () => hand } } as unknown as NonNullable<Avatar["vrm"]>;
    const seen = [avatar.look];
    avatar.applyVisibilityRules(null);
    seen.push(avatar.look);
    avatar.attachItem("hat", new THREE.Group(), { bone: "head", position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 });
    seen.push(avatar.look);
    avatar.detachItem("hat");
    seen.push(avatar.look);
    avatar.detachItem("hat");
    expect(new Set(seen).size).toBe(4);
    expect(avatar.look).toBe(seen.at(-1));
  });
});
