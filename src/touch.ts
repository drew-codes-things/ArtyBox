import type * as THREE from "three";
import type { Avatar } from "./avatar";
import { areaAt, type TouchArea, type Touched } from "./bodyarea";
import { bodyShapes } from "./bodyshapes";
import { TapTracker, type PointerSample } from "./tap";

const REACTION_ANNOUNCEMENTS: Record<TouchArea, string> = {
  head: "The character smiles at the head pat.",
  arm: "The character lifts an arm in surprise.",
  body: "The character gives a surprised little hop.",
};

export interface TouchSetup {
  canvas: HTMLCanvasElement;
  keys: HTMLElement;
  announcer: HTMLElement;
  stage(): { avatar: Avatar; room: { camera: THREE.Camera } } | null;
  allowed(): boolean;
}

function sample(event: PointerEvent): PointerSample {
  return { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp, type: event.pointerType, button: event.button };
}

export function wireTouch(setup: TouchSetup): void {
  const taps = new TapTracker();
  const react = (touched: Touched): void => {
    if (!setup.allowed() || !setup.stage()?.avatar.react(touched.area, touched.side)) return;
    setup.announcer.textContent = "";
    setup.announcer.textContent = REACTION_ANNOUNCEMENTS[touched.area];
  };
  setup.canvas.addEventListener("pointerdown", (event) => taps.down(sample(event)));
  setup.canvas.addEventListener("pointermove", (event) => taps.move(sample(event)));
  for (const type of ["pointercancel", "lostpointercapture"] as const) {
    setup.canvas.addEventListener(type, (event) => taps.cancel(event.pointerId));
  }
  setup.canvas.addEventListener("pointerup", (event) => {
    const point = taps.up(sample(event));
    const stage = setup.stage();
    if (!point || !stage) return;
    const touched = areaAt(point, bodyShapes(stage.avatar, stage.room.camera, setup.canvas.getBoundingClientRect()));
    if (touched) react(touched);
  });
  for (const button of setup.keys.querySelectorAll<HTMLButtonElement>("button[data-touch]")) {
    button.addEventListener("click", () => {
      const area = button.dataset.touch as TouchArea;
      react({ area, side: area === "arm" ? "right" : null });
    });
  }
}
