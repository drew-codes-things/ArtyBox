import type { AddonLibrary, AddonOutfit } from "./library";
import { NODE_NAME_MATCH_VERSION } from "./format";
import type { VisibilityRules } from "./outfit";
import type { SavedSetup } from "./setup";

export interface SetupPlan {
  avatarId: string | null;
  outfitId: string | null;
  itemIds: string[];
  notes: string[];
}

export function outfitsFor(library: AddonLibrary, avatarId: string | null): AddonOutfit[] {
  if (avatarId === null) return [];
  return library.outfits.filter((outfit) => outfit.avatarId === avatarId);
}

export function defaultOutfitFor(library: AddonLibrary, avatarId: string | null): AddonOutfit | null {
  const defaultId = library.avatars.find((avatar) => avatar.id === avatarId)?.defaultOutfitId ?? null;
  return outfitsFor(library, avatarId).find((outfit) => outfit.id === defaultId) ?? null;
}

export function visibilityRules(outfit: AddonOutfit, formatVersion: number | null): VisibilityRules {
  return {
    showMeshes: outfit.showMeshes,
    hideMeshes: outfit.hideMeshes,
    showMaterials: outfit.showMaterials,
    hideMaterials: outfit.hideMaterials,
    matchNodeNames: (formatVersion ?? 1) >= NODE_NAME_MATCH_VERSION,
  };
}

export function planSetup(library: AddonLibrary, setup: SavedSetup, currentAvatarId: string | null): SetupPlan {
  const notes: string[] = [];
  let avatarId: string | null = null;
  if (setup.avatar !== null) {
    if (library.avatars.some((avatar) => avatar.id === setup.avatar)) avatarId = setup.avatar;
    else notes.push(`The character ${setup.avatar} is not in the chosen add-on folder.`);
  }
  let outfitId: string | null = null;
  if (setup.outfit !== null) {
    if (outfitsFor(library, avatarId ?? currentAvatarId).some((outfit) => outfit.id === setup.outfit)) outfitId = setup.outfit;
    else notes.push(`The outfit ${setup.outfit} is not available for the chosen character.`);
  }
  const itemIds: string[] = [];
  for (const id of setup.items) {
    if (library.items.some((item) => item.id === id)) itemIds.push(id);
    else notes.push(`The item ${id} is not in the chosen add-on folder.`);
  }
  return { avatarId, outfitId, itemIds, notes };
}
