import { CHANGE_ANIMATION_PATTERN } from "./format";
import { parseMove, type Move } from "../moves/format";

export const COVER_EFFECTS = ["none", "turn", "fade", "sparkle"] as const;
export type CoverEffect = (typeof COVER_EFFECTS)[number];

export const CHANGE_LIMITS = { minSeconds: 1, maxSeconds: 10, minSwapAt: 0.25, maxSwapAt: 0.75 } as const;
export const CHANGE_DEFAULTS = { seconds: 2, swapAt: 0.5 } as const;

export interface OutfitChange {
  animationId: string | null;
  move: Move | null;
  seconds: number;
  swapAt: number;
  cover: CoverEffect;
}

export interface ChangeTarget {
  key: string;
  label: string;
  original: OutfitChange | null;
}

export type ChangeReading = { change: OutfitChange } | { problem: string };

type Raw = Record<string, unknown>;

export function outfitTarget(outfit: { id: string; name: string; avatarId: string; change: OutfitChange | null }): ChangeTarget {
  return { key: `outfit:${outfit.avatarId}/${outfit.id}`, label: `Outfit: ${outfit.name}`, original: outfit.change };
}

export function itemTarget(item: { id: string; name: string; change: OutfitChange | null }): ChangeTarget {
  return { key: `item:${item.id}`, label: `Item: ${item.name}`, original: item.change };
}

function isWithin(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && value >= min && value <= max;
}

function isCover(value: unknown): value is CoverEffect {
  return (COVER_EFFECTS as readonly unknown[]).includes(value);
}

export function readChange(raw: unknown): ChangeReading {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return { problem: "change must be an object." };
  const { animation, move: rawMove, seconds = CHANGE_DEFAULTS.seconds, swapAt = CHANGE_DEFAULTS.swapAt, cover = "none" } = raw as Raw;
  if (animation !== undefined && rawMove !== undefined) return { problem: "change may name an animation or a move, not both." };
  if (animation !== undefined && (typeof animation !== "string" || !CHANGE_ANIMATION_PATTERN.test(animation))) return { problem: "change.animation must be the id of an animation." };
  const move = rawMove === undefined ? null : parseMove(rawMove);
  if (rawMove !== undefined && move === null) return { problem: "change.move is not a move ArtyBox can use." };
  const { minSeconds, maxSeconds, minSwapAt, maxSwapAt } = CHANGE_LIMITS;
  if (!isWithin(seconds, minSeconds, maxSeconds)) return { problem: `change.seconds must be a number from ${minSeconds} to ${maxSeconds}.` };
  if (!isWithin(swapAt, minSwapAt, maxSwapAt)) return { problem: `change.swapAt must be a number from ${minSwapAt} to ${maxSwapAt}.` };
  if (!isCover(cover)) return { problem: `change.cover must be one of ${COVER_EFFECTS.join(", ")}.` };
  return { change: { animationId: animation ?? null, move, seconds, swapAt, cover } };
}

export function writeChange({ animationId, move, seconds, swapAt, cover }: OutfitChange): Raw {
  return { ...(animationId === null ? {} : { animation: animationId }), ...(move === null ? {} : { move }), seconds, swapAt, cover };
}

export function showsNothing(change: OutfitChange): boolean {
  return change.animationId === null && change.move === null && change.cover === "none";
}

export function withKnownAnimation(change: OutfitChange, isKnown: (id: string) => boolean): OutfitChange {
  return change.animationId === null || isKnown(change.animationId) ? change : { ...change, animationId: null };
}
