import { codePointLength } from "../addons/format";
import type { RoomConfig } from "../config";
import { MAX_DRAFT_LENGTH, MAX_TEXT_LENGTH, describeDate, fetchFacts, fetchOffer, onOneLine, readableText, sendChange, type ChangeAnswer, type Fact, type FactList, type MemoryChange, type MemoryOffer } from "./feed";
import { UNSEEN_RESULT, isUnclear, outcomeOf, type Outcome, type SettledAnswer } from "./outcome";

const READING = "Reading what Arty remembers.";
const CHANGING = "Asking Arty to change it.";
const NOTHING = "Arty remembers nothing about you yet.";
const NO_TEXT = "Type what it should say, or use Forget.";
const TOO_LONG = `That is too long. Use at most ${MAX_TEXT_LENGTH} characters.`;
const UNREAD = "The list could not be read. Close this and open it again.";
const NOT_YOURS = "Memory cannot be opened in a shared or guest session.";
const NO_LONGER_YOURS = "Memory was closed, because this is a shared or guest session now.";
const CHANGE_UNSENT = "Your change was not sent.";
const CHANGE_UNMADE = "Your change was not made.";
const CHANGE_UNCLEAR = "Your change may not have been made.";
const CLOSED_BEFORE_SENDING = "Your change was not sent, because Memory was closed first.";
const DRAFT_LOST = "The words you typed were not saved.";
const REFUSED = "Arty refused to show its memory, so it was closed.";
const NOT_OFFERED = "Arty no longer offers its memory.";
const UNSEEN_FAILURE = "A change to Arty's memory may not have been made. Open Memory to check.";
const UNCHECKED = "Memory was closed, because Arty did not say whose session this is now.";
const UNSENT = "Nothing was sent, because Arty did not say whose session this is now. Try again.";
const UNOFFERED = "Arty no longer offers that, so nothing was sent.";
const ON_ONE_LINE = "Arty keeps a fact on one line, so the line breaks and tabs become spaces.";
const SAYS_NOW = "It was changed meanwhile. It says now:";
const DRAFT_ALONE = "This fact can no longer be changed. Your words were not saved:";

export interface MemoryElements {
  toggle: HTMLButtonElement;
  panel: HTMLElement;
}

export interface MemoryHost {
  config(): RoomConfig | null;
  settled(): Promise<void>;
  closedBecause(): string | null;
  notify(message: string): void;
}

export interface MemoryControls {
  connectionChanged(): void;
  lookAgain(): void;
  closePanel(): void;
  holdsUnsaved(): boolean;
}

export const NO_MEMORY: MemoryControls = { connectionChanged: () => undefined, lookAgain: () => undefined, closePanel: () => undefined, holdsUnsaved: () => false };

type Step = "typing" | "confirming edit" | "confirming forget" | "keeping draft";
type ChangeableFact = Fact & { version: string };

interface Handling {
  fact: ChangeableFact;
  step: Step;
  draft: string;
  isOvertaken: boolean;
}

interface Undo {
  token: string;
  before: Fact;
}

interface Row {
  parts: HTMLElement[];
  focus: HTMLElement | null;
}

interface Changing {
  kind: MemoryChange["kind"];
  isSent: boolean;
  answer: SettledAnswer | null;
}

interface Opened {
  config: RoomConfig;
  reading: AbortController;
  offer: MemoryOffer | null;
  list: FactList | null;
  handling: Handling | null;
  undo: Undo | null;
  returns: number;
  changing: Changing | null;
  isShut: boolean;
}

function button(text: string, onClick: () => void): HTMLButtonElement {
  const made = document.createElement("button");
  made.type = "button";
  made.textContent = text;
  made.addEventListener("click", onClick);
  return made;
}

function paragraph(className: string, text: string): HTMLParagraphElement {
  const made = document.createElement("p");
  made.className = className;
  made.textContent = text;
  return made;
}

function factText(text: string): HTMLParagraphElement {
  const made = paragraph("memory-text", text);
  made.setAttribute("dir", "auto");
  return made;
}

function isChangeable(fact: Fact | undefined): fact is ChangeableFact {
  return typeof fact?.version === "string";
}

function isTextBox(control: HTMLElement): control is HTMLTextAreaElement {
  return control.tagName === "TEXTAREA";
}

