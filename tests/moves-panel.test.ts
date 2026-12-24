import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "../src/brain";
import { MAX_ASKED_WORDS, askForMove, moveFromReply, moveMessages } from "../src/moves/ask";
import { EXAMPLE_MOVES } from "../src/moves/examples";
import { ANGLE_LIMITS, HAND_TARGETS, MOVE_LIMITS, type Move } from "../src/moves/format";
import { setupMoves } from "../src/moves/panel";
import { MAX_SAVED_MOVES, MOVES_KEY, deleteMove, readSavedMoves, saveMove } from "../src/moves/store";
import type { StreamEvent } from "../src/stream";
import { FakeElement, installPage } from "./helpers/fake-page";

const MOVE: Move = { steps: [{ seconds: 0.5, rightHand: "chin" }] };
const REPLY = JSON.stringify(MOVE);

async function* events(list: StreamEvent[]): AsyncGenerator<StreamEvent> {
  yield* list;
}

function text(content: string): AsyncGenerator<StreamEvent> {
  return events([{ type: "text", text: content }]);
}

function store(start: Record<string, string> = {}) {
  const values = new Map(Object.entries(start));
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("saved moves", () => {
  it("are kept by name, replaced by the same name and deleted", () => {
    const storage = store();
    expect(saveMove(storage, "  Chin ", MOVE)).toBe("saved");
    expect(saveMove(storage, "chin", EXAMPLE_MOVES[1])).toBe("saved");
    expect(readSavedMoves(storage)).toEqual([{ name: "chin", steps: EXAMPLE_MOVES[1].steps }]);
    deleteMove(storage, "chin");
    expect(readSavedMoves(storage)).toEqual([]);
  });

  it("refuse a bad name, a shipped name and more than the list holds", () => {
    const storage = store();
    for (const name of ["", "<i>", "Shrug", "shrug"]) expect(saveMove(storage, name, MOVE), name).toBe("name");
    for (let count = 0; count < MAX_SAVED_MOVES; count += 1) expect(saveMove(storage, `Move ${count}`, MOVE)).toBe("saved");
    expect(saveMove(storage, "One more", MOVE)).toBe("full");
    expect(saveMove(storage, "Move 0", MOVE)).toBe("saved");
  });

  it("are read no further than the list holds", () => {
    const stored = Array.from({ length: MAX_SAVED_MOVES + 5 }, (_, index) => ({ name: `Move ${index}`, steps: MOVE.steps }));
    expect(readSavedMoves(store({ [MOVES_KEY]: JSON.stringify(stored) }))).toHaveLength(MAX_SAVED_MOVES);
  });

  it("are checked again when they are read", () => {
    const stored = [{ name: "ok", steps: MOVE.steps }, { name: "bad", steps: [{ seconds: 1, rightHand: "nose" }] }, { steps: MOVE.steps }, null];
    expect(readSavedMoves(store({ [MOVES_KEY]: JSON.stringify(stored) }))).toEqual([{ name: "ok", steps: MOVE.steps }]);
    for (const value of ["{", "{}", "7"]) expect(readSavedMoves(store({ [MOVES_KEY]: value }))).toEqual([]);
  });
});

describe("asking the brain for a move", () => {
  it("sends the words with the rules", () => {
    const [{ content }] = moveMessages("  wave like a penguin ");
    expect(content).toContain(JSON.stringify("wave like a penguin"));
    expect(content).toContain(HAND_TARGETS.join(", "));
    expect(content).toContain(`${MOVE_LIMITS.maxSteps} steps`);
    expect(content).toContain(`lean ${ANGLE_LIMITS.torso.lean[0]} to ${ANGLE_LIMITS.torso.lean[1]}`);
    expect(moveMessages("x".repeat(5000))[0].content).not.toContain("x".repeat(MAX_ASKED_WORDS + 1));
  });

  it("reads a bare or fenced answer and nothing else", () => {
    expect(moveFromReply(` ${REPLY}\n`)).toEqual(MOVE);
    expect(moveFromReply(`\`\`\`json\n${REPLY}\n\`\`\``)).toEqual(MOVE);
    for (const reply of ["", "Sure! " + REPLY, REPLY + REPLY, '{"steps":[]}', "alert(1)"]) expect(moveFromReply(reply), reply).toBeNull();
  });

  it("takes a fence off only when it opens and closes the answer", () => {
    expect(moveFromReply(`~~~${REPLY}\n\`\`\``)).toBeNull();
    expect(moveFromReply(`\`\`\`${REPLY}~~~`)).toBeNull();
  });

  it("reads past any blank space left inside a fence", () => {
    expect(moveFromReply(`\`\`\`json\n${REPLY}\u00a0\n\`\`\``)).toEqual(MOVE);
  });

  it("leaves a lone fence as it is", () => {
    const parse = vi.spyOn(JSON, "parse");
    expect(moveFromReply("```")).toBeNull();
    expect(parse.mock.calls).toEqual([["```"]]);
  });

  it("gives no move for a tool call, an error or an endless answer", async () => {
    const ask = (stream: AsyncGenerator<StreamEvent>) => askForMove(() => stream, "bow", new AbortController().signal);
    await expect(ask(text(REPLY))).resolves.toEqual(MOVE);
    await expect(ask(events([{ type: "tool", name: "shell" }, { type: "text", text: REPLY }]))).resolves.toBeNull();
    await expect(ask(events([{ type: "error", message: "busy" }]))).rejects.toThrow("busy");
    let pulled = 0;
    async function* endless(): AsyncGenerator<StreamEvent> {
      for (;;) {
        pulled += 1;
        yield { type: "text", text: "x".repeat(1000) };
      }
    }
    await expect(ask(endless())).resolves.toBeNull();
    expect(pulled).toBeLessThan(20);
  });
});

function rig(reply: () => AsyncIterable<StreamEvent> = () => text(REPLY), refusal: string | null = null, ready = true) {
  const page = installPage();
  const storage = store();
  const play = vi.fn((_move: Move) => refusal);
  const request = vi.fn((_messages: ChatMessage[], _signal: AbortSignal) => reply());
  const toggle = page.element("gestures-toggle");
  const panel = page.element("gestures-panel");
  panel.hidden = true;
  const controls = setupMoves({ toggle: toggle as unknown as HTMLButtonElement, panel: panel as unknown as HTMLElement }, { request, ready: () => ready, play, storage, changes: { targets: () => [], animations: () => [], preview: async () => null } });
  const made = (matches: (element: FakeElement) => boolean): FakeElement => [...page.panels].reverse().find(matches)!;
  const button = (label: string) => made((element) => element.textContent === label);
  const words = made((element) => element.className === "moves-words");
  const name = made((element) => element.className === "moves-name");
  const status = made((element) => element.className === "addons-status");
  const ask = async (asked: string): Promise<void> => {
    words.value = asked;
    button("Make and play").click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { controls, toggle, panel, play, request, storage, button, made, words, name, status, ask };
}

describe("the moves panel", () => {
  it("opens and closes from the menu button", () => {
    const view = rig();
    view.toggle.click();
    expect(view.panel.hidden).toBe(false);
    expect(view.toggle.attributes.get("aria-expanded")).toBe("true");
    view.button("Close").click();
    expect(view.panel.hidden).toBe(true);
  });

  it("makes a move from words, plays it and saves it to play again", async () => {
    const view = rig();
    await view.ask("hand on chin");
    expect(view.play).toHaveBeenLastCalledWith(MOVE);
    view.name.value = "Ponder";
    view.button("Save").click();
    expect(readSavedMoves(view.storage)).toEqual([{ name: "Ponder", steps: MOVE.steps }]);
    view.play.mockClear();
    view.button("Play Ponder").click();
    expect(view.play).toHaveBeenLastCalledWith({ name: "Ponder", steps: MOVE.steps });
    view.button("Delete Ponder").click();
    expect(readSavedMoves(view.storage)).toEqual([]);
  });

  it("plays each shipped move from its own button", () => {
    const view = rig();
    for (const move of EXAMPLE_MOVES) {
      view.button(`Play ${move.name}`).click();
      expect(view.play).toHaveBeenLastCalledWith(move);
    }
  });

  it("says so and plays nothing when the answer is not a move", async () => {
    const view = rig(() => text("I would rather not."));
    await view.ask("bow");
    expect(view.play).not.toHaveBeenCalled();
    expect(view.status.textContent).toMatch(/not a move/);
    view.name.value = "Nothing";
    view.button("Save").click();
    expect(readSavedMoves(view.storage)).toEqual([]);
  });

  it("shows why a move could not play", async () => {
    const view = rig(() => text(REPLY), "Reduce motion is on.");
    await view.ask("bow");
    expect(view.status.textContent).toBe("Reduce motion is on.");
  });

  it("says in one sentence that the browser could not keep the move", async () => {
    const view = rig();
    await view.ask("hand on chin");
    view.name.value = "Ponder";
    view.storage.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    view.button("Save").click();
    expect(view.status.textContent).toBe("Not saved: the storage of this browser is full or blocked.");
    expect(readSavedMoves(view.storage)).toEqual([]);
  });

  it("says that a move could not be deleted and keeps it", async () => {
    const view = rig();
    saveMove(view.storage, "First", MOVE);
    view.toggle.click();
    view.storage.setItem = () => {
      throw new Error("SecurityError");
    };
    view.button("Delete First").click();
    expect(view.status.textContent).toBe("Not deleted: the storage of this browser is full or blocked.");
    expect(readSavedMoves(view.storage).map((move) => move.name)).toEqual(["First"]);
  });

  it.each([
    ["the first of two", "First", "Play Second"],
    ["the last saved one", "Second", `Play ${EXAMPLE_MOVES[0].name}`],
  ])("moves the focus to the move that takes the place of %s", (_which, deleted, focused) => {
    const view = rig();
    saveMove(view.storage, "First", MOVE);
    saveMove(view.storage, "Second", MOVE);
    view.toggle.click();
    const focus = vi.spyOn(FakeElement.prototype, "focus");
    view.button(`Delete ${deleted}`).click();
    expect(focus.mock.contexts.map((element) => (element as FakeElement).textContent)).toEqual([focused]);
  });

  it("asks for nothing before the connection is set up", async () => {
    const view = rig(() => text(REPLY), null, false);
    await view.ask("bow");
    expect(view.request).not.toHaveBeenCalled();
    expect(view.status.textContent).toBe("Set up the connection first.");
  });

  it("calls the request off when it is closed", async () => {
    async function* never(): AsyncGenerator<StreamEvent> {
      await new Promise<void>(() => undefined);
    }
    const view = rig(never);
    view.toggle.click();
    await view.ask("bow");
    view.button("Close").click();
    expect(view.request.mock.calls[0][1].aborted).toBe(true);
    expect(view.status.textContent).toBe("");
  });

  it("drops the answer to a request that was called off", async () => {
    let release = (): void => undefined;
    async function* slow(): AsyncGenerator<StreamEvent> {
      await new Promise<void>((resolve) => (release = resolve));
      yield { type: "text", text: REPLY };
    }
    const view = rig(slow);
    await view.ask("bow");
    view.controls.cancel();
    release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(view.play).not.toHaveBeenCalled();
    expect(view.request.mock.calls[0][1].aborted).toBe(true);
  });
});
