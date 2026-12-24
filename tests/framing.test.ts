import { describe, expect, it } from "vitest";
import {
  CROWN_ABOVE_HEAD_BONE,
  FULL_LENGTH_BOTTOM_INSET,
  FULL_LENGTH_TOP_INSET,
  FULL_LENGTH_WIDTH_SHARE,
  BOTTOM_REACH,
  REFERENCE_BODY_HEIGHT,
  TOP_MARGIN,
  closeUpFraming,
  easeBetween,
  edgeFraming,
  fullLengthFraming,
  stepWaveEase,
} from "../src/framing";

const FOV = 28;
const HEAD_Y = 1.4;
const BODY = 1.6;

describe("closeUpFraming", () => {
  it("keeps the hair above the head bone fully in view with margin", () => {
    const framing = closeUpFraming(HEAD_Y, BODY, FOV, 1.25);
    expect(framing.visibleTop).toBeGreaterThanOrEqual(HEAD_Y + CROWN_ABOVE_HEAD_BONE + 0.05);
    expect(framing.visibleTop).toBeGreaterThan(framing.crown);
  });

  it("keeps the chin and neck in view", () => {
    const framing = closeUpFraming(HEAD_Y, BODY, FOV, 1.25);
    expect(framing.visibleBottom).toBeLessThan(framing.chin - 0.1);
  });

  it("derives the visible range from the camera it returns", () => {
    const framing = closeUpFraming(HEAD_Y, BODY, FOV, 1.25);
    const halfHeight = Math.tan((FOV / 2) * (Math.PI / 180)) * framing.distance;
    expect(framing.lookY + halfHeight).toBeCloseTo(framing.visibleTop, 5);
    expect(framing.lookY - halfHeight).toBeCloseTo(framing.visibleBottom, 5);
  });

  it("backs further off on a narrow portrait screen", () => {
    const wide = closeUpFraming(HEAD_Y, BODY, FOV, 1.25);
    const phone = closeUpFraming(HEAD_Y, BODY, FOV, 390 / 844);
    expect(phone.distance).toBeGreaterThan(wide.distance);
  });

  it("scales the margin for a smaller character", () => {
    const small = closeUpFraming(0.7, 0.8, FOV, 1.25);
    expect(small.visibleTop - 0.7).toBeLessThan(0.28);
    expect(small.visibleTop).toBeGreaterThan(small.crown);
  });
});

describe("fullLengthFraming", () => {
  const FEET_NEAR_CAMERA = 0.97;

  function screenHeightFraction(worldY: number, lookY: number, distance: number): number {
    const halfHeight = Math.tan((FOV / 2) * (Math.PI / 180)) * distance * FEET_NEAR_CAMERA;
    return 0.5 + (worldY - lookY) / (2 * halfHeight);
  }

  const bodies = [
    { label: "tall", bottom: 0, top: 1.95 },
    { label: "average", bottom: 0, top: 1.7 },
    { label: "small", bottom: 0, top: 0.9 },
    { label: "raised off the floor", bottom: 0.12, top: 1.8 },
  ];
  const screens = [
    { label: "desktop", aspect: 1.6 },
    { label: "square", aspect: 1 },
    { label: "phone portrait", aspect: 390 / 844 },
    { label: "narrow phone", aspect: 0.4 },
  ];

  for (const body of bodies) {
    for (const screen of screens) {
      it(`keeps the feet and the top of the head inside the free area for a ${body.label} body on a ${screen.label} screen`, () => {
        const framing = fullLengthFraming(body.bottom, body.top, FOV, screen.aspect);
        const feet = screenHeightFraction(body.bottom, framing.lookY, framing.distance);
        const top = screenHeightFraction(body.top, framing.lookY, framing.distance);
        expect(feet).toBeGreaterThanOrEqual(FULL_LENGTH_BOTTOM_INSET);
        expect(top).toBeLessThanOrEqual(1 - FULL_LENGTH_TOP_INSET);
      });
    }
  }

  it("backs further off only when the screen is too narrow for the body's width", () => {
    const wide = fullLengthFraming(0, 1.7, FOV, 1.6);
    const phone = fullLengthFraming(0, 1.7, FOV, 0.46);
    const sliver = fullLengthFraming(0, 1.7, FOV, 0.25);
    expect(phone.distance).toBeCloseTo(wide.distance, 5);
    expect(sliver.distance).toBeGreaterThan(wide.distance);
  });

  it("fills the free area of a portrait phone instead of leaving the figure small", () => {
    const aspect = 411 / 860;
    const framing = fullLengthFraming(0, 1.7, FOV, aspect);
    const figure = screenHeightFraction(1.7, framing.lookY, framing.distance) - screenHeightFraction(0, framing.lookY, framing.distance);
    expect(figure).toBeGreaterThan(0.45);
  });

  it("keeps the whole width of a wide skirt in view on a portrait phone", () => {
    const aspect = 360 / 640;
    const framing = fullLengthFraming(0, 1.7, FOV, aspect);
    const visibleWidth = 2 * framing.distance * Math.tan((FOV / 2) * (Math.PI / 180)) * aspect;
    expect(visibleWidth).toBeGreaterThan(1.7 * FULL_LENGTH_WIDTH_SHARE);
  });
});

