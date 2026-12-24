const PAGE_EVENTS = ["visibilitychange", "pointerdown", "keydown"] as const;
const CAPTURE = { capture: true } as const;
export const AUTOMATIC_TRIES = 3;
export const AUTOMATIC_TRY_WINDOW_MS = 10000;

export function keepAwake(context: AudioContext): () => void {
  const page = globalThis.document;
  const devices = globalThis.navigator?.mediaDevices;
  const tried: number[] = [];
  const isAsleep = (): boolean => !page?.hidden && context.state !== "running" && context.state !== "closed";
  const wake = (): void => {
    if (isAsleep()) context.resume().catch(() => undefined);
  };
  const wakeUnasked = (): void => {
    if (!isAsleep()) return;
    const now = Date.now();
    while (tried.length > 0 && now - tried[0]! >= AUTOMATIC_TRY_WINDOW_MS) tried.shift();
    if (tried.length >= AUTOMATIC_TRIES) return;
    tried.push(now);
    wake();
  };
  context.addEventListener?.("statechange", wakeUnasked);
  for (const type of PAGE_EVENTS) page?.addEventListener(type, wake, CAPTURE);
  devices?.addEventListener?.("devicechange", wakeUnasked);
  return () => {
    context.removeEventListener?.("statechange", wakeUnasked);
    for (const type of PAGE_EVENTS) page?.removeEventListener(type, wake, CAPTURE);
    devices?.removeEventListener?.("devicechange", wakeUnasked);
  };
}
