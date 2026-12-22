import * as THREE from "three";
import { vi } from "vitest";
import { wireTouch } from "../../src/touch";

const VIEW = 1000;
const BONES: Record<string, [number, number]> = {
  head: [0, 1.5],
  hips: [0, 0.9],
  rightUpperArm: [-0.4, 1.3],
  rightLowerArm: [-0.6, 1.1],
  rightHand: [-0.8, 0.9],
};

export function touchRig() {
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 20);
  camera.position.set(0, 1.1, 3);
  camera.updateMatrixWorld(true);
  const point = (x: number, y: number) => {
    const projected = new THREE.Vector3(x, y, 0).project(camera);
    return { x: ((projected.x + 1) / 2) * VIEW, y: ((1 - projected.y) / 2) * VIEW };
  };
  const avatar = {
    hasModel: true,
    bodyScale: () => 1,
    bonePoint: (name: string) => (BONES[name] ? new THREE.Vector3(...BONES[name], 0) : null),
    react: vi.fn((): string | null => "all"),
  };
  const canvas = Object.assign(new EventTarget(), { getBoundingClientRect: () => ({ left: 0, top: 0, width: VIEW, height: VIEW }) });
  const buttons = ["head", "arm", "body"].map((area) => Object.assign(new EventTarget(), { dataset: { touch: area } }));
  const announcements: string[] = [];
  const announcer = {
    set textContent(value: string) {
      announcements.push(value);
    },
    get textContent() {
      return announcements.at(-1) ?? "";
    },
  };
  const state = { allowed: true, stage: true };
  wireTouch({
    canvas: canvas as unknown as HTMLCanvasElement,
    keys: { querySelectorAll: () => buttons } as unknown as HTMLElement,
    announcer: announcer as unknown as HTMLElement,
    stage: () => (state.stage ? ({ avatar, room: { camera } } as never) : null),
    allowed: () => state.allowed,
  });
  const fire = (type: string, at: { x: number; y: number }, id = 1) =>
    canvas.dispatchEvent(Object.assign(new Event(type), { pointerId: id, clientX: at.x, clientY: at.y, pointerType: "mouse", button: 0 }));
  const tap = (at: { x: number; y: number }, id = 1) => {
    fire("pointerdown", at, id);
    fire("pointerup", at, id);
  };
  const press = (index: number) => buttons[index].dispatchEvent(new Event("click"));
  return { avatar, state, fire, tap, press, announcer, announcements, head: point(0, 1.58), body: point(0, 1), nothing: { x: 20, y: 20 } };
}
