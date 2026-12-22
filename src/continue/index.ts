import "./continue.css";
import type { CarriedMessage } from "../brain";
import { askToContinue, button, showAllowedSites } from "./dialogs";
import { considerOffer, olderCount } from "./flow";
import { claimHandover } from "./handover";
import { Transcript, type TranscriptPlace } from "./transcript";
import { forgetOrigin, trustedOrigins } from "./trusted";

export interface ContinueHost extends TranscriptPlace {
  isPresent(): boolean;
  isOpen(): boolean;
  replace(messages: CarriedMessage[]): void;
  notify(message: string): void;
}

export interface Continuing {
  announce(): void;
  changed(): void;
  turnStarted(): void;
  menuOpened(): void;
  cleared(): void;
}

export function setupContinue(host: ContinueHost): Continuing {
  const handover = claimHandover(window, sessionStorage);
  let transcript: Transcript | null = null;
  let sites: HTMLButtonElement | null = null;

  const showSitesButton = (): void => {
    const any = trustedOrigins(localStorage).length > 0;
    if (!sites) {
      if (!any) return;
      sites = button("Allowed sites", () => showAllowedSites(() => trustedOrigins(localStorage), (origin) => forgetOrigin(localStorage, origin), closedSites));
      host.toggleAfter.after(sites);
    }
    sites.hidden = !any;
  };
  const closedSites = (): void => {
    showSitesButton();
    if (sites?.hidden) host.fallbackFocus.focus();
  };

  const take = (messages: CarriedMessage[], origin: string, omitted: number): void => {
    host.replace(messages);
    transcript ??= new Transcript(host);
    transcript.show(`Continued from ${origin}.${omitted > 0 ? ` Left out: ${olderCount(omitted)}.` : ""}`);
    host.fallbackFocus.focus();
  };

  showSitesButton();
  return {
    announce() {
      handover?.announce((offer) => {
        void considerOffer(offer, { store: localStorage, isPresent: host.isPresent, isOpen: host.isOpen, ask: askToContinue, take, notify: host.notify }).then(showSitesButton);
      });
    },
    changed: () => transcript?.refresh(),
    turnStarted: () => transcript?.close(),
    menuOpened: () => transcript?.close(),
    cleared: () => transcript?.clear(),
  };
}