function handlingAfter(handling: Handling, list: FactList): Handling | null {
  const now = list.facts.find(({ id }) => id === handling.fact.id);
  const isSame = now?.version === handling.fact.version;
  if (handling.step === "confirming forget") return isSame ? handling : null;
  if (!isChangeable(now)) return { ...handling, step: "keeping draft" };
  return isSame && handling.step !== "keeping draft" ? handling : { ...handling, fact: now, step: "typing", isOvertaken: true };
}

function isUnmade(answer: SettledAnswer | null): boolean {
  return answer !== null && answer.kind !== "changed" && !isUnclear(answer);
}

function maySaveDraft({ kind, isSent, answer }: Changing): boolean {
  return kind === "edit" && isSent && !isUnmade(answer);
}

function losesDraft({ handling, changing }: Opened): boolean {
  if (!handling || handling.step === "confirming forget" || (changing && maySaveDraft(changing))) return false;
  return handling.draft !== handling.fact.text;
}

function whatBecameOf({ isSent, answer }: Changing): string[] {
  if (!isSent) return [CHANGE_UNSENT];
  if (isUnmade(answer)) return [CHANGE_UNMADE];
  return answer && isUnclear(answer) ? [CHANGE_UNCLEAR] : [];
}

function whatIsLost(session: Opened): string[] {
  return [...(session.changing ? whatBecameOf(session.changing) : []), ...(losesDraft(session) ? [DRAFT_LOST] : [])];
}

function maySend(change: MemoryChange, offer: MemoryOffer): boolean {
  if (change.kind === "edit") return offer.canEdit;
  return change.kind === "undo" || offer.canForget;
}

function originOf({ learnedAt, source }: Fact): string {
  return [learnedAt && `Learned ${describeDate(learnedAt)}.`, source && `From: ${source}`].filter(Boolean).join(" ");
}

function isolated(name: string): HTMLElement {
  const made = document.createElement("bdi");
  made.textContent = name;
  return made;
}

function withSubject(words: string, { entity }: Fact): string {
  return entity ? `${words} about ${entity}` : words;
}

function subjectLine({ entity }: Fact): HTMLElement[] {
  if (!entity) return [];
  const made = paragraph("addons-note memory-subject", "About ");
  made.append(isolated(entity));
  return [made];
}

function forgetQuestion({ entity }: Fact): HTMLElement {
  if (!entity) return paragraph("", "Forget this?");
  const made = paragraph("", "Forget this about ");
  made.append(isolated(entity), "?");
  return made;
}

function matches({ text, entity, source }: Fact, searched: string): boolean {
  return [text, entity ?? "", source ?? ""].some((part) => part.toLocaleLowerCase().includes(searched));
}

function summary({ facts, unreadable, isCut }: FactList, shown: number, isSearching: boolean): string {
  const count = isSearching ? `${shown} of ${facts.length} match.` : `${facts.length} remembered.`;
  return [
    facts.length === 0 && unreadable === 0 ? NOTHING : count,
    isCut && `Arty sent more than this list holds: only the first ${facts.length + unreadable} were read.`,
    unreadable > 0 && `${unreadable} could not be read.`,
  ].filter(Boolean).join(" ");
}

