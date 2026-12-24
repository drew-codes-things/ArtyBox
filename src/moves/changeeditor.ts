import { CHANGE_DEFAULTS, CHANGE_LIMITS, type ChangeTarget, type CoverEffect, type OutfitChange } from "../addons/change";
import { chosenChange, forgetChange, hasOwnChange, saveChange } from "./changestore";
import { EXAMPLE_MOVES } from "./examples";
import { button, labelled, statusLine } from "./fields";
import type { Move } from "./format";
import { readSavedMoves } from "./store";

const TITLE = "Outfit changes";
const NOTHING_TO_EDIT = "Load a character with outfits or items from Add-ons first.";
const GETTING_READY = "Getting the change ready.";
const PREVIEWING = "Showing the change. The clothes stay as they are.";
const SAVED = "Saved in this browser.";
const BACK_TO_DEFAULT = "Back to the default.";
const NOT_SAVED = "Not saved: the storage of this browser is full or blocked.";
const OWN_CHANGE = "This is your own change.";
const DEFAULT_CHANGE = "This is the default.";
const NO_MOVEMENT = "none";
const PRESENT_MOVEMENT = "present";
const PERCENT = 100;
const SECONDS_STEP = 0.5;
const PERCENT_STEP = 5;
const COVER_LABELS: Record<CoverEffect, string> = { none: "No cover", turn: "Turn around", fade: "Fade", sparkle: "Sparkle" };

const PLAIN_CHANGE: OutfitChange = { animationId: null, move: null, cover: "none", ...CHANGE_DEFAULTS };

type Movement = Pick<OutfitChange, "animationId" | "move">;

export interface ChangesHost {
  targets(): ChangeTarget[];
  animations(): { id: string; name: string }[];
  preview(change: OutfitChange): Promise<string | null>;
}

export interface ChangeEditor {
  section: HTMLElement;
  refresh(): void;
}

function option(value: string, label: string): HTMLOptionElement {
  const made = document.createElement("option");
  made.value = value;
  made.textContent = label;
  return made;
}

function numberField(min: number, max: number, step: number): HTMLInputElement {
  const input = document.createElement("input");
  Object.assign(input, { type: "number", min: String(min), max: String(max), step: String(step) });
  return input;
}

function numberIn(input: HTMLInputElement, min: number, max: number): number | null {
  const value = input.value.trim() === "" ? NaN : Number(input.value);
  return value >= min && value <= max ? value : null;
}

function percentOf(share: number): number {
  return Number((share * PERCENT).toFixed(2));
}

function sameSteps(first: Move, second: Move): boolean {
  return JSON.stringify(first.steps) === JSON.stringify(second.steps);
}