describe("edgeFraming", () => {
  const share = (y: number, framing: { lookY: number; distance: number }): number => 0.5 + (y - framing.lookY) / (2 * framing.distance * Math.tan((FOV / 2) * (Math.PI / 180)));

  it.each([200 / 300, 280 / 420, 400 / 600, 0.3])("stands the feet on the bottom edge of a window of shape %s", (aspect) => {
    const framing = edgeFraming(0.1, 1.8, FOV, aspect);
    expect(share(0.1, framing)).toBeGreaterThan(0);
    expect(share(0.1, framing)).toBeLessThan(0.03);
    expect(share(1.8, framing)).toBeLessThanOrEqual(0.88 + 1e-9);
  });

  it("fills a pet window with the character", () => {
    const framing = edgeFraming(0, 1.7, FOV, 280 / 420);
    expect(share(1.7, framing)).toBeGreaterThan(0.85);
  });
});

describe("closeUpFraming and the waving hand", () => {
  const PHONE_ASPECT = 411 / 860;
  const MEASURED_HAND_REACH = [
    { name: "the shorter character", headY: 1.483, body: 1.732, handX: 0.499 },
    { name: "the taller character", headY: 1.908, body: 2.13, handX: 0.746 },
  ];
  const tanHalf = Math.tan((FOV / 2) * (Math.PI / 180));

  function oldFaceFit(headY: number, body: number, aspect: number): number {
    const scale = Math.max(0.5, body / REFERENCE_BODY_HEIGHT);
    const top = headY + (CROWN_ABOVE_HEAD_BONE + TOP_MARGIN) * scale;
    const bottom = headY - BOTTOM_REACH * scale;
    return (top - bottom) / 2 / tanHalf / Math.min(1, aspect * 1.2);
  }

  for (const { name, headY, body, handX } of MEASURED_HAND_REACH) {
    it(`rests the close-up of ${name} at the face fit`, () => {
      expect(closeUpFraming(headY, body, FOV, PHONE_ASPECT).distance).toBeCloseTo(oldFaceFit(headY, body, PHONE_ASPECT), 6);
    });

    it(`keeps the waving hand of ${name} inside 0.95 of the half width at the wave distance`, () => {
      const { waveDistance } = closeUpFraming(headY, body, FOV, PHONE_ASPECT);
      expect(handX / (waveDistance * tanHalf * PHONE_ASPECT)).toBeLessThanOrEqual(0.95);
    });
  }

  it("eases to the wave distance in 0.3 s and back to the face fit in 0.5 s", () => {
    let ease = 0;
    for (let frame = 0; frame < 18; frame += 1) ease = stepWaveEase(ease, true, 1 / 60);
    expect(ease).toBe(1);
    ease = stepWaveEase(ease, false, 0.25);
    expect(ease).toBeCloseTo(0.5, 6);
    for (let frame = 0; frame < 30; frame += 1) ease = stepWaveEase(ease, false, 1 / 60);
    expect(ease).toBe(0);
    expect(easeBetween(2, 4, 0)).toBe(2);
    expect(easeBetween(2, 4, 1)).toBe(4);
    expect(easeBetween(2, 4, 0.5)).toBeCloseTo(3, 6);
  });
});

describe("stepWaveEase out of range input", () => {
  it("keeps the ease inside 0 and 1 for any delta or start", () => {
    expect(stepWaveEase(0, false, -0.016)).toBe(0);
    expect(stepWaveEase(1, true, -0.016)).toBe(1);
    expect(stepWaveEase(0, false, -1)).toBe(0);
    expect(stepWaveEase(0.5, true, Number.NaN)).toBe(0.5);
    expect(stepWaveEase(7, false, 0)).toBe(1);
    expect(stepWaveEase(-3, true, 0)).toBe(0);
    expect(easeBetween(2, 3, 9)).toBe(3);
    expect(easeBetween(2, 3, -9)).toBe(2);
  });
});
