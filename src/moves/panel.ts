import { MAX_ASKED_WORDS, askForMove, type MoveRequest } from "./ask";
import { EXAMPLE_MOVES } from "./examples";
import { MOVE_LIMITS, type Move } from "./format";
import { MAX_SAVED_MOVES, deleteMove, readSavedMoves, saveMove, type NamedMove, type SaveOutcome } from "./store";

const ASK_TIMEOUT_MS = 30000;
const ASKING = "Asking for the move.";
const PLAYING = "Playing it. Give it a name to keep it.";
const NOT_A_MOVE = "The answer was not a move ArtyBox can use. Try other words.";
const TOO_SLOW = "No answer in time. Try again.";
const UNREADY = "Set up the connection first.";
const NO_WORDS = "Type what the move should be first.";
const NOTHING_MADE = "Make a move first, then save it.";
const NOT_DELETED = "Not deleted: the storage of this browser is full or blocked.";
const SAVE_NOTICES: Record<SaveOutcome, string> = {
  saved: "Saved.",
  name: "Use a new name of letters, numbers, spaces, apostrophes and hyphens.",
  full: `The list holds ${MAX_SAVED_MOVES} moves. Delete one first.`,
  unwritable: "Not saved: the storage of this browser is full or blocked.",
};

export interface MovesElements {
  toggle: HTMLButtonElement;
  panel: HTMLElement;
}

export interface MovesHost {
  request: MoveRequest;
  ready(): boolean;
  play(move: Move): string | null;
  storage: Pick<Storage, "getItem" | "setItem">;
}

export interface MovesControls {
  closePanel(): void;
  cancel(): void;
}

function button(text: string, onClick: () => void): HTMLButtonElement {
  const made = document.createElement("button");
  made.type = "button";
  made.textContent = text;
  made.addEventListener("click", onClick);
  return made;
}

function field(className: string, maxLength: number): HTMLInputElement {
  const input = document.createElement("input");
  Object.assign(input, { type: "text", className, maxLength });
  return input;
}

function labelled(text: string, control: HTMLElement): HTMLLabelElement {
  const label = document.createElement("label");
  label.className = "stream-field";
  label.append(text, control);
  return label;
}

export function setupMoves(elements: MovesElements, host: MovesHost): MovesControls {
  let pending: AbortController | null = null;
  let made: Move | null = null;

  const words = field("moves-words", MAX_ASKED_WORDS);
  const name = field("moves-name", MOVE_LIMITS.maxNameCharacters);
  const status = document.createElement("p");
  status.className = "addons-status";
  status.setAttribute("role", "status");
  const list = document.createElement("ul");

  const say = (message: string): void => {
    status.textContent = message;
  };

  const play = (move: Move, success: string): void => say(host.play(move) ?? success);

  function row(move: NamedMove, saved: boolean): { item: HTMLLIElement; playButton: HTMLButtonElement } {
    const item = document.createElement("li");
    const playButton = button(`Play ${move.name}`, () => play(move, `Playing ${move.name}.`));
    item.append(playButton);
    if (saved) item.append(button(`Delete ${move.name}`, () => remove(move.name)));
    return { item, playButton };
  }

  function showList(): HTMLButtonElement[] {
    const rows = [...readSavedMoves(host.storage).map((move) => row(move, true)), ...EXAMPLE_MOVES.map((move) => row(move, false))];
    list.replaceChildren(...rows.map(({ item }) => item));
    return rows.map(({ playButton }) => playButton);
  }

  function remove(removed: string): void {
    const place = readSavedMoves(host.storage).findIndex((move) => move.name === removed);
    if (!deleteMove(host.storage, removed)) return say(NOT_DELETED);
    showList()[place]?.focus();
    say(`Deleted ${removed}.`);
  }

  function cancel(): void {
    if (!pending) return;
    pending.abort();
    pending = null;
    say("");
  }

  async function make(): Promise<void> {
    const asked = words.value.trim();
    if (!asked) return say(NO_WORDS);
    if (!host.ready()) return say(UNREADY);
    cancel();
    const controller = new AbortController();
    pending = controller;
    made = null;
    say(ASKING);
    const timer = setTimeout(() => {
      cancel();
      say(TOO_SLOW);
    }, ASK_TIMEOUT_MS);
    try {
      const move = await askForMove(host.request, asked, controller.signal);
      if (pending !== controller) return;
      made = move;
      if (!move) return say(NOT_A_MOVE);
      name.value = move.name ?? "";
      play(move, PLAYING);
    } catch (error) {
      if (pending === controller) say(`No move: ${(error as Error).message}`);
    } finally {
      clearTimeout(timer);
      controller.abort();
      if (pending === controller) pending = null;
    }
  }

  function keep(): void {
    if (!made) return say(NOTHING_MADE);
    const outcome = saveMove(host.storage, name.value, made);
    showList();
    say(SAVE_NOTICES[outcome]);
  }

  function closePanel(): void {
    cancel();
    elements.panel.hidden = true;
    elements.toggle.setAttribute("aria-expanded", "false");
  }

  const head = document.createElement("div");
  head.className = "addons-head";
  const title = document.createElement("span");
  title.className = "addons-title";
  title.textContent = "Moves";
  head.append(title, button("Close", closePanel));
  const submitOnEnter = (input: HTMLInputElement, submit: () => void): void => {
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") submit();
    });
  };
  submitOnEnter(words, () => void make());
  submitOnEnter(name, keep);
  elements.panel.append(
    head,
    labelled("Describe a move", words),
    button("Make and play", () => void make()),
    status,
    labelled("Name", name),
    button("Save", keep),
    list,
  );
  elements.toggle.addEventListener("click", () => {
    if (!elements.panel.hidden) return closePanel();
    showList();
    elements.panel.hidden = false;
    elements.toggle.setAttribute("aria-expanded", "true");
  });
  showList();

  return { closePanel, cancel };
}
