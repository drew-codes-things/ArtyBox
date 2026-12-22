import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { closeUpFraming, fullLengthFraming } from "../src/framing";
import { PITCH_LIMIT, cameraPose, type CameraPose } from "../src/orbit";
import { MAX_TOP_INSET, barInset, keepHeadInFrame, shotFraming, type Figure, type Lens } from "../src/shotframing";
import type { ShotName } from "../src/shots";
import { STEP_LENGTH, WALK_AREA, type Spot } from "../src/walk";

const FOV = 28;
const ASPECTS = [390 / 844, 390 / 420, 1000 / 800, 844 / 390, 1920 / 700];
const INSETS = [0.12, 0.3, MAX_TOP_INSET];
const SHOTS: ShotName[] = ["face", "waist", "full"];
const YAWS = [0, 1.2, Math.PI, -2];
const SPOTS: Spot[] = [
  { x: 0, z: 0 },
  { x: WALK_AREA.minX, z: WALK_AREA.minZ },
  { x: WALK_AREA.maxX, z: WALK_AREA.maxZ },
  { x: WALK_AREA.minX, z: WALK_AREA.maxZ },
  { x: WALK_AREA.maxX, z: WALK_AREA.minZ },
];
const FIGURES: Record<string, Figure> = {
  usual: { footY: 0, hipsY: 0.85, headY: 1.35, topY: 1.63, headHalfWidth: 0.13, bodyHeight: 1.6 },
  tall: { footY: 0, hipsY: 1.4, headY: 2.2, topY: 2.65, headHalfWidth: 0.2, bodyHeight: 2.65 },
  short: { footY: 0, hipsY: 0.35, headY: 0.6, topY: 1, headHalfWidth: 0.24, bodyHeight: 1 },
  wide: { footY: 0, hipsY: 0.8, headY: 1.25, topY: 1.65, headHalfWidth: 0.55, bodyHeight: 1.65 },
};

function headOnScreen(pose: CameraPose, figure: Figure, spot: Spot, aspect: number): THREE.Vector3[] {
  const camera = new THREE.PerspectiveCamera(FOV, aspect, 0.05, 100);
  camera.position.set(pose.x, pose.y, pose.z);
  camera.lookAt(pose.lookX ?? 0, pose.lookY, pose.lookZ ?? 0);
  camera.updateMatrixWorld(true);
  const yaw = Math.atan2(pose.x - (pose.lookX ?? 0), pose.z - (pose.lookZ ?? 0));
  const side = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar(figure.headHalfWidth);
  return [figure.headY, figure.topY].flatMap((y) =>
    [-1, 1].map((sign) => new THREE.Vector3(spot.x, y, spot.z).addScaledVector(side, sign).project(camera)),
  );
}

function expectHeadInside(points: THREE.Vector3[], topInset: number): void {
  for (const point of points) {
    expect(Math.abs(point.x)).toBeLessThanOrEqual(1);
    expect(point.y).toBeLessThanOrEqual(1 - 2 * topInset + 1e-6);
    expect(point.y).toBeGreaterThanOrEqual(-1);
    expect(point.z).toBeLessThan(1);
  }
}

function posed(shot: ShotName, figure: Figure, lens: Lens, yaw: number): CameraPose {
  const view = shotFraming(shot, figure, lens);
  return cameraPose(view, view, { zoom: 0, yaw, pitch: 0 });
}

describe.each(Object.entries(FIGURES))("a %s character", (_name, figure) => {
  it.each(SHOTS)("keeps the whole head below the top bar in the %s shot", (shot) => {
    for (const aspect of ASPECTS) {
      for (const topInset of INSETS) {
        const pose = posed(shot, figure, { fov: FOV, aspect, topInset }, 0);
        expectHeadInside(headOnScreen(pose, figure, { x: 0, z: 0 }, aspect), topInset);
      }
    }
  });

  it("keeps the head in frame wherever it walks and however the view is turned", () => {
    for (const aspect of ASPECTS) {
      for (const topInset of INSETS) {
        const lens = { fov: FOV, aspect, topInset };
        for (const shot of SHOTS) {
          for (const yaw of YAWS) {
            for (const spot of SPOTS) {
              const pose = keepHeadInFrame(posed(shot, figure, lens, yaw), figure, spot, lens);
              expectHeadInside(headOnScreen(pose, figure, spot, aspect), topInset);
              const forward = new THREE.Vector3(pose.x - (pose.lookX ?? 0), 0, pose.z - (pose.lookZ ?? 0)).normalize();
              const fromHeadToCamera = new THREE.Vector3(pose.x - spot.x, 0, pose.z - spot.z).dot(forward);
              expect(fromHeadToCamera).toBeGreaterThan(figure.headHalfWidth);
            }
          }
        }
      }
    }
  });
});

