import { describe, expect, it } from "vitest";
import { GestureTracker, wheelPixels } from "../src/gestures";
import {
  CLOSE_ZOOM,
  FULL_ZOOM,
  PITCH_LIMIT,
  ZOOM_STEP,
  cameraPose,
  initialOrbit,
  rotateByDrag,
  rotateByStep,
  zoomByPinch,
  zoomByStep,
  zoomByWheel,
  type OrbitState,
} from "../src/orbit";

const CLOSE = { lookY: 1.3, distance: 0.9, rise: 0.03 };
const FULL = { lookY: 0.7, distance: 3.2, rise: 0 };

describe("zoom", () => {
  it("clamps between the close-up and the full-length framing", () => {
    let state = initialOrbit();
    for (let step = 0; step < 20; step += 1) state = zoomByStep(state, -1);
    expect(state.zoom).toBe(CLOSE_ZOOM);
    for (let step = 0; step < 20; step += 1) state = zoomByStep(state, 1);
    expect(state.zoom).toBe(FULL_ZOOM);
    expect(zoomByWheel(initialOrbit(), 1e6).zoom).toBe(FULL_ZOOM);
    expect(zoomByWheel(initialOrbit(), -1e6).zoom).toBe(CLOSE_ZOOM);
  });

  it("steps by a fixed amount", () => {
    expect(zoomByStep(initialOrbit(), 1).zoom).toBeCloseTo(ZOOM_STEP, 10);
  });

  it("wheel down zooms out and wheel up zooms in", () => {
    const middle: OrbitState = { zoom: 0.5, yaw: 0, pitch: 0 };
    expect(zoomByWheel(middle, 100).zoom).toBeGreaterThan(0.5);
    expect(zoomByWheel(middle, -100).zoom).toBeLessThan(0.5);
  });

  it("pinching apart zooms in, pinching together zooms out, relative to where the pinch began", () => {
    const middle: OrbitState = { zoom: 0.5, yaw: 0, pitch: 0 };
    expect(zoomByPinch(middle, 0.5, 100, 200).zoom).toBeLessThan(0.5);
    expect(zoomByPinch(middle, 0.5, 100, 50).zoom).toBeGreaterThan(0.5);
    expect(zoomByPinch(middle, 0.5, 100, 100).zoom).toBeCloseTo(0.5, 10);
    expect(zoomByPinch(middle, 0.5, 0, 100)).toBe(middle);
  });
});

describe("rotation", () => {
  it("dragging right moves the camera to the left of the character", () => {
    const turned = rotateByDrag(initialOrbit(), 100, 0, 800);
    expect(turned.yaw).toBeLessThan(0);
    expect(cameraPose(CLOSE, FULL, turned).x).toBeLessThan(0);
  });

  it("keeps the camera at a constant distance from the character while turning", () => {
    for (const yaw of [0, 1, 2.5, -3]) {
      const pose = cameraPose(CLOSE, FULL, { zoom: 0, yaw, pitch: 0.3 });
      const distance = Math.hypot(pose.x, pose.y - pose.lookY - CLOSE.rise, pose.z);
      expect(distance).toBeCloseTo(CLOSE.distance, 8);
    }
  });

  it("clamps pitch so the view never flips over the top or under the floor", () => {
    expect(rotateByDrag(initialOrbit(), 0, 1e6, 800).pitch).toBe(PITCH_LIMIT);
    expect(rotateByDrag(initialOrbit(), 0, -1e6, 800).pitch).toBe(-PITCH_LIMIT);
  });

  it("wraps yaw so a long spin stays within one turn", () => {
    const spun = rotateByDrag(initialOrbit(), -1e5, 0, 800);
    expect(Math.abs(spun.yaw)).toBeLessThanOrEqual(Math.PI);
    expect(Math.abs(rotateByStep(initialOrbit(), 1).yaw)).toBeGreaterThan(0);
  });

  it("ignores a drag when the view has no height", () => {
    const state = initialOrbit();
    expect(rotateByDrag(state, 10, 10, 0)).toBe(state);
  });
});

describe("cameraPose", () => {
  it("is exactly the close-up at zoom 0 and the full-length view at zoom 1", () => {
    const close = cameraPose(CLOSE, FULL, { zoom: 0, yaw: 0, pitch: 0 });
    expect(close).toMatchObject({ x: 0, z: CLOSE.distance, lookY: CLOSE.lookY });
    expect(close.y).toBeCloseTo(CLOSE.lookY + CLOSE.rise, 10);
    const full = cameraPose(CLOSE, FULL, { zoom: 1, yaw: 0, pitch: 0 });
    expect(full).toMatchObject({ z: FULL.distance, lookY: FULL.lookY });
  });

  it("always looks at a point on the character axis, so the character is never lost", () => {
    for (const zoom of [0, 0.3, 1]) {
      for (const yaw of [0, 2, -2]) {
        const pose = cameraPose(CLOSE, FULL, { zoom, yaw, pitch: 0.4 });
        expect(Math.hypot(pose.x, pose.z)).toBeGreaterThan(0);
      }
    }
  });
});

describe("GestureTracker", () => {
  function tracker(initial: OrbitState = initialOrbit()): { gestures: GestureTracker; set: (next: OrbitState) => void } {
    let current = initial;
    return { gestures: new GestureTracker(() => current, () => 800), set: (next) => (current = next) };
  }

  it("rotates with one pointer", () => {
    const { gestures } = tracker();
    gestures.down(1, 100, 100);
    const next = gestures.move(1, 160, 100);
    expect(next!.yaw).toBeLessThan(0);
    gestures.up(1);
    expect(gestures.active).toBe(false);
  });

  it("pinches with two pointers and does not rotate meanwhile", () => {
    const { gestures, set } = tracker({ zoom: 0.5, yaw: 0, pitch: 0 });
    gestures.down(1, 100, 100);
    gestures.down(2, 200, 100);
    set({ zoom: 0.5, yaw: 0, pitch: 0 });
    const next = gestures.move(2, 300, 100);
    expect(next!.zoom).toBeLessThan(0.5);
    expect(next!.yaw).toBe(0);
  });

  it("returns to a calm single-finger drag when one finger lifts, with no jump", () => {
    const { gestures } = tracker();
    gestures.down(1, 100, 100);
    gestures.down(2, 200, 100);
    gestures.up(2);
    const next = gestures.move(1, 100, 100);
    expect(next!.yaw).toBeCloseTo(0, 10);
  });

  it("ignores moves from pointers it never saw and a third finger", () => {
    const { gestures } = tracker();
    expect(gestures.move(9, 1, 1)).toBeNull();
    gestures.down(1, 0, 0);
    gestures.down(2, 10, 0);
    gestures.down(3, 20, 0);
    expect(gestures.move(3, 30, 0)).toBeNull();
  });

  it("turns wheel line and page units into pixels", () => {
    expect(wheelPixels(3, 1)).toBe(48);
    expect(wheelPixels(1, 2)).toBe(400);
    expect(wheelPixels(5, 0)).toBe(5);
    expect(tracker().gestures.wheel(100, 0).zoom).toBeGreaterThan(0);
  });
});
