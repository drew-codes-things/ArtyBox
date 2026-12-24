import { ID_PATTERN } from "./addons/format";
import type { ChangeTarget } from "./addons/change";
import type { VisibilityRules } from "./addons/outfit";
import { CUE_LIMITS } from "./cues/protocol";
import type { WearableOutfit } from "./cues/outfitask";

export interface FolderOutfitChoice {
  id: string;
  name: string;
  rules: VisibilityRules;
  target: ChangeTarget;
}

export type ChangePlayer = (target: ChangeTarget, swap: () => void) => void;

const SWAP_AT_ONCE: ChangePlayer = (_target, swap) => swap();

function hasSameRules(one: VisibilityRules, other: VisibilityRules | null): boolean {
  return JSON.stringify(one) === JSON.stringify(other);
}

export interface WardrobeAvatar {
  readonly modelGeneration: number;
  applyVisibilityRules(rules: VisibilityRules): void;
}

export class FolderWardrobe {
  private outfits: readonly FolderOutfitChoice[] = [];
  private generation = -1;
  private wornRules: VisibilityRules | null = null;
  private chosenRules: VisibilityRules | null = null;

  constructor(private readonly play: ChangePlayer = SWAP_AT_ONCE) {}

  fill(outfits: readonly FolderOutfitChoice[], generation: number, worn: VisibilityRules | null): void {
    this.outfits = outfits;
    this.generation = generation;
    this.wornRules = worn;
    this.chosenRules = worn;
  }

  ids(generation: number): string[] {
    if (generation !== this.generation) return [];
    return this.outfits
      .map((outfit) => outfit.id)
      .filter((id) => ID_PATTERN.test(id))
      .slice(0, CUE_LIMITS.maxOutfitIdsSent);
  }

  changeTargets(generation: number): ChangeTarget[] {
    return generation === this.generation ? this.outfits.map((outfit) => outfit.target) : [];
  }

  find(id: string, avatar: WardrobeAvatar): WearableOutfit | null {
    if (avatar.modelGeneration !== this.generation) return null;
    const outfit = this.outfits.find((entry) => entry.id === id);
    if (!outfit || (hasSameRules(outfit.rules, this.wornRules) && hasSameRules(outfit.rules, this.chosenRules))) return null;
    return {
      name: outfit.name,
      wear: () => {
        this.chosenRules = outfit.rules;
        this.play(outfit.target, () => {
          if (avatar.modelGeneration !== this.generation) return;
          avatar.applyVisibilityRules(outfit.rules);
          this.wornRules = outfit.rules;
        });
      },
    };
  }
}
