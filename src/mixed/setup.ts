import type { RoomAction } from "./panel";
import type { MixedReality } from "./session";

export const INSECURE_NOTICE = "Putting the character in your room needs a secure (https) page.";
export const IOS_NOTICE = "The browser on an iPhone or iPad cannot put the character in your room.";
const IOS_DEVICE = /iPhone|iPad|iPod/;
const AR_DEVICE = /Android|OculusBrowser/;
const OVERLAY_CONTROLS = "header, button, input, select, label, a, form, section, #outfit-ask, #notice, #captions, #heard-line, #room-controls";

export interface MixedElements {
  enter: HTMLButtonElement;
  secureNote: HTMLElement;
  controls: HTMLElement;
  body: HTMLElement;
}

export interface PageScope {
  isSecureContext?: boolean;
  navigator?: { userAgent: string; xr?: XRSystem };
}

export async function offerRoomView(scope: PageScope, elements: Pick<MixedElements, "enter" | "secureNote">): Promise<void> {
  const { navigator } = scope;
  if (!navigator) return;
  const say = (sentence: string): void => {
    elements.secureNote.textContent = sentence;
    elements.secureNote.hidden = false;
  };
  if (!navigator.xr && IOS_DEVICE.test(navigator.userAgent)) return say(IOS_NOTICE);
  if (scope.isSecureContext === false) {
    if (AR_DEVICE.test(navigator.userAgent)) say(INSECURE_NOTICE);
    return;
  }
  if (!navigator.xr) return;
  try {
    elements.enter.hidden = !(await navigator.xr.isSessionSupported("immersive-ar"));
  } catch {
    elements.enter.hidden = true;
  }
}

interface Touch {
  x: number;
  y: number;
}

function onControl(event: Event): boolean {
  return Boolean((event.target as Partial<Element> | null)?.closest?.(OVERLAY_CONTROLS));
}

export function wireTwoFingers(body: EventTarget, mixed: Pick<MixedReality, "active" | "pinch" | "touchStarted">): void {
  const touches = new Map<number, Touch>();
  const spread = (): { length: number; angle: number } => {
    const [first, second] = [...touches.values()] as [Touch, Touch];
    return { length: Math.hypot(second.x - first.x, second.y - first.y), angle: Math.atan2(second.y - first.y, second.x - first.x) };
  };
  body.addEventListener("pointerdown", (event) => {
    const { pointerId, clientX, clientY } = event as PointerEvent;
    if (!mixed.active || onControl(event)) return;
    if (touches.size === 0) mixed.touchStarted();
    touches.set(pointerId, { x: clientX, y: clientY });
    if (touches.size === 2) mixed.pinch(1, 0);
  });
  body.addEventListener("pointermove", (event) => {
    const { pointerId, clientX, clientY } = event as PointerEvent;
    const touch = touches.get(pointerId);
    if (!touch) return;
    const before = touches.size === 2 ? spread() : null;
    touch.x = clientX;
    touch.y = clientY;
    if (!before || before.length === 0) return;
    const after = spread();
    const turned = Math.atan2(Math.sin(after.angle - before.angle), Math.cos(after.angle - before.angle));
    mixed.pinch(after.length / before.length, -turned);
  });
  for (const type of ["pointerup", "pointercancel"] as const) {
    body.addEventListener(type, (event) => touches.delete((event as PointerEvent).pointerId));
  }
}

export interface FocusPage {
  readonly activeElement: unknown;
  readonly body: unknown;
}

export interface FocusElements {
  enter: Pick<HTMLElement, "focus">;
  first: Pick<HTMLElement, "focus">;
  controls: { contains(node: Node | null): boolean };
  fallback: Pick<HTMLElement, "focus">;
}

export function keepFocus(page: FocusPage, elements: FocusElements, { active, overlay }: { active: boolean; overlay: boolean }): void {
  if (active) {
    if (overlay) elements.first.focus();
    return;
  }
  const at = page.activeElement;
  const lost = !at || at === page.body || at === elements.enter || elements.controls.contains(at as Node);
  if (!lost) return;
  elements.enter.focus();
  if (page.activeElement !== elements.enter) elements.fallback.focus();
}

export function wireRoomView(elements: MixedElements, mixed: MixedReality, page: EventTarget & { readonly hidden?: boolean }, view: EventTarget): void {
  elements.enter.addEventListener("click", () => void mixed.start());
  elements.controls.addEventListener("click", (event) => {
    const action = (event.target as Partial<HTMLElement> | null)?.dataset?.roomAction;
    if (action) mixed.act(action as RoomAction);
  });
  elements.body.addEventListener("beforexrselect", (event) => {
    if (onControl(event)) event.preventDefault();
  });
  wireTwoFingers(elements.body, mixed);
  page.addEventListener("visibilitychange", () => {
    if (page.hidden) mixed.leave();
  });
  view.addEventListener("pagehide", () => mixed.leave());
}
