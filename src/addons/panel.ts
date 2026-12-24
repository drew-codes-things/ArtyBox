import type { AddonLibrary } from "./library";
import type { SkippedEntry } from "./manifest";
import { outfitsFor } from "./switcher";
import { counted } from "./served";

export interface PanelView {
  library: AddonLibrary;
  servedSkipped: readonly SkippedEntry[];
  avatarId: string | null;
  outfitId: string | null;
  itemIds: ReadonlySet<string>;
  characterLoaded: boolean;
  loadingAnimationIds: ReadonlySet<string>;
  defaultOutfitId: string | null;
}

export interface PanelActions {
  useAvatar(id: string): void;
  playAnimation(id: string): void;
  stopAnimation(): void;
  chooseOutfit(id: string | null): void;
  toggleItem(id: string, on: boolean): void;
}

const NO_OUTFIT_VALUE = "";
const PLAY_ID_ATTRIBUTE = "data-play";
const CHOICE_ATTRIBUTE = "data-choice";
const OUTFIT_CHOICE = "outfit";

function make<K extends keyof HTMLElementTagNameMap>(documentRef: Document, tag: K, text?: string, className?: string): HTMLElementTagNameMap[K] {
  const node = documentRef.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function actionButton(documentRef: Document, label: string, onClick: () => void): HTMLButtonElement {
  const button = make(documentRef, "button", label);
  button.type = "button";
  button.addEventListener("click", onClick);
  return button;
}

export function summaryText(library: AddonLibrary): string {
  const source = library.source === "manifest" ? `manifest version ${library.version}` : "folders without a manifest";
  const { avatars, animations, items, outfits } = library;
  return `Read ${source}: ${counted(avatars.length, "avatar")}, ${counted(animations.length, "animation")}, ${counted(items.length, "item")}, ${counted(outfits.length, "outfit")}.`;
}

function section(container: HTMLElement, title: string): HTMLElement {
  const documentRef = container.ownerDocument;
  const block = make(documentRef, "section", undefined, "addon-group");
  block.append(make(documentRef, "h2", title));
  container.append(block);
  return block;
}

function appendCredit(documentRef: Document, row: HTMLElement, credit: string | undefined): void {
  if (credit !== undefined) row.append(make(documentRef, "div", credit, "addons-note"));
}

function renderAvatars(container: HTMLElement, view: PanelView, actions: PanelActions): void {
  if (view.library.avatars.length === 0) return;
  const documentRef = container.ownerDocument;
  const block = section(container, "Avatars");
  const list = make(documentRef, "ul");
  for (const avatar of view.library.avatars) {
    const row = make(documentRef, "li");
    const button = actionButton(documentRef, `Use ${avatar.name}`, () => actions.useAvatar(avatar.id));
    button.setAttribute("aria-pressed", String(avatar.id === view.avatarId));
    row.append(button);
    list.append(row);
  }
  block.append(list);
}

function renderAnimations(container: HTMLElement, view: PanelView, actions: PanelActions): void {
  if (view.library.animations.length === 0) return;
  const documentRef = container.ownerDocument;
  const block = section(container, "Animations");
  if (!view.characterLoaded) block.append(make(documentRef, "p", "Load a character first. Animations only play when you pick one.", "addons-note"));
  const list = make(documentRef, "ul");
  for (const animation of view.library.animations) {
    const row = make(documentRef, "li");
    const loading = view.loadingAnimationIds.has(animation.id);
    const play = actionButton(documentRef, `${loading ? "Loading" : "Play"} ${animation.name}`, () => actions.playAnimation(animation.id));
    play.disabled = !view.characterLoaded;
    play.setAttribute("aria-busy", String(loading));
    play.setAttribute(PLAY_ID_ATTRIBUTE, animation.id);
    row.append(play);
    appendCredit(documentRef, row, animation.credit);
    list.append(row);
  }
  block.append(list, actionButton(documentRef, "Stop animation", () => actions.stopAnimation()));
}

function makeOption(documentRef: Document, label: string, value: string): HTMLOptionElement {
  const option = make(documentRef, "option", label);
  option.value = value;
  return option;
}

export interface OutfitOption {
  value: string;
  label: string;
}

export function outfitOptions(outfits: readonly { id: string; name: string }[], defaultOutfitId: string | null): OutfitOption[] {
  const choices = outfits.map((outfit) => ({ value: outfit.id, label: outfit.name }));
  return defaultOutfitId === null ? [{ value: NO_OUTFIT_VALUE, label: "No outfit" }, ...choices] : choices;
}

function renderOutfits(container: HTMLElement, view: PanelView, actions: PanelActions): void {
  const outfits = outfitsFor(view.library, view.avatarId);
  if (outfits.length === 0) return;
  const documentRef = container.ownerDocument;
  const block = section(container, "Outfits");
  const label = make(documentRef, "label", "Outfit ");
  const select = make(documentRef, "select");
  for (const option of outfitOptions(outfits, view.defaultOutfitId)) select.add(makeOption(documentRef, option.label, option.value));
  select.setAttribute(CHOICE_ATTRIBUTE, OUTFIT_CHOICE);
  select.value = view.outfitId ?? NO_OUTFIT_VALUE;
  select.addEventListener("change", () => actions.chooseOutfit(select.value === NO_OUTFIT_VALUE ? null : select.value));
  label.append(select);
  block.append(label);
}

function renderItems(container: HTMLElement, view: PanelView, actions: PanelActions): void {
  if (view.library.items.length === 0) return;
  const documentRef = container.ownerDocument;
  const block = section(container, "Items");
  if (!view.characterLoaded) block.append(make(documentRef, "p", "Load a character first to attach items.", "addons-note"));
  const list = make(documentRef, "ul", undefined, "addon-checks");
  for (const item of view.library.items) {
    const row = make(documentRef, "li");
    const label = make(documentRef, "label");
    const box = make(documentRef, "input");
    box.type = "checkbox";
    box.setAttribute(CHOICE_ATTRIBUTE, `item:${item.id}`);
    box.checked = view.itemIds.has(item.id);
    box.disabled = !view.characterLoaded;
    box.addEventListener("change", () => actions.toggleItem(item.id, box.checked));
    label.append(box, ` ${item.name}`);
    row.append(label);
    appendCredit(documentRef, row, item.credit);
    list.append(row);
  }
  block.append(list);
}

function renderSkipped(container: HTMLElement, title: string, skipped: readonly SkippedEntry[]): void {
  if (skipped.length === 0) return;
  const documentRef = container.ownerDocument;
  const block = section(container, title);
  const list = make(documentRef, "ul", undefined, "addon-skipped");
  for (const entry of skipped) list.append(make(documentRef, "li", entry.kind === "more" ? entry.reason : `${entry.label}: ${entry.reason}`));
  block.append(list);
}

function refocusPlayButton(container: HTMLElement, id: string): void {
  const buttons = [...container.querySelectorAll<HTMLButtonElement>(`button[${PLAY_ID_ATTRIBUTE}]`)];
  buttons.find((button) => button.getAttribute(PLAY_ID_ATTRIBUTE) === id)?.focus();
}

function refocusChoice(container: HTMLElement, choice: string): void {
  const controls = [...container.querySelectorAll<HTMLElement>(`[${CHOICE_ATTRIBUTE}]`)];
  controls.find((control) => control.getAttribute(CHOICE_ATTRIBUTE) === choice)?.focus();
}

export function renderLibrary(container: HTMLElement, view: PanelView, actions: PanelActions): void {
  const focusedPlayId = container.ownerDocument.activeElement?.getAttribute(PLAY_ID_ATTRIBUTE);
  const focusedChoice = container.ownerDocument.activeElement?.getAttribute(CHOICE_ATTRIBUTE);
  container.replaceChildren();
  renderAvatars(container, view, actions);
  renderAnimations(container, view, actions);
  if (focusedPlayId) refocusPlayButton(container, focusedPlayId);
  renderOutfits(container, view, actions);
  renderItems(container, view, actions);
  if (focusedChoice) refocusChoice(container, focusedChoice);
  renderSkipped(container, "Skipped", view.library.skipped);
  renderSkipped(container, "Skipped on the server", view.servedSkipped);
}
