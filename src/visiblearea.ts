export const KEYBOARD_MIN_SHRINK = 120;
const PINCH_SCALE_LIMIT = 1.01;

export interface VisualViewportLike {
  width: number;
  height: number;
  offsetTop: number;
  scale?: number;
}

export interface VisibleArea {
  width: number;
  height: number;
  top: number;
  keyboardOpen: boolean;
}

export function visibleArea(windowWidth: number, windowHeight: number, viewport: VisualViewportLike | null): VisibleArea {
  const whole: VisibleArea = { width: windowWidth, height: windowHeight, top: 0, keyboardOpen: false };
  if (!viewport) return whole;
  const pinched = (viewport.scale ?? 1) > PINCH_SCALE_LIMIT;
  const shrink = windowHeight - viewport.height;
  if (pinched || shrink < KEYBOARD_MIN_SHRINK) return whole;
  return { width: viewport.width, height: viewport.height, top: Math.max(0, viewport.offsetTop), keyboardOpen: true };
}

export interface ViewportSource {
  addEventListener(type: "resize" | "scroll", listener: () => void): void;
  removeEventListener(type: "resize" | "scroll", listener: () => void): void;
}

export function followViewport(source: ViewportSource | null, onChange: () => void): () => void {
  if (!source) return () => {};
  source.addEventListener("resize", onChange);
  source.addEventListener("scroll", onChange);
  return () => {
    source.removeEventListener("resize", onChange);
    source.removeEventListener("scroll", onChange);
  };
}
