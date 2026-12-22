import { describe, expect, it } from "vitest";
import { moveFromReply } from "../src/moves/ask";

const BASE = 1050;
const SCALED = BASE * 4;
const EXTRA_MS = 5;
const ROUNDS = 5;

const HOSTILE: Record<string, (length: number) => string> = {
  spaces: (length) => "```" + " ".repeat(length - 4) + "x",
  newlines: (length) => "```" + "\n".repeat(length - 4) + "x",
  letters: (length) => "```" + "a".repeat(length - 4) + "!",
  tags: (length) => "```" + "json ".repeat(length / 5),
  ticks: (length) => "```" + " `".repeat(length / 2 - 2) + "x",
  halfFences: (length) => "```" + " ``x".repeat(length / 4 - 1),
  spacedBody: (length) => "```x" + " ".repeat(length - 8) + "x```",
};

function fastest(reply: string): number {
  let best = Number.POSITIVE_INFINITY;
  for (let round = 0; round < ROUNDS; round += 1) {
    const before = performance.now();
    moveFromReply(reply);
    best = Math.min(best, performance.now() - before);
  }
  return best;
}

describe("reading a hostile answer", () => {
  it.each(Object.entries(HOSTILE))("costs about what a harmless one does: %s", (_kind, make) => {
    for (const length of [BASE, SCALED]) {
      expect(fastest(make(length)) - fastest("x".repeat(length)), `${length} characters`).toBeLessThan(EXTRA_MS);
    }
  });
});
