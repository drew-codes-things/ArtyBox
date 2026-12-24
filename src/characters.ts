import { pathKey } from "./addons/format";
import { AddonFormatError, keepOutfitsWithKnownTargets, parseManifest, type ParsedManifest, type SkippedEntry } from "./addons/manifest";
import type { VisibilityRules } from "./addons/outfit";
import { outfitTarget, withKnownAnimation } from "./addons/change";
import { isStarterId } from "./starterpack";
import { visibilityRules } from "./addons/switcher";
import type { FolderOutfitChoice } from "./folderwardrobe";
import type { CharacterList, ListedCharacter } from "./hosted";

export const CHARACTER_CHOICE_KEY = "artybox.character";
const TOO_BIG_FOR_DEVICE = "too big for this device";
const TOO_BIG = "too big";

export interface CharacterChoice {
  value: string;
  label: string;
  disabled: boolean;
}

function fits(character: ListedCharacter, maxBytes: number): boolean {
  return character.size <= maxBytes;
}

export function characterChoices(list: CharacterList, maxBytes: number): CharacterChoice[] {
  const listed = list.characters.map((character) =>
    fits(character, maxBytes)
      ? { value: character.id, label: character.name, disabled: false }
      : { value: character.id, label: `${character.name} (${TOO_BIG_FOR_DEVICE})`, disabled: true },
  );
  const skipped = list.skipped.map((entry) => ({ value: "", label: `${entry.name} (${TOO_BIG})`, disabled: true }));
  return [...listed, ...skipped];
}

export function chosenCharacter(list: CharacterList, maxBytes: number, savedId: string | null): ListedCharacter | null {
  const usable = list.characters.filter((character) => fits(character, maxBytes));
  return usable.find((character) => character.id === savedId) ?? usable[0] ?? null;
}

export interface FolderOutfit {
  rules: VisibilityRules | null;
  problem: string | null;
}

const SHOW_EVERYTHING: FolderOutfit = { rules: null, problem: null };

function readFolderManifest(raw: unknown): ParsedManifest | string {
  try {
    return parseManifest(raw);
  } catch (error) {
    if (error instanceof AddonFormatError) return error.message;
    throw error;
  }
}

export function folderOutfitRules(list: CharacterList, character: ListedCharacter): FolderOutfit {
  if (list.manifest === null || character.file === null) return SHOW_EVERYTHING;
  const parsed = readFolderManifest(list.manifest);
  if (typeof parsed === "string") return { rules: null, problem: `The outfit list on this Arty was not used: ${parsed}` };
  const wanted = pathKey(character.file);
  const avatar = parsed.avatars.find((entry) => pathKey(entry.file) === wanted);
  if (!avatar || avatar.defaultOutfitId === null) return SHOW_EVERYTHING;
  const skipped: SkippedEntry[] = [];
  const ownOutfits = parsed.outfits.filter((outfit) => outfit.avatarId === avatar.id && outfit.id === avatar.defaultOutfitId);
  const outfit = keepOutfitsWithKnownTargets(ownOutfits, [avatar], [], skipped)[0];
  if (outfit) return { rules: visibilityRules(outfit, parsed.version), problem: null };
  const reason = skipped[0]?.reason ?? `The default outfit ${avatar.defaultOutfitId} is not an outfit of this character.`;
  return { rules: null, problem: `${character.name} is shown with every outfit: ${reason}` };
}

export function folderOutfits(list: CharacterList, character: ListedCharacter): FolderOutfitChoice[] {
  if (list.manifest === null || character.file === null) return [];
  const parsed = readFolderManifest(list.manifest);
  if (typeof parsed === "string") return [];
  const wanted = pathKey(character.file);
  const avatar = parsed.avatars.find((entry) => pathKey(entry.file) === wanted);
  if (!avatar) return [];
  const ownOutfits = parsed.outfits.filter((outfit) => outfit.avatarId === avatar.id);
  return keepOutfitsWithKnownTargets(ownOutfits, [avatar], [], []).map((outfit) => ({
    id: outfit.id,
    name: outfit.name,
    rules: visibilityRules(outfit, parsed.version),
    target: outfitTarget({ ...outfit, change: outfit.change && withKnownAnimation(outfit.change, isStarterId) }),
  }));
}

export type StageEntry = { kind: "nothing" } | { kind: "other" } | { kind: "folder"; id: string };

export interface PickSink {
  showPick(id: string): void;
  savePick(id: string): void;
}

const NO_PICK = "";

export class CharacterStage {
  private newest = 0;
  private newestFailed = false;
  private shown: StageEntry = { kind: "nothing" };

  constructor(private readonly sink: PickSink) {}

  started(ticket: number): void {
    this.newest = ticket;
    this.newestFailed = false;
  }

  adopted(ticket: number, entry: StageEntry): void {
    this.shown = entry;
    const newerStillLoading = ticket !== this.newest && !this.newestFailed;
    if (!newerStillLoading) this.showShownCharacter();
  }

  failed(ticket: number): void {
    if (ticket !== this.newest) return;
    this.newestFailed = true;
    this.showShownCharacter();
  }

  private showShownCharacter(): void {
    if (this.shown.kind === "folder") {
      this.sink.showPick(this.shown.id);
      this.sink.savePick(this.shown.id);
    } else if (this.shown.kind === "other") {
      this.sink.showPick(NO_PICK);
    }
  }
}
