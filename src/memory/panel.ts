import type { RoomConfig } from "../config";
import { describeDate, fetchFacts, fetchOffer, sendChange, type Fact, type FactList, type MemoryChange, type MemoryOffer, type Trouble } from "./feed";

const READING = "Reading what Arty remembers.";
const CHANGING = "Asking Arty to change it.";
const NOTHING = "Arty remembers nothing about you yet.";
const NO_TEXT = "Type what it should say, or use Forget.";
const GONE = "That was already gone, so nothing was changed.";
const UNSURE = "No answer, so it may or may not have been changed. Close this and open it again to see.";
const UNREAD = "The list could not be read. Close this and open it again.";
const NOT_YOURS = "Memory cannot be opened in a shared or guest session.";
const REFUSED = "Arty refused to show its memory, so it was closed.";
const NOT_OFFERED = "Arty no longer offers its memory.";
const UNSEEN_FAILURE = "A change to Arty's memory may not have been made. Open Memory to check.";
const DONE: Record<MemoryChange["kind"], string> = { edit: "Changed.", forget: "Forgotten.", undo: "Undone." };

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
}

type Step = "typing" | "confirming edit" | "confirming forget";

interface Handling {
  id: string;
  step: Step;
  draft: string;
}

interface Opened {
  config: RoomConfig;
  reading: AbortController;
  offer: MemoryOffer | null;
  list: FactList | null;
  handling: Handling | null;
  undo: string | null;
  isChanging: boolean;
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

function originOf({ learnedAt, source }: Fact): string {
  return [learnedAt && `Learned ${describeDate(learnedAt)}.`, source && `From: ${source}`].filter(Boolean).join(" ");
}

function matches({ text, source }: Fact, searched: string): boolean {
  return [text, source ?? ""].some((part) => part.toLocaleLowerCase().includes(searched));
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
    if (opened?.undo) void change(opened, { kind: "undo", undo: opened.undo });
  });
  const list = document.createElement("ul");

  const say = (message: string): void => {
    status.textContent = message;
  };

  function shownFacts({ list: read, handling }: Opened): Fact[] {
    const searched = search.value.trim().toLocaleLowerCase();
    return (read?.facts ?? []).filter((fact) => fact.id === handling?.id || matches(fact, searched));
  }

  function saySummary(session: Opened): void {
    if (session.list) say(summary(session.list, shownFacts(session).length, search.value.trim() !== ""));
  }

  function handle(session: Opened, handling: Handling | null): void {
    if (session.isChanging) return;
    const left = session.handling;
    session.handling = handling;
    const focused = show(session);
    if (!handling && left) (focused.get(left.id) ?? search).focus();
    else if (handling) focused.get(handling.id)?.focus();
  }

  function questionRow(session: Opened, fact: Fact, asked: HTMLElement[], yes: string, wanted: MemoryChange, no: Handling | null): { parts: HTMLElement[]; focus: HTMLElement } {
    const box = document.createElement("div");
    box.className = "memory-question";
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", asked[0].textContent ?? "");
    const decline = button("No, keep it", () => handle(session, no));
    const actions = document.createElement("div");
    actions.className = "addons-actions";
    actions.append(button(yes, () => void change(session, wanted)), decline);
    box.append(...asked, actions);
    return { parts: [factText(fact.text), box], focus: decline };
  }

  function review(session: Opened, fact: Fact, draft: string): void {
    const text = draft.trim();
    if (!text) return say(NO_TEXT);
    handle(session, text === fact.text ? null : { id: fact.id, step: "confirming edit", draft: text });
  }

  function typingRow(session: Opened, fact: Fact, handling: Handling): { parts: HTMLElement[]; focus: HTMLElement } {
    const box = document.createElement("textarea");
    Object.assign(box, { className: "memory-draft", value: handling.draft, rows: 3 });
    box.setAttribute("aria-label", "What it should say");
    box.setAttribute("dir", "auto");
    box.addEventListener("input", () => {
      handling.draft = box.value;
    });
    const actions = document.createElement("div");
    actions.className = "addons-actions";
    actions.append(button("Save", () => review(session, fact, box.value)), button("Cancel", () => handle(session, null)));
    return { parts: [box, actions], focus: box };
  }

  function restingRow(session: Opened, fact: Fact): { parts: HTMLElement[]; focus: HTMLElement | null } {
    const { canEdit = false, canForget = false } = session.offer ?? {};
    const text = factText(fact.text);
    const buttons = [
      canEdit && button("Edit", () => handle(session, { id: fact.id, step: "typing", draft: fact.text })),
      canForget && button("Forget", () => handle(session, { id: fact.id, step: "confirming forget", draft: "" })),
    ].filter((made) => made !== false);
    for (const made of buttons) made.setAttribute("aria-label", `${made.textContent}: ${fact.text}`);
    const origin = originOf(fact);
    const actions = document.createElement("div");
    actions.className = "addons-actions";
    actions.append(...buttons);
    return { parts: [text, ...(origin ? [paragraph("addons-note memory-origin", origin)] : []), ...(buttons.length > 0 ? [actions] : [])], focus: buttons[0] ?? null };
  }

  function rowFor(session: Opened, fact: Fact): { parts: HTMLElement[]; focus: HTMLElement | null } {
    const { handling } = session;
    if (handling?.id !== fact.id) return restingRow(session, fact);
    if (handling.step === "typing") return typingRow(session, fact, handling);
    if (handling.step === "confirming forget") {
      return questionRow(session, fact, [paragraph("", "Forget this?")], "Yes, forget it", { kind: "forget", id: fact.id }, null);
    }
    const edit: MemoryChange = { kind: "edit", id: fact.id, text: handling.draft };
    return questionRow(session, fact, [paragraph("", "Change it to this?"), factText(handling.draft)], "Yes, change it", edit, { ...handling, step: "typing" });
  }

  function show(session: Opened): Map<string, HTMLElement> {
    const focusable = new Map<string, HTMLElement>();
    const items = shownFacts(session).map((fact) => {
      const item = document.createElement("li");
      const { parts, focus } = rowFor(session, fact);
      item.append(...parts);
      if (focus) focusable.set(fact.id, focus);
      return item;
    });
    list.replaceChildren(...items);
    undoButton.hidden = session.undo === null;
    return focusable;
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
    closePanel();
    host.notify(reason);
  }

  function withdraw(): void {
    shut(NOT_OFFERED);
    elements.toggle.hidden = true;
  }

  async function readFacts(session: Opened): Promise<boolean> {
    const answer = await fetchFacts(session.config, session.reading.signal);
    if (opened !== session) return false;
    if (answer.kind === "refused") {
      shut(REFUSED);
      return false;
    }
    session.list = answer.kind === "facts" ? answer.list : null;
    show(session);
    if (!session.list) say(UNREAD);
    return session.list !== null;
  }

  function sayTrouble(session: Opened, trouble: Exclude<Trouble, { kind: "refused" } | { kind: "absent" }>): void {
    session.isChanging = false;
    say(trouble.kind === "silent" ? UNSURE : `Not changed: Arty answered HTTP ${trouble.status}.`);
  }

  async function change(session: Opened, asked: MemoryChange): Promise<void> {
    if (session.isChanging) return;
    session.isChanging = true;
    say(CHANGING);
    const answer = await sendChange(session.config, asked);
    if (opened !== session) {
      if (answer.kind !== "changed") host.notify(UNSEEN_FAILURE);
      return;
    }
    if (answer.kind === "refused") return shut(REFUSED);
    if (answer.kind === "failed" || answer.kind === "silent") return sayTrouble(session, answer);
    const hasRead = await settleChange(session, answer.kind === "changed" ? answer.undo : null);
    if (hasRead) say(answer.kind === "changed" ? DONE[asked.kind] : GONE);
  }

  async function settleChange(session: Opened, undo: string | null): Promise<boolean> {
    session.handling = null;
    session.undo = undo;
    const hasRead = await readFacts(session);
    session.isChanging = false;
    if (opened === session) (session.undo ? undoButton : search).focus();
    return hasRead;
  }

  async function openPanel(): Promise<void> {
    const reason = host.closedBecause();
    if (reason) return host.notify(reason);
    const config = host.config();
    if (!config || config.plain) return;
    const session: Opened = { config, reading: new AbortController(), offer: null, list: null, handling: null, undo: null, isChanging: false };
    opened = session;
    elements.panel.hidden = false;
    elements.toggle.setAttribute("aria-expanded", "true");
    say(READING);
    const answer = await fetchOffer(config, session.reading.signal);
    if (opened !== session) return;
    if (answer.kind === "refused" || answer.kind === "absent") return withdraw();
    if (answer.kind !== "offer") return say(UNREAD);
    if (!answer.offer.isOwners) return shut(NOT_YOURS);
    session.offer = answer.offer;
    if (await readFacts(session)) saySummary(session);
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
  closePanel();
  elements.toggle.hidden = true;

  return {
    connectionChanged: () => void look(),
    lookAgain: () => {
      if (isUnanswered) void look();
    },
    closePanel,
  };
}
