import { describe, expect, it } from "vitest";
import { TapTracker, TAP_MAX_MS } from "../src/tap";

const at = (id: number, x: number, y: number, time: number, type = "mouse", button = 0) => ({ id, x, y, time, type, button });

describe("tap or drag", () => {
  it.each(["mouse", "touch", "pen"])("counts a short still press with %s as a tap", (type) => {
    const tracker = new TapTracker();
    tracker.down(at(1, 100, 100, 0, type));
    tracker.move(at(1, 103, 102, 40, type));
    expect(tracker.up(at(1, 103, 102, 80, type))).toEqual({ x: 103, y: 102 });
  });

  it("does not count an orbit drag, even one that returns to its start", () => {
    const tracker = new TapTracker();
    tracker.down(at(1, 100, 100, 0));
    tracker.move(at(1, 160, 100, 50));
    tracker.move(at(1, 100, 100, 100));
    expect(tracker.up(at(1, 100, 100, 120))).toBeNull();
  });

  it("allows a finger more wobble than a mouse", () => {
    const finger = new TapTracker();
    finger.down(at(1, 0, 0, 0, "touch"));
    expect(finger.up(at(1, 9, 0, 50, "touch"))).not.toBeNull();
    const mouse = new TapTracker();
    mouse.down(at(1, 0, 0, 0));
    expect(mouse.up(at(1, 9, 0, 50))).toBeNull();
  });

  it("does not count a long press, a right click or a cancelled press", () => {
    const tracker = new TapTracker();
    tracker.down(at(1, 0, 0, 0));
    expect(tracker.up(at(1, 0, 0, TAP_MAX_MS + 1))).toBeNull();
    tracker.down(at(1, 0, 0, 0, "mouse", 2));
    expect(tracker.up(at(1, 0, 0, 10, "mouse", 2))).toBeNull();
    tracker.down(at(1, 0, 0, 0));
    tracker.cancel(1);
    expect(tracker.up(at(1, 0, 0, 10))).toBeNull();
  });

  it("does not count either finger of a pinch and recovers afterwards", () => {
    const tracker = new TapTracker();
    tracker.down(at(1, 0, 0, 0, "touch"));
    tracker.down(at(2, 50, 0, 10, "touch"));
    expect(tracker.up(at(2, 50, 0, 20, "touch"))).toBeNull();
    expect(tracker.up(at(1, 0, 0, 30, "touch"))).toBeNull();
    tracker.down(at(3, 0, 0, 40, "touch"));
    expect(tracker.up(at(3, 0, 0, 60, "touch"))).not.toBeNull();
  });
});

describe("a cancelled pinch", () => {
  it.each([1, 2])("does not turn the finger left after cancelling finger %i into a tap", (cancelled) => {
    const tracker = new TapTracker();
    tracker.down(at(1, 0, 0, 0, "touch"));
    tracker.down(at(2, 50, 0, 10, "touch"));
    tracker.cancel(cancelled);
    expect(tracker.up(at(3 - cancelled, cancelled === 1 ? 50 : 0, 0, 20, "touch"))).toBeNull();
    tracker.down(at(3, 0, 0, 40, "touch"));
    expect(tracker.up(at(3, 0, 0, 60, "touch"))).not.toBeNull();
  });
});

describe("pointers the tracker does not hold", () => {
  it("ignores a release or a cancel for a pointer that never pressed", () => {
    const tracker = new TapTracker();
    expect(tracker.up(at(9, 0, 0, 0))).toBeNull();
    tracker.down(at(1, 0, 0, 0));
    tracker.cancel(9);
    expect(tracker.up(at(1, 0, 0, 10))).not.toBeNull();
  });
});
