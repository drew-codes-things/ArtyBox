import type { KeyValueStore } from "../config";
import { CONTINUE_VERSION } from "./offer";

export const CONTINUE_HASH = "#continue";
export const USED_KEY = "artybox.continue-used";
export const OFFER_WINDOW_MS = 10_000;
export const READY_TYPE = "artybox.continue.ready";
export const OFFER_TYPE = "artybox.continue.offer";
export const TAKEN_TYPE = "artybox.continue.taken";
export const REFUSED_TYPE = "artybox.continue.refused";

const WEB_ORIGIN = /^https?:\/\/[^/]+$/;
const ANY_ORIGIN = "*";

export type Answer = "taken" | "refused";

export interface IncomingOffer {
  origin: string;
  data: Record<string, unknown>;
  reply(answer: Answer): void;
}

export interface HandoverPage {
  readonly opener: unknown;
  readonly self: unknown;
  readonly top: unknown;
  readonly location: { hash: string; pathname: string; search: string };
  readonly history: { readonly state: unknown; replaceState(state: unknown, title: string, url: string): void };
  addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
  removeEventListener(type: "message", listener: (event: MessageEvent) => void): void;
  setTimeout(run: () => void, ms: number): unknown;
}

export interface Handover {
  announce(onOffer: (offer: IncomingOffer) => void): void;
}

interface Opener {
  postMessage(message: unknown, targetOrigin: string): void;
}

export function isWebOrigin(origin: string): boolean {
  return WEB_ORIGIN.test(origin);
}

function isOffer(data: unknown): data is Record<string, unknown> {
  return data !== null && typeof data === "object" && (data as { type?: unknown }).type === OFFER_TYPE;
}

function answerer(opener: Opener, origin: string): IncomingOffer["reply"] {
  let answered = false;
  return (answer) => {
    if (answered) return;
    answered = true;
    opener.postMessage({ type: answer === "taken" ? TAKEN_TYPE : REFUSED_TYPE, version: CONTINUE_VERSION }, origin);
  };
}

function listen(page: HandoverPage, opener: Opener, onOffer: (offer: IncomingOffer) => void): void {
  const receive = (event: MessageEvent): void => {
    const { source, origin, data } = event;
    if ((source as unknown) !== opener || !isWebOrigin(origin) || !isOffer(data)) return;
    page.removeEventListener("message", receive);
    onOffer({ origin, data, reply: answerer(opener, origin) });
  };
  page.addEventListener("message", receive);
  page.setTimeout(() => page.removeEventListener("message", receive), OFFER_WINDOW_MS);
  opener.postMessage({ type: READY_TYPE, version: CONTINUE_VERSION }, ANY_ORIGIN);
}

export function claimHandover(page: HandoverPage, session: KeyValueStore): Handover | null {
  if (page.location.hash !== CONTINUE_HASH || !page.opener || page.top !== page.self) return null;
  if (session.getItem(USED_KEY) !== null) return null;
  const opener = page.opener as Opener;
  session.setItem(USED_KEY, "1");
  page.history.replaceState(page.history.state, "", page.location.pathname + page.location.search);
  let announced = false;
  return {
    announce(onOffer) {
      if (announced) return;
      announced = true;
      listen(page, opener, onOffer);
    },
  };
}