export function setupMemory(elements: MemoryElements, host: MemoryHost): MemoryControls {
  let opened: Opened | null = null;
  let check = 0;
  let isUnanswered = false;

  const search = document.createElement("input");
  Object.assign(search, { type: "search", className: "memory-search", autocomplete: "off" });
  const status = paragraph("addons-status memory-status", "");
  status.setAttribute("role", "status");
  const undoButton = button("Undo", () => {
    if (opened?.undo) void change(opened, { kind: "undo", undo: opened.undo.token }, opened.undo.before);
  });
  const list = document.createElement("ul");

  const say = (message: string): void => {
    status.textContent = message;
  };

  function shownFacts({ list: read, handling }: Opened): Fact[] {
    const searched = search.value.trim().toLocaleLowerCase();
    return (read?.facts ?? []).filter((fact) => fact.id === handling?.fact.id || matches(fact, searched));
  }

  function saySummary(session: Opened): void {
    if (session.list) say(summary(session.list, shownFacts(session).length, search.value.trim() !== ""));
  }

  function handle(session: Opened, handling: Handling | null): void {
    if (session.changing) return;
    const left = session.handling;
    session.handling = handling;
    const focused = show(session);
    if (!handling && left) (focused.get(left.fact.id) ?? search).focus();
    else if (handling) focused.get(handling.fact.id)?.focus();
  }

  function questionRow(session: Opened, fact: Fact, asked: HTMLElement[], yes: string, wanted: MemoryChange, no: Handling | null): Row {
    const box = document.createElement("div");
    box.className = "memory-question";
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", asked[0].textContent ?? "");
    const decline = button("No, keep it", () => handle(session, no));
    const actions = document.createElement("div");
    actions.className = "addons-actions";
    actions.append(button(yes, () => void change(session, wanted, fact)), decline);
    box.append(...asked, actions);
    return { parts: [factText(fact.text), box], focus: decline };
  }

  function review(session: Opened, handling: Handling): void {
    if (handling.draft.length > MAX_DRAFT_LENGTH) return say(TOO_LONG);
    const text = readableText(handling.draft);
    if (!text) return say(NO_TEXT);
    if (codePointLength(onOneLine(text)) > MAX_TEXT_LENGTH) return say(TOO_LONG);
    handle(session, onOneLine(text) === onOneLine(handling.fact.text) ? null : { ...handling, step: "confirming edit", draft: text });
  }

  function draftBox(handling: Handling): HTMLTextAreaElement {
    const box = document.createElement("textarea");
    Object.assign(box, { className: "memory-draft", value: handling.draft, rows: 3 });
    box.setAttribute("aria-label", withSubject("What it should say", handling.fact));
    box.setAttribute("dir", "auto");
    box.addEventListener("input", () => {
      handling.draft = box.value;
    });
    return box;
  }

  function typingRow(session: Opened, handling: Handling): Row {
    const box = draftBox(handling);
    const actions = document.createElement("div");
    actions.className = "addons-actions";
    actions.append(button("Save", () => review(session, handling)), button("Cancel", () => handle(session, null)));
    const newer = handling.isOvertaken ? [paragraph("addons-note", SAYS_NOW), factText(handling.fact.text)] : [];
    return { parts: [...newer, box, actions], focus: box };
  }

  function draftRow(session: Opened, handling: Handling): Row {
    const box = draftBox(handling);
    const actions = document.createElement("div");
    actions.className = "addons-actions";
    actions.append(button("Drop my words", () => handle(session, null)));
    return { parts: [paragraph("addons-note", DRAFT_ALONE), box, actions], focus: box };
  }

  function restingRow(session: Opened, fact: Fact): Row {
    const { canEdit = false, canForget = false } = session.offer ?? {};
    const text = factText(fact.text);
    const buttons = [
      canEdit && isChangeable(fact) && button("Edit", () => handle(session, { fact, step: "typing", draft: fact.text, isOvertaken: false })),
      canForget && isChangeable(fact) && button("Forget", () => handle(session, { fact, step: "confirming forget", draft: "", isOvertaken: false })),
    ].filter((made) => made !== false);
    for (const made of buttons) made.setAttribute("aria-label", `${withSubject(made.textContent, fact)}: ${fact.text}`);
    const origin = originOf(fact);
    const actions = document.createElement("div");
    actions.className = "addons-actions";
    actions.append(...buttons);
    return { parts: [text, ...(origin ? [paragraph("addons-note memory-origin", origin)] : []), ...(buttons.length > 0 ? [actions] : [])], focus: buttons[0] ?? null };
  }

  function rowFor(session: Opened, fact: Fact): Row {
    const { handling } = session;
    if (!handling || handling.fact.id !== fact.id || handling.step === "keeping draft") return restingRow(session, fact);
    if (handling.step === "typing") return typingRow(session, handling);
    const { id, version } = handling.fact;
    if (handling.step === "confirming forget") {
      return questionRow(session, fact, [forgetQuestion(fact)], "Yes, forget it", { kind: "forget", id, version }, null);
    }
    const text = onOneLine(handling.draft);
    const edit: MemoryChange = { kind: "edit", id, version, text };
    const joined = text === handling.draft ? [] : [paragraph("addons-note", ON_ONE_LINE)];
    return questionRow(session, fact, [paragraph("", "Change it to this?"), factText(text), ...joined], "Yes, change it", edit, { ...handling, step: "typing" });
  }

  function show(session: Opened): Map<string, HTMLElement> {
    const { handling } = session;
    const focusable = new Map<string, HTMLElement>();
    const addRow = (fact: Fact, { parts, focus }: Row): HTMLElement => {
      const item = document.createElement("li");
      item.dataset.fact = fact.id;
      item.append(...subjectLine(fact), ...parts);
      if (focus) focusable.set(fact.id, focus);
      return item;
    };
    const rows = shownFacts(session).map((fact) => addRow(fact, rowFor(session, fact)));
    const alone = handling?.step === "keeping draft" ? [addRow(handling.fact, draftRow(session, handling))] : [];
    list.replaceChildren(...alone, ...rows);
    undoButton.hidden = session.undo === null;
    return focusable;
  }

  function sameControl(id: string | undefined, held: HTMLElement): HTMLElement | null {
    const redrawn = ([...list.children] as HTMLElement[]).find((item) => item.dataset.fact === id);
    const controls = [...(redrawn?.querySelectorAll<HTMLElement>("button, textarea") ?? [])];
    return controls.find((control) => control.tagName === held.tagName && (isTextBox(control) || control.textContent === held.textContent)) ?? null;
  }

  function redraw(session: Opened, changedId = ""): void {
    const held = document.activeElement as HTMLElement | null;
    const row = held && list.contains(held) ? held.closest("li") : null;
    const focusable = show(session);
    const hasLostUndo = held === undoButton && undoButton.hidden;
    if (!held || !(row || hasLostUndo)) return;
    const same = row && sameControl(row.dataset.fact, held);
    const nearest = focusable.get(session.handling?.fact.id ?? changedId) ?? focusable.get(changedId) ?? (undoButton.hidden ? search : undoButton);
    (same ?? nearest).focus();
    if (same && isTextBox(same) && isTextBox(held)) same.setSelectionRange(held.selectionStart, held.selectionEnd);
  }

  function closePanel(): void {
    const hadFocus = !elements.panel.hidden && elements.panel.contains(document.activeElement);
    opened?.reading.abort();
    opened = null;
    list.replaceChildren();
    search.value = "";
    undoButton.hidden = true;
    say("");
    elements.panel.hidden = true;
    elements.toggle.setAttribute("aria-expanded", "false");
    if (hadFocus) elements.toggle.focus();
  }

  function shut(reason: string): void {
    const lost = opened ? whatIsLost(opened) : [];
    if (opened) opened.isShut = true;
    closePanel();
    host.notify([reason, ...lost].join(" "));
  }

  function withdraw(): void {
    shut(NOT_OFFERED);
    elements.toggle.hidden = true;
  }

  async function confirmOwner(session: Opened): Promise<"owner" | "unclear" | "closed" | "left"> {
    const answer = await fetchOffer(session.config, session.reading.signal);
    if (opened !== session) return "left";
    if (answer.kind === "failed" || answer.kind === "silent") return "unclear";
    if (answer.kind !== "offer") withdraw();
    else if (!answer.offer.isOwners) shut(session.offer ? NO_LONGER_YOURS : NOT_YOURS);
    else {
      session.offer = answer.offer;
      return "owner";
    }
    return "closed";
  }

  async function readFacts(session: Opened): Promise<FactList | "unread" | "closed"> {
    const answer = await fetchFacts(session.config, session.reading.signal);
    if (opened !== session) return "closed";
    if (answer.kind === "facts") return answer.list;
    if (answer.kind !== "refused") return "unread";
    shut(REFUSED);
    return "closed";
  }

  async function change(session: Opened, asked: MemoryChange, before: Fact): Promise<void> {
    if (session.changing) return;
    session.changing = { kind: asked.kind, isSent: false, answer: null };
    say(CHANGING);
    const whose = await confirmOwner(session);
    if (whose === "closed" || session.isShut) return;
    if (whose === "left") return host.notify(CLOSED_BEFORE_SENDING);
    if (whose === "unclear" || !session.offer || !maySend(asked, session.offer)) {
      session.changing = null;
      return say(whose === "unclear" ? UNSENT : UNOFFERED);
    }
    session.changing = { kind: asked.kind, isSent: true, answer: null };
    const answer = await sendChange(session.config, asked);
    if (opened !== session) {
      if (answer.kind !== "changed") host.notify(UNSEEN_FAILURE);
      return;
    }
    if (answer.kind === "refused") {
      session.changing = null;
      return shut(REFUSED);
    }
    session.changing = { kind: asked.kind, isSent: true, answer };
    await settleChange(session, asked, before, answer);
  }

  async function settleChange(session: Opened, asked: MemoryChange, before: Fact, answer: SettledAnswer): Promise<void> {
    const read = await readFacts(session);
    if (read === "closed") return;
    session.changing = null;
    if (read === "unread") {
      keepUndo(session, answer, before, asked.kind !== "undo" && answer.kind === "changed" ? "renewed" : "kept");
      redraw(session, before.id);
      return say(UNSEEN_RESULT);
    }
    const outcome = outcomeOf(asked, before, answer, read);
    session.list = read;
    keepUndo(session, answer, before, outcome.undo);
    if (outcome.isMade && session.handling?.fact.id === before.id && asked.kind !== "undo") session.handling = null;
    if (session.handling) session.handling = handlingAfter(session.handling, read);
    redraw(session, before.id);
    say(outcome.message);
  }

  function keepUndo(session: Opened, answer: ChangeAnswer, before: Fact, undo: Outcome["undo"]): void {
    if (undo === "kept") return;
    const token = undo === "renewed" && answer.kind === "changed" ? answer.undo : null;
    session.undo = token ? { token, before } : null;
  }

  async function openPanel(): Promise<void> {
    const reason = host.closedBecause();
    if (reason) return host.notify(reason);
    const config = host.config();
    if (!config || config.plain) return;
    const session: Opened = { config, reading: new AbortController(), offer: null, list: null, handling: null, undo: null, returns: 0, changing: null, isShut: false };
    opened = session;
    elements.panel.hidden = false;
    elements.toggle.setAttribute("aria-expanded", "true");
    say(READING);
    const whose = await confirmOwner(session);
    if (whose === "unclear") say(UNREAD);
    if (whose !== "owner") return;
    const read = await readFacts(session);
    if (read === "closed") return;
    if (read === "unread") return say(UNREAD);
    session.list = read;
    show(session);
    saySummary(session);
  }

  async function windowReturned(): Promise<void> {
    const session = opened;
    if (!session?.offer || document.hidden) return;
    const thisReturn = ++session.returns;
    const before = session.offer;
    const whose = await confirmOwner(session);
    if (whose === "closed" || whose === "left" || thisReturn !== session.returns) return;
    if (whose === "unclear") return shut(UNCHECKED);
    const isSameOffer = before.canEdit === session.offer.canEdit && before.canForget === session.offer.canForget;
    if (!isSameOffer) redraw(session);
  }

  async function look(): Promise<void> {
    const thisCheck = ++check;
    isUnanswered = false;
    closePanel();
    elements.toggle.hidden = true;
    await host.settled();
    const config = host.config();
    if (thisCheck !== check || !config || config.plain) return;
    const answer = await fetchOffer(config);
    if (thisCheck !== check) return;
    isUnanswered = answer.kind === "failed" || answer.kind === "silent";
    elements.toggle.hidden = answer.kind !== "offer";
  }

  const head = document.createElement("div");
  head.className = "addons-head";
  const title = document.createElement("span");
  title.className = "addons-title";
  title.textContent = "Memory";
  head.append(title, button("Close", closePanel));
  const searchLabel = document.createElement("label");
  searchLabel.className = "stream-field";
  searchLabel.append("Search", search);
  search.addEventListener("input", () => {
    if (!opened?.list) return;
    show(opened);
    saySummary(opened);
  });
  elements.panel.append(
    head,
    paragraph("addons-note", "What Arty remembers about you. It is read from Arty each time you open this, and nothing is kept on this device after you close it."),
    searchLabel,
    status,
    undoButton,
    list,
  );
  elements.toggle.addEventListener("click", () => {
    if (elements.panel.hidden) void openPanel();
    else closePanel();
  });
  window.addEventListener("pagehide", closePanel);
  window.addEventListener("focus", () => void windowReturned());
  document.addEventListener("visibilitychange", () => void windowReturned());
  closePanel();
  elements.toggle.hidden = true;

  return {
    connectionChanged: () => void look(),
    lookAgain: () => {
      if (isUnanswered) void look();
    },
    closePanel,
    holdsUnsaved: () => opened !== null && (opened.changing !== null || losesDraft(opened)),
  };
}