export function setupChangeEditor(host: ChangesHost, storage: Pick<Storage, "getItem" | "setItem">): ChangeEditor {
  let targets: ChangeTarget[] = [];
  let movements = new Map<string, Movement>();

  const minPercent = percentOf(CHANGE_LIMITS.minSwapAt);
  const maxPercent = percentOf(CHANGE_LIMITS.maxSwapAt);
  const targetSelect = document.createElement("select");
  const movementSelect = document.createElement("select");
  const coverSelect = document.createElement("select");
  const secondsInput = numberField(CHANGE_LIMITS.minSeconds, CHANGE_LIMITS.maxSeconds, SECONDS_STEP);
  const swapInput = numberField(minPercent, maxPercent, PERCENT_STEP);
  const status = statusLine();
  status.className += " change-status";
  const fields = document.createElement("div");
  const empty = document.createElement("p");
  empty.className = "addons-note";
  empty.textContent = NOTHING_TO_EDIT;
  coverSelect.append(...Object.entries(COVER_LABELS).map(([value, label]) => option(value, label)));

  const say = (message: string): void => {
    status.textContent = message;
  };

  const chosenTarget = (): ChangeTarget | undefined => targets.find((target) => target.key === targetSelect.value);

  function fillMovements(present: Movement): void {
    const moves = [...readSavedMoves(storage), ...EXAMPLE_MOVES];
    const choices: [string, string, Movement][] = [
      [NO_MOVEMENT, "No movement", { animationId: null, move: null }],
      ...moves.map((move): [string, string, Movement] => [`move:${move.name}`, `Move: ${move.name}`, { animationId: null, move }]),
      ...host.animations().map(({ id, name }): [string, string, Movement] => [`animation:${id}`, `Animation: ${name}`, { animationId: id, move: null }]),
    ];
    const isPresent = ({ animationId, move }: Movement): boolean =>
      animationId === present.animationId && (move === null || present.move === null ? move === present.move : sameSteps(move, present.move));
    const shown = choices.find(([, , movement]) => isPresent(movement));
    if (!shown) choices.push([PRESENT_MOVEMENT, "The movement it has now", present]);
    movements = new Map(choices.map(([value, , movement]) => [value, movement]));
    movementSelect.replaceChildren(...choices.map(([value, label]) => option(value, label)));
    movementSelect.value = shown ? shown[0] : PRESENT_MOVEMENT;
  }

  function showChange(): void {
    const target = chosenTarget();
    if (!target) return;
    const change = chosenChange(storage, target) ?? PLAIN_CHANGE;
    fillMovements(change);
    secondsInput.value = String(change.seconds);
    swapInput.value = String(percentOf(change.swapAt));
    coverSelect.value = change.cover;
  }

  function refuse(input: HTMLInputElement, message: string): null {
    say(message);
    input.focus();
    return null;
  }

  function editedChange(): OutfitChange | null {
    const { minSeconds, maxSeconds } = CHANGE_LIMITS;
    const seconds = numberIn(secondsInput, minSeconds, maxSeconds);
    if (seconds === null) return refuse(secondsInput, `Type a length from ${minSeconds} to ${maxSeconds} seconds.`);
    const percent = numberIn(swapInput, minPercent, maxPercent);
    if (percent === null) return refuse(swapInput, `Type a swap moment from ${minPercent} to ${maxPercent} percent.`);
    return { ...(movements.get(movementSelect.value) ?? PLAIN_CHANGE), seconds, swapAt: percent / PERCENT, cover: coverSelect.value as CoverEffect };
  }

  async function preview(): Promise<void> {
    const change = editedChange();
    if (!change) return;
    say(GETTING_READY);
    say((await host.preview(change)) ?? PREVIEWING);
  }

  function save(): void {
    const target = chosenTarget();
    const change = target && editedChange();
    if (change) say(saveChange(storage, target, change) ? SAVED : NOT_SAVED);
  }

  function reset(): void {
    const target = chosenTarget();
    if (!target) return;
    if (!forgetChange(storage, target)) return say(NOT_SAVED);
    showChange();
    say(BACK_TO_DEFAULT);
  }

  function refresh(): void {
    const known = JSON.stringify(targets);
    targets = host.targets();
    fields.hidden = targets.length === 0;
    empty.hidden = targets.length > 0;
    if (JSON.stringify(targets) === known) {
      if (targets.length > 0) fillMovements(movements.get(movementSelect.value) ?? PLAIN_CHANGE);
      return;
    }
    const wanted = targetSelect.value;
    targetSelect.replaceChildren(...targets.map(({ key, label }) => option(key, label)));
    targetSelect.value = targets.some(({ key }) => key === wanted) ? wanted : (targets[0]?.key ?? "");
    showChange();
    say("");
  }

  targetSelect.addEventListener("change", () => {
    showChange();
    const target = chosenTarget();
    if (target) say(hasOwnChange(storage, target) ? OWN_CHANGE : DEFAULT_CHANGE);
  });

  const heading = document.createElement("h2");
  heading.textContent = TITLE;
  const buttons = document.createElement("div");
  buttons.className = "addons-actions";
  buttons.append(button("Preview change", () => void preview()), button("Save change", save), button("Back to the default", reset));
  fields.append(
    labelled("Outfit or item", targetSelect),
    labelled("Movement", movementSelect),
    labelled("Length in seconds", secondsInput),
    labelled("Swap after this percent of the length", swapInput),
    labelled("Cover", coverSelect),
    buttons,
  );
  const section = document.createElement("section");
  section.className = "addon-group";
  section.setAttribute("role", "group");
  section.setAttribute("aria-label", TITLE);
  section.append(heading, empty, fields, status);
  return { section, refresh };
}
