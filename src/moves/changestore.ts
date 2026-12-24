import { readChange, showsNothing, writeChange, type ChangeTarget, type OutfitChange } from "../addons/change";

export const CHANGES_KEY = "artybox.changes";

type ChangeStorage = Pick<Storage, "getItem" | "setItem">;
type SavedChanges = Record<string, unknown>;

function savedChanges(storage: ChangeStorage): SavedChanges {
  try {
    const saved: unknown = JSON.parse(storage.getItem(CHANGES_KEY) ?? "{}");
    return saved !== null && typeof saved === "object" && !Array.isArray(saved) ? (saved as SavedChanges) : {};
  } catch {
    return {};
  }
}

function keepChanges(storage: ChangeStorage, changes: SavedChanges): boolean {
  try {
    storage.setItem(CHANGES_KEY, JSON.stringify(changes));
  } catch {
    return false;
  }
  return true;
}

function ownChange(storage: ChangeStorage, key: string): OutfitChange | null | undefined {
  const saved = savedChanges(storage);
  if (!Object.hasOwn(saved, key)) return undefined;
  if (saved[key] === null) return null;
  const reading = readChange(saved[key]);
  return "change" in reading ? reading.change : undefined;
}

export function hasOwnChange(storage: ChangeStorage, target: ChangeTarget): boolean {
  return ownChange(storage, target.key) !== undefined;
}

export function chosenChange(storage: ChangeStorage, target: ChangeTarget): OutfitChange | null {
  const own = ownChange(storage, target.key);
  return own === undefined ? target.original : own;
}

export function saveChange(storage: ChangeStorage, target: ChangeTarget, change: OutfitChange): boolean {
  return keepChanges(storage, { ...savedChanges(storage), [target.key]: showsNothing(change) ? null : writeChange(change) });
}

export function forgetChange(storage: ChangeStorage, target: ChangeTarget): boolean {
  const { [target.key]: _forgotten, ...others } = savedChanges(storage);
  return keepChanges(storage, others);
}
