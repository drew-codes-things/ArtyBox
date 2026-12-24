import type { RoomConfig } from "../config";
import { LatestOnly } from "../latest";
import type { AddonLibrary } from "./library";
import { MAX_SERVER_LIST_BYTES, fetchServerOffer, type ServerAnswer, type ServerOffer } from "./server";

const NOTHING: ServerOffer = { animations: [], items: [], skipped: [] };
const MAX_NAMES_SHOWN = 5;
const BYTES_PER_MB = 1024 * 1024;
const RETRY = "Open this panel again to retry.";

type ServedState = { kind: "unasked" } | { kind: "waiting" } | { kind: "asking" } | ServerAnswer;
type Named = { id: string; name: string };

function without<Entry extends Named>(served: Entry[], own: readonly Named[]): Entry[] {
  const ownIds = new Set(own.map((entry) => entry.id));
  return served.filter((entry) => !ownIds.has(entry.id));
}

export function unclaimedBy(library: AddonLibrary, offer: ServerOffer): ServerOffer {
  return { ...offer, animations: without(offer.animations, library.animations), items: without(offer.items, library.items) };
}

export function withServed(library: AddonLibrary, offer: ServerOffer): AddonLibrary {
  const free = unclaimedBy(library, offer);
  const items = [...library.items, ...free.items];
  const itemIds = new Set(items.map((item) => item.id));
  const completed = library.outfitsWithoutItems.filter(({ outfit }) => outfit.itemIds.every((id) => itemIds.has(id)));
  const settledNotes = new Set(completed.map(({ note }) => note));
  return {
    ...library,
    animations: [...library.animations, ...free.animations],
    items,
    outfits: [...library.outfits, ...completed.map(({ outfit }) => outfit)],
    skipped: library.skipped.filter((entry) => !settledNotes.has(entry)),
  };
}

export function counted(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function doubledSentence(library: AddonLibrary, offer: ServerOffer): string {
  const free = unclaimedBy(library, offer);
  const kept = new Set<Named>([...free.items, ...free.animations]);
  const names = [...offer.items, ...offer.animations].filter((entry) => !kept.has(entry)).map((entry) => entry.name);
  if (names.length === 0) return "";
  const hidden = names.length - MAX_NAMES_SHOWN;
  const shown = names.slice(0, MAX_NAMES_SHOWN).join(", ");
  return ` Also in your folder, so the folder's is used: ${shown}${hidden > 0 ? ` and ${hidden} more` : ""}.`;
}

function offerSentence(library: AddonLibrary, offer: ServerOffer): string {
  if (offer.items.length + offer.animations.length === 0) return "The server offers no items or animations.";
  return `On the server: ${counted(offer.items.length, "item")}, ${counted(offer.animations.length, "animation")}.${doubledSentence(library, offer)}`;
}

export class ServedAddons {
  private state: ServedState = { kind: "unasked" };
  private readonly checks = new LatestOnly();
  private listing = new AbortController();
  private downloads = new AbortController();

  constructor(
    private readonly server: () => Promise<RoomConfig | null>,
    private readonly changed: () => void,
  ) {}

  get offer(): ServerOffer {
    return this.state.kind === "offer" ? this.state.offer : NOTHING;
  }

  async ask(): Promise<void> {
    if (["waiting", "asking", "offer"].includes(this.state.kind)) return;
    const check = this.checks.begin();
    this.become({ kind: "waiting" });
    const config = await this.server();
    if (!this.checks.isLatest(check)) return;
    if (!config) {
      this.become({ kind: "unasked" });
      return;
    }
    this.become({ kind: "asking" });
    const answer = await fetchServerOffer(config, () => this.downloads.signal, this.listing.signal);
    if (this.checks.isLatest(check)) this.become(answer);
  }

  forget(): void {
    this.checks.begin();
    this.listing.abort();
    this.listing = new AbortController();
    this.stopDownloads();
    this.become({ kind: "unasked" });
  }

  stopDownloads(): void {
    this.downloads.abort();
    this.downloads = new AbortController();
  }

  note(library: AddonLibrary): string {
    const { state } = this;
    if (state.kind === "asking") return "Asking the server for its items and animations.";
    if (state.kind === "offer") return offerSentence(library, state.offer);
    if (state.kind === "unavailable") return "This server does not offer items and animations. A newer version of Arty does.";
    if (state.kind === "refused") return "The server did not accept the key for its items and animations.";
    if (state.kind === "failed") return `The server could not list its items and animations: it answered HTTP ${state.status}. ${RETRY}`;
    if (state.kind === "tooLong") return `The server's list of items and animations is larger than ${MAX_SERVER_LIST_BYTES / BYTES_PER_MB} MB, so it was not read. ${RETRY}`;
    if (state.kind === "silent") return `The connection to the server was lost, so its items and animations are not listed. ${RETRY}`;
    return "";
  }

  private become(state: ServedState): void {
    this.state = state;
    this.changed();
  }
}
