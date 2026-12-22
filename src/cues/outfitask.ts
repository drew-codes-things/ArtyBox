export interface WearableOutfit {
  name: string;
  wear(): void;
}

type Focusable = Pick<HTMLElement, "focus">;

export interface OutfitAskElements {
  box: Pick<HTMLElement, "hidden" | "contains" | "addEventListener"> & { ownerDocument: { readonly activeElement: Element | null } };
  question: { textContent: string | null };
  accept: Pick<HTMLButtonElement, "addEventListener">;
  decline: Pick<HTMLButtonElement, "addEventListener">;
  fallback: Focusable;
}

export class OutfitAsk {
  private asked: { id: string; name: string } | null = null;
  private cameFrom: (EventTarget & Partial<Focusable>) | null = null;

  constructor(
    private readonly elements: OutfitAskElements,
    private readonly find: (id: string) => WearableOutfit | null,
  ) {
    elements.accept.addEventListener("click", () => this.accept());
    elements.decline.addEventListener("click", () => this.dismiss());
    elements.box.addEventListener("focusin", ({ relatedTarget }) => {
      if (!elements.box.contains(relatedTarget as Node | null)) this.cameFrom = relatedTarget;
    });
  }

  ask(id: string): boolean {
    const outfit = this.find(id);
    if (!outfit) return false;
    this.asked = { id, name: outfit.name };
    this.elements.box.hidden = false;
    this.elements.question.textContent = `Change into the outfit "${outfit.name}"?`;
    return true;
  }

  dismiss(): void {
    const { box } = this.elements;
    const hadFocus = box.contains(box.ownerDocument.activeElement);
    this.asked = null;
    box.hidden = true;
    this.elements.question.textContent = "";
    if (hadFocus) this.giveFocusBack();
  }

  private giveFocusBack(): void {
    const previous = this.cameFrom;
    previous?.focus?.();
    if (!previous || this.elements.box.ownerDocument.activeElement !== previous) this.elements.fallback.focus();
  }

  private accept(): void {
    const asked = this.asked;
    this.dismiss();
    if (!asked) return;
    const outfit = this.find(asked.id);
    if (outfit?.name === asked.name) outfit.wear();
  }
}
