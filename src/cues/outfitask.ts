export interface WearableOutfit {
  name: string;
  wear(): void;
}

export interface OutfitAskElements {
  box: Pick<HTMLElement, "hidden">;
  question: { textContent: string | null };
  accept: Pick<HTMLButtonElement, "addEventListener">;
  decline: Pick<HTMLButtonElement, "addEventListener">;
}

export class OutfitAsk {
  private asked: { id: string; name: string } | null = null;

  constructor(
    private readonly elements: OutfitAskElements,
    private readonly find: (id: string) => WearableOutfit | null,
  ) {
    elements.accept.addEventListener("click", () => this.accept());
    elements.decline.addEventListener("click", () => this.dismiss());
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
    this.asked = null;
    this.elements.box.hidden = true;
    this.elements.question.textContent = "";
  }

  private accept(): void {
    const asked = this.asked;
    this.dismiss();
    if (!asked) return;
    const outfit = this.find(asked.id);
    if (outfit?.name === asked.name) outfit.wear();
  }
}
