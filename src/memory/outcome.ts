import { hasSameWords, type ChangeAnswer, type Fact, type FactList, type MemoryChange } from "./feed";

export type SettledAnswer = Exclude<ChangeAnswer, { kind: "refused" }>;

export interface Outcome {
  message: string;
  isMade: boolean;
  undo: "renewed" | "spent" | "kept";
}

const REQUEST_TIMEOUT = 408;
const FIRST_GATEWAY_STATUS = 502;
const SPENT_BY: readonly SettledAnswer["kind"][] = ["changed", "gone", "unoffered", "conflict"];

const DONE: Record<MemoryChange["kind"], string> = { edit: "Changed.", forget: "Forgotten.", undo: "Undone." };
const DONE_UNCONFIRMED: Record<MemoryChange["kind"], string> = {
  edit: "Arty did not confirm it, but the fact says your words now.",
  forget: "Arty did not confirm it, but the fact is gone now.",
  undo: "Arty did not confirm it, but the fact is back as it was.",
};
const NOT_DONE: Record<MemoryChange["kind"], string> = {
  edit: "Arty answered, but the fact still says something else, so your words were not saved.",
  forget: "Arty answered, but the fact is still there, so it was not forgotten.",
  undo: "Arty answered, but the fact is not back as it was, so it was not undone.",
};
const CHANGED_MEANWHILE: Record<MemoryChange["kind"], string> = {
  edit: "It was changed meanwhile, so your words were not saved. The list shows what it says now.",
  forget: "It was changed meanwhile, so it was not forgotten. The list shows what it says now.",
  undo: "It was changed meanwhile, so it was not undone.",
};
const ALREADY_SAVED = "Arty already remembers those words";
const ALREADY_GONE = "That was already gone, so nothing was changed. If it was reworded elsewhere, the list shows it in its new words.";
const DRAFT_WITHOUT_FACT = "That fact is gone, so your words were not saved. It was forgotten, or reworded elsewhere and is in the list as a new fact. Your words are still in the list to copy.";
const UNDO_TOO_LATE = "That can no longer be undone. Arty keeps an undo for 10 minutes, and loses it at the next change or when it restarts.";
const UNOFFERED = "Arty does not offer that, so nothing was changed.";
const BEYOND_THE_LIST = "It may or may not have been changed: the list is too long to show it.";
export const UNSEEN_RESULT = "It may or may not have been changed. The list could not be read again, so it is the one from before.";

export function isUnclear(answer: SettledAnswer): boolean {
  return answer.kind === "silent" || (answer.kind === "failed" && (answer.status === REQUEST_TIMEOUT || answer.status >= FIRST_GATEWAY_STATUS));
}

function whyNotMade(change: MemoryChange, before: Fact, answer: SettledAnswer, now: Fact | undefined, isOutOfSight: boolean): string {
  if (isOutOfSight) return BEYOND_THE_LIST;
  if (change.kind === "edit" && !now) return DRAFT_WITHOUT_FACT;
  if (answer.kind === "doubled") return `${ALREADY_SAVED}${before.entity ? ` about ${before.entity}` : ""}, so they were not saved again.`;
  if (answer.kind === "changed") return NOT_DONE[change.kind];
  if (answer.kind === "conflict" || (change.kind !== "undo" && now && now.version !== before.version)) return CHANGED_MEANWHILE[change.kind];
  if (answer.kind === "gone" && change.kind === "undo") return UNDO_TOO_LATE;
  if (answer.kind === "gone" || answer.kind === "unoffered") return UNOFFERED;
  const reason = answer.kind === "silent" ? "No answer" : `Arty answered HTTP ${answer.status}`;
  if (isUnclear(answer)) return `${reason}, so it may or may not have been changed. For now the list shows no change.`;
  return `Not changed: ${reason}.`;
}

function undoAfter(change: MemoryChange, answer: SettledAnswer, isMade: boolean, hasMoved: boolean): Outcome["undo"] {
  if (change.kind === "undo") return isMade || SPENT_BY.includes(answer.kind) ? "spent" : "kept";
  return isMade || (answer.kind === "changed" && hasMoved) ? "renewed" : "kept";
}

export function outcomeOf(change: MemoryChange, before: Fact, answer: SettledAnswer, list: FactList): Outcome {
  const now = list.facts.find(({ id }) => id === before.id);
  const isListed = list.listedIds.has(before.id);
  const isConfirmed = answer.kind === "changed";
  const isOutOfSight = !isListed && list.isCut && !(change.kind === "forget" && isConfirmed);
  const wantedText = change.kind === "edit" ? change.text : before.text;
  const isMade = !isOutOfSight && (change.kind === "forget" ? !isListed : now !== undefined && hasSameWords(now.text, wantedText));
  const undo = undoAfter(change, answer, isMade, now?.version !== before.version);
  if (!isMade) return { message: whyNotMade(change, before, answer, now, isOutOfSight), isMade, undo };
  if (change.kind === "forget" && answer.kind === "gone") return { message: ALREADY_GONE, isMade, undo };
  return { message: isConfirmed ? DONE[change.kind] : DONE_UNCONFIRMED[change.kind], isMade, undo };
}
