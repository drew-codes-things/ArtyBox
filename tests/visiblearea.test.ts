import { describe, expect, it } from "vitest";
import { closeUpFraming } from "../src/framing";
import { followViewport, visibleArea } from "../src/visiblearea";

const FOV = 28;

describe("visibleArea", () => {
  it("uses the whole window when there is no visual viewport", () => {
    expect(visibleArea(390, 800, null)).toEqual({ width: 390, height: 800, top: 0, keyboardOpen: false });
  });

  it("uses the whole window when the viewport matches it", () => {
    expect(visibleArea(1280, 720, { width: 1280, height: 720, offsetTop: 0, scale: 1 }).keyboardOpen).toBe(false);
  });

  it("follows the visible height and offset while the keyboard is open", () => {
    expect(visibleArea(390, 800, { width: 390, height: 480, offsetTop: 36, scale: 1 })).toEqual({
      width: 390,
      height: 480,
      top: 36,
      keyboardOpen: true,
    });
  });

  it("handles landscape with the keyboard open", () => {
    const area = visibleArea(844, 390, { width: 844, height: 170, offsetTop: 0, scale: 1 });
    expect(area.keyboardOpen).toBe(true);
    expect(area.width / area.height).toBeCloseTo(844 / 170);
  });

  it("ignores a small shrink such as a collapsing address bar", () => {
    expect(visibleArea(390, 800, { width: 390, height: 740, offsetTop: 0, scale: 1 }).keyboardOpen).toBe(false);
  });

  it("ignores pinch zoom, which also shrinks the visual viewport", () => {
    expect(visibleArea(390, 800, { width: 195, height: 400, offsetTop: 0, scale: 2 }).keyboardOpen).toBe(false);
  });

  it("never reports a negative offset", () => {
    expect(visibleArea(390, 800, { width: 390, height: 480, offsetTop: -4, scale: 1 }).top).toBe(0);
  });

  it("gives the camera the visible aspect so the head stays framed and unstretched", () => {
    const closed = visibleArea(390, 800, { width: 390, height: 800, offsetTop: 0, scale: 1 });
    const open = visibleArea(390, 800, { width: 390, height: 480, offsetTop: 0, scale: 1 });
    const closedFrame = closeUpFraming(1.4, 1.6, FOV, closed.width / closed.height);
    const openFrame = closeUpFraming(1.4, 1.6, FOV, open.width / open.height);
    expect(openFrame.visibleTop).toBeGreaterThanOrEqual(openFrame.crown);
    expect(openFrame.visibleBottom).toBeLessThanOrEqual(openFrame.chin);
    expect(openFrame.distance).toBeLessThanOrEqual(closedFrame.distance);
  });
});

describe("followViewport", () => {
  function fakeSource() {
    const listeners = new Map<string, Set<() => void>>();
    return {
      listeners,
      addEventListener(type: string, listener: () => void) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(listener);
      },
      removeEventListener(type: string, listener: () => void) {
        listeners.get(type)?.delete(listener);
      },
    };
  }

  it("wires resize and scroll and removes them again", () => {
    const source = fakeSource();
    let calls = 0;
    const stop = followViewport(source as never, () => calls++);
    source.listeners.get("resize")!.forEach((listener) => listener());
    source.listeners.get("scroll")!.forEach((listener) => listener());
    expect(calls).toBe(2);
    stop();
    expect(source.listeners.get("resize")!.size).toBe(0);
    expect(source.listeners.get("scroll")!.size).toBe(0);
  });

  it("does nothing without a visual viewport", () => {
    expect(() => followViewport(null, () => {})()).not.toThrow();
  });
});
