import { Direction, FILM_NOTICE, type DirectionDeps } from "./direction";
import { barInset } from "./shotframing";
import type { MoveCommand } from "./walk";

const MOVE_BUTTONS: Record<string, MoveCommand> = {
  "move-closer": "closer",
  "move-back": "back",
  "move-wander": "wander",
  "move-return": "return",
};

const PORTRAIT_REASON = "Moving is unavailable in portrait mode.";

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`index.html is missing #${id}`);
  return found as T;
}

export function wireDirection(deps: Pick<DirectionDeps, "stage" | "inView" | "reducedMotion" | "notify">): Direction {
  const setting = element<HTMLInputElement>("auto-camera");
  const hold = element<HTMLButtonElement>("camera-director");
  const canvas = element<HTMLCanvasElement>("stage");
  const bar = element<HTMLElement>("bar");
  const talk = element<HTMLButtonElement>("ptt");
  const handsFree = element<HTMLButtonElement>("handsfree");
  const moves = element<HTMLElement>("moves");
  const movesNote = element<HTMLElement>("moves-note");
  const moveButtons = Object.entries(MOVE_BUTTONS).map(([id, command]) => ({ button: element<HTMLButtonElement>(id), command }));

  const show = (): void => {
    setting.checked = direction.enabled;
    hold.hidden = !direction.enabled;
    hold.setAttribute("aria-pressed", String(!direction.paused));
    moves.hidden = !direction.enabled;
    const reason = deps.inView() ? (direction.besideFilm ? FILM_NOTICE : "") : PORTRAIT_REASON;
    movesNote.textContent = reason;
    for (const { button } of moveButtons) button.disabled = reason !== "";
  };
  const direction: Direction = new Direction({
    ...deps,
    hearing: () => talk.dataset.active === "true" || handsFree.dataset.state === "hearing",
    topInset: () => {
      const view = canvas.getBoundingClientRect();
      return barInset(bar.getBoundingClientRect().bottom, view.top, view.height);
    },
    storage: localStorage,
    onChange: () => show(),
  });

  setting.addEventListener("change", () => direction.setEnabled(setting.checked));
  hold.addEventListener("click", () => direction.toggleHold());
  for (const { button, command } of moveButtons) {
    button.addEventListener("click", () => direction.move(command));
  }
  canvas.addEventListener("pointerdown", (event) => direction.grab(event.pointerId));
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
    canvas.addEventListener(type, (event) => direction.letGo(event.pointerId));
  }
  const layout = new ResizeObserver(() => direction.layoutChanged());
  layout.observe(bar);
  layout.observe(canvas);
  show();
  return direction;
}
