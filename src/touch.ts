import type * as THREE from "three";
import type { Avatar, ReactionShown } from "./avatar";
import { areaAt, type TouchArea, type Touched } from "./bodyarea";
import { bodyShapes } from "./bodyshapes";
import { TapTracker, type PointerSample } from "./tap";

const REACTION_ANNOUNCEMENTS: Record<ReactionShown, Record<TouchArea, string>> = {
  all: {
    head: "The character smiles at the head pat.",
    arm: "The character lifts an arm in surprise.",
    body: "The character gives a surprised little hop.",
  },
  body: {
    head: "The character tilts its head at the pat.",
    arm: "The character lifts an arm.",
    body: "The character gives a little hop.",
  },
  face: {
    head: "The character smiles at the head pat.",
    arm: "The character looks surprised at the tap on the arm.",
    body: "The character looks surprised at the poke.",
  },
};
const BUSY_ANNOUNCEMENT = "The character is busy. Try again in a moment.";
const NO_CHARACTER_ANNOUNCEMENT = "There is no character to touch yet.";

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
    const avatar = setup.allowed() ? setup.stage()?.avatar : undefined;
    if (!avatar) return;
    const shown = avatar.react(touched.area, touched.side);
    const unanswered = avatar.hasModel ? BUSY_ANNOUNCEMENT : NO_CHARACTER_ANNOUNCEMENT;
    setup.announcer.textContent = "";
    setup.announcer.textContent = shown ? REACTION_ANNOUNCEMENTS[shown][touched.area] : unanswered;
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