describe("a walked character under a tilted view", () => {
  it("is never cropped, however steep the view", () => {
    const cropped: string[] = [];
    for (const [name, figure] of Object.entries(FIGURES)) {
      for (const aspect of ASPECTS) {
        for (const topInset of INSETS) {
          const lens = { fov: FOV, aspect, topInset };
          const close = closeUpFraming(figure.headY, figure.bodyHeight, FOV, aspect);
          const full = fullLengthFraming(figure.footY, figure.topY, FOV, aspect);
          for (const pitch of [-PITCH_LIMIT, -0.25, 0, 0.25, PITCH_LIMIT]) {
            for (const zoom of [0, 0.5, 1]) {
              for (const yaw of YAWS) {
                for (const spot of SPOTS.slice(1)) {
                  const orbit = cameraPose(
                    { lookY: close.lookY, distance: close.distance, rise: close.cameraY - close.lookY },
                    { lookY: full.lookY, distance: full.distance, rise: 0 },
                    { zoom, yaw, pitch },
                  );
                  const pose = keepHeadInFrame(orbit, figure, spot, lens);
                  const outside = headOnScreen(pose, figure, spot, aspect).some(
                    (point) => Math.abs(point.x) > 1 || point.y > 1 - 2 * topInset + 1e-6 || point.y < -1 || point.z >= 1,
                  );
                  if (outside) cropped.push(`${name} ${aspect.toFixed(2)} ${topInset} ${pitch} ${zoom} ${yaw} ${spot.x},${spot.z}`);
                }
              }
            }
          }
        }
      }
    }
    expect(cropped).toEqual([]);
  });
});

describe("shot framing", () => {
  const lens = { fov: FOV, aspect: 1.25, topInset: 0.12 };

  it("pulls back from face to waist to full length", () => {
    const [face, waist, full] = SHOTS.map((shot) => shotFraming(shot, FIGURES.usual, lens).distance);
    expect(waist).toBeGreaterThan(face);
    expect(full).toBeGreaterThan(waist);
  });

  it("leaves the waist above the message box at the bottom of a phone", () => {
    const phone = { fov: FOV, aspect: 390 / 844, topInset: 0.12 };
    const pose = posed("waist", FIGURES.usual, phone, 0);
    const camera = new THREE.PerspectiveCamera(FOV, phone.aspect, 0.05, 100);
    camera.position.set(pose.x, pose.y, pose.z);
    camera.lookAt(0, pose.lookY, 0);
    camera.updateMatrixWorld(true);
    expect(new THREE.Vector3(0, FIGURES.usual.hipsY, 0).project(camera).y).toBeGreaterThan(-0.6);
  });

  it.each([
    ["face", 1.05],
    ["waist", 1.05],
    ["full", 1.02],
  ] as const)("makes a step closer look closer in the %s shot on a phone", (shot, growth) => {
    const phone = { fov: FOV, aspect: 390 / 844, topInset: 0.12 };
    const headHeightOnScreen = (spot: Spot): number => {
      const pose = keepHeadInFrame(posed(shot, FIGURES.usual, phone, 0), FIGURES.usual, spot, phone);
      const ys = headOnScreen(pose, FIGURES.usual, spot, phone.aspect).map((point) => point.y);
      return Math.max(...ys) - Math.min(...ys);
    };
    const home = headHeightOnScreen({ x: 0, z: 0 });
    expect(headHeightOnScreen({ x: 0, z: STEP_LENGTH })).toBeGreaterThan(home * growth);
    expect(headHeightOnScreen({ x: 0, z: -STEP_LENGTH })).toBeLessThan(home / growth);
  });

  it("measures the top bar against the canvas and limits how much it takes", () => {
    expect(barInset(200, 0, 800)).toBeCloseTo(0.25);
    expect(barInset(10, 0, 800)).toBe(0.12);
    expect(barInset(500, 0, 600)).toBe(MAX_TOP_INSET);
    expect(barInset(100, 0, 0)).toBe(0.12);
  });
});
