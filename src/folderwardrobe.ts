import type { VisibilityRules } from "./addons/outfit";
import type { WearableOutfit } from "./cues/outfitask";

export interface FolderOutfitChoice {
  id: string;
  name: string;
  rules: VisibilityRules;
}

export interface WardrobeAvatar {
  readonly modelGeneration: number;
  applyVisibilityRules(rules: VisibilityRules): void;
}

export class FolderWardrobe {
  private outfits: readonly FolderOutfitChoice[] = [];
  private generation = -1;
  private wornRules: VisibilityRules | null = null;

  fill(outfits: readonly FolderOutfitChoice[], generation: number, worn: VisibilityRules | null): void {
    this.outfits = outfits;
    this.generation = generation;
    this.wornRules = worn;
  }

  find(id: string, avatar: WardrobeAvatar): WearableOutfit | null {
    if (avatar.modelGeneration !== this.generation) return null;
    const outfit = this.outfits.find((entry) => entry.id === id);
    if (!outfit || JSON.stringify(outfit.rules) === JSON.stringify(this.wornRules)) return null;
    return {
      name: outfit.name,
      wear: () => {
        avatar.applyVisibilityRules(outfit.rules);
        this.wornRules = outfit.rules;
      },
    };
  }
}
