import { EXAMPLE_MOVES } from "./examples";
import { parseMove, type Move } from "./format";

export const MOVES_KEY = "artybox.moves";
export const MAX_SAVED_MOVES = 20;

export type NamedMove = Move & { name: string };
export type SaveOutcome = "saved" | "name" | "full" | "unwritable";
type MoveStorage = Pick<Storage, "getItem" | "setItem">;

function namedMove(entry: unknown): NamedMove | null {
  const move = parseMove(entry);
  return move?.name === undefined ? null : (move as NamedMove);
}

function storedList(storage: MoveStorage): unknown[] {
  try {
    const list: unknown = JSON.parse(storage.getItem(MOVES_KEY) ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function sameName(first: string, second: string): boolean {
  return first.toLowerCase() === second.toLowerCase();
}

export function readSavedMoves(storage: MoveStorage): NamedMove[] {
  return storedList(storage)
    .map(namedMove)
    .filter((move) => move !== null)
    .slice(0, MAX_SAVED_MOVES);
}

export function saveMove(storage: MoveStorage, name: string, move: Move): SaveOutcome {
  const named = namedMove({ name: name.trim(), steps: move.steps });
  if (!named || EXAMPLE_MOVES.some((example) => sameName(example.name, named.name))) return "name";
  const others = readSavedMoves(storage).filter((saved) => !sameName(saved.name, named.name));
  if (others.length >= MAX_SAVED_MOVES) return "full";
  try {
    storage.setItem(MOVES_KEY, JSON.stringify([...others, named]));
  } catch {
    return "unwritable";
  }
  return "saved";
}

export function deleteMove(storage: MoveStorage, name: string): boolean {
  try {
    storage.setItem(MOVES_KEY, JSON.stringify(readSavedMoves(storage).filter((saved) => saved.name !== name)));
  } catch {
    return false;
  }
  return true;
}
