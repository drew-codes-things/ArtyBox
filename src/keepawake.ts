const PAGE_EVENTS = ["visibilitychange", "pointerdown", "keydown"] as const;
const CAPTURE = { capture: true } as const;

export function keepAwake(context: AudioContext): () => void {
  const page = globalThis.document;
  const devices = globalThis.navigator?.mediaDevices;
  const wake = (): void => {
    if (page?.hidden || context.state === "running" || context.state === "closed") return;
    context.resume().catch(() => undefined);
  };
  context.addEventListener?.("statechange", wake);
  for (const type of PAGE_EVENTS) page?.addEventListener(type, wake, CAPTURE);
  devices?.addEventListener?.("devicechange", wake);
  return () => {
    context.removeEventListener?.("statechange", wake);
    for (const type of PAGE_EVENTS) page?.removeEventListener(type, wake, CAPTURE);
    devices?.removeEventListener?.("devicechange", wake);
  };
}
