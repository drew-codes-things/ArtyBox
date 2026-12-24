import type { AddonFile } from "./files";
import type { OutfitChange } from "./change";
import type { ItemAttach, ManifestOutfit, OutfitWithoutItems, SkippedEntry } from "./manifest";

export interface AddonAvatar {
  id: string;
  name: string;
  file: AddonFile;
  thumbnail: AddonFile | null;
  defaultOutfitId: string | null;
}

export interface AddonAnimation {
  id: string;
  name: string;
  credit?: string;
  file: AddonFile;
}

export interface AddonItem {
  id: string;
  name: string;
  credit?: string;
  file: AddonFile;
  thumbnail: AddonFile | null;
  attach: ItemAttach;
  change: OutfitChange | null;
}

export type AddonOutfit = ManifestOutfit;

export interface AddonLibrary {
  source: "manifest" | "folders";
  version: number | null;
  avatars: AddonAvatar[];
  animations: AddonAnimation[];
  items: AddonItem[];
  outfits: AddonOutfit[];
  outfitsWithoutItems: OutfitWithoutItems[];
  skipped: SkippedEntry[];
}

export function emptyLibrary(): AddonLibrary {
  return { source: "folders", version: null, avatars: [], animations: [], items: [], outfits: [], outfitsWithoutItems: [], skipped: [] };
}

export function libraryIsEmpty(library: AddonLibrary): boolean {
  return library.avatars.length + library.animations.length + library.items.length === 0;
}
