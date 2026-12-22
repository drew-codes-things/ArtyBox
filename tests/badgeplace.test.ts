import { describe, expect, it } from "vitest";
import { placeBadge, type HeadOnScreen, type ViewBounds } from "../src/badgeplace";

const BOUNDS: ViewBounds = { width: 1000, height: 800, topAt: () => 80 };
const SIZE = 36;

function overlapsHead(spot: { x: number; y: number }, head: HeadOnScreen): boolean {
  const nearestX = Math.min(spot.x + SIZE, Math.max(spot.x, head.x));
  const nearestY = Math.min(spot.y + SIZE, Math.max(spot.y, head.y));
  return Math.hypot(nearestX - head.x, nearestY - head.y) < head.radius;
}

describe("badge placement", () => {
  it("sits centred above the head when there is room", () => {
    const head = { x: 500, y: 400, radius: 60 };
    const spot = placeBadge(head, SIZE, BOUNDS);
    expect(spot.x).toBe(500 - SIZE / 2);
    expect(spot.y + SIZE).toBeLessThan(head.y - head.radius);
  });

  it.each([
    ["close up under the header", { x: 500, y: 200, radius: 130 }],
    ["near the right edge", { x: 900, y: 150, radius: 90 }],
    ["on a narrow phone", { x: 195, y: 250, radius: 100 }],
    ["far away", { x: 500, y: 300, radius: 6 }],
  ])("never covers the face %s", (_label, head) => {
    const bounds = head.x === 195 ? { width: 390, height: 844, topAt: () => 140 } : BOUNDS;
    const spot = placeBadge(head, SIZE, bounds);
    expect(overlapsHead(spot, head)).toBe(false);
    expect(spot.x).toBeGreaterThanOrEqual(0);
    expect(spot.x + SIZE).toBeLessThanOrEqual(bounds.width);
    expect(spot.y).toBeGreaterThanOrEqual(bounds.topAt(spot.x));
    expect(spot.y + SIZE).toBeLessThanOrEqual(bounds.height);
  });

  it("stays above the head when the header is only taller elsewhere", () => {
    const head = { x: 500, y: 180, radius: 35 };
    const bounds = { width: 1000, height: 800, topAt: (left: number) => (left < 390 ? 200 : 85) };
    expect(placeBadge(head, SIZE, bounds)).toEqual({ x: 482, y: 101 });
  });

  it("goes to the corner when the head fills the view", () => {
    const spot = placeBadge({ x: 195, y: 300, radius: 400 }, SIZE, { width: 390, height: 844, topAt: () => 100 });
    expect(spot.y).toBe(100);
    expect(spot.x).toBeGreaterThan(300);
  });
});

describe("badge placement at the edges of the view", () => {
  const view = { width: 400, height: 600, topAt: () => 0 };

  it.each([
    ["holds it inside the right edge above a head that is off to the right", { x: 500, y: 200, radius: 20 }, { x: 356, y: 136 }],
    ["holds it above the bottom edge when the head is below the view", { x: 200, y: 900, radius: 20 }, { x: 182, y: 556 }],
    ["holds it inside the left edge beside a head that is off to the left", { x: -100, y: 10, radius: 20 }, { x: 8, y: 0 }],
    ["holds it inside the right edge beside a head that is off to the right", { x: 600, y: 10, radius: 20 }, { x: 356, y: 0 }],
  ])("%s", (_label, head, spot) => {
    expect(placeBadge(head, SIZE, view)).toEqual(spot);
  });
});
