import { describe, expect, it } from "vitest";
import { parseFacts, type Fact, type FactList, type MemoryChange } from "../src/memory/feed";
import { outcomeOf, type SettledAnswer } from "../src/memory/outcome";

const BEFORE: Fact = { id: "f1", version: "1", text: "Prefers tea", entity: null, learnedAt: null, source: null };
const EDIT: MemoryChange = { kind: "edit", id: "f1", version: "1", text: "Prefers cocoa" };
const FORGET: MemoryChange = { kind: "forget", id: "f1", version: "1" };
const UNDO: MemoryChange = { kind: "undo", undo: "u1" };
const CHANGED: SettledAnswer = { kind: "changed", undo: "u1" };
const SILENT: SettledAnswer = { kind: "silent" };

function listOf(...facts: object[]): FactList {
  return parseFacts({ facts })!;
}

const EMPTY = listOf();
const SAME = listOf({ id: "f1", version: "1", text: "Prefers tea" });
const NEWER = listOf({ id: "f1", version: "2", text: "Prefers water" });
const CUT: FactList = { ...listOf({ id: "f2", version: "1", text: "Has a cat" }), isCut: true };

describe("what became of a change", () => {
  it("is not known when a list that was cut does not show the fact, except for a confirmed forget", () => {
    for (const change of [EDIT, UNDO]) {
      const { message, isMade } = outcomeOf(change, BEFORE, CHANGED, CUT);
      expect([isMade, message]).toEqual([false, expect.stringContaining("too long to show it")]);
    }
    expect(outcomeOf(FORGET, BEFORE, SILENT, CUT)).toMatchObject({ isMade: false, message: expect.stringContaining("may or may not") });
    expect(outcomeOf(FORGET, BEFORE, CHANGED, CUT)).toMatchObject({ isMade: true, message: "Forgotten." });
  });

  it("is made when the list shows the same words with composed accents or on one line", () => {
    const typed = "Loves cafe\u0301s\nin Malmo\u0308";
    const shown = listOf({ id: "f1", version: "2", text: typed.normalize("NFC").replace("\n", " ") });
    expect(outcomeOf({ ...EDIT, text: typed }, BEFORE, CHANGED, shown)).toEqual({ message: "Changed.", isMade: true, undo: "renewed" });
    expect(outcomeOf(UNDO, { ...BEFORE, text: typed }, CHANGED, shown)).toMatchObject({ message: "Undone.", isMade: true });
    expect(outcomeOf({ ...EDIT, text: "Loves cafes in Malmo" }, BEFORE, CHANGED, shown).isMade).toBe(false);
  });

  it("gives a new undo only for a change that shows, and keeps the one before otherwise", () => {
    expect(outcomeOf(FORGET, BEFORE, CHANGED, EMPTY).undo).toBe("renewed");
    expect(outcomeOf(FORGET, BEFORE, CHANGED, SAME).undo).toBe("kept");
    expect(outcomeOf(EDIT, BEFORE, CHANGED, NEWER).undo).toBe("renewed");
    expect(outcomeOf(EDIT, BEFORE, SILENT, NEWER).undo).toBe("kept");
  });

  it("uses up an undo once it was answered, and not after silence", () => {
    for (const kind of ["gone", "conflict", "unoffered"] as const) expect(outcomeOf(UNDO, BEFORE, { kind }, NEWER).undo).toBe("spent");
    expect(outcomeOf(UNDO, BEFORE, CHANGED, SAME)).toEqual({ message: "Undone.", isMade: true, undo: "spent" });
    expect(outcomeOf(UNDO, BEFORE, SILENT, NEWER).undo).toBe("kept");
    expect(outcomeOf(UNDO, BEFORE, SILENT, SAME)).toMatchObject({ isMade: true, undo: "spent" });
    expect(outcomeOf(UNDO, BEFORE, CHANGED, NEWER).message).toContain("not back as it was");
  });

  it("names a refusal by its number only when nothing can come of it any more", () => {
    expect(outcomeOf(EDIT, BEFORE, { kind: "failed", status: 400 }, SAME).message).toBe("Not changed: Arty answered HTTP 400.");
    for (const status of [408, 502, 503, 504]) expect(outcomeOf(EDIT, BEFORE, { kind: "failed", status }, SAME).message).toContain("may or may not");
  });
});
