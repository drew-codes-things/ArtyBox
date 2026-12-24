import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FACTS_PATH, MAX_FACTS, MAX_FACT_ID_LENGTH, MAX_UNDO_LENGTH, MEMORY_PATH, MEMORY_TIMEOUT_MS, UNDO_PATH, parseFacts, parseOffer } from "../src/memory/feed";

describe("docs/memory.md", () => {
  const DOC = readFileSync(join(import.meta.dirname, "..", "docs", "memory.md"), "utf8");
  const [offer, list] = [...DOC.matchAll(/```json\r?\n([\s\S]*?)```/g)].map((match) => JSON.parse(match[1]) as Record<string, unknown>);

  it("has examples that the client reads in full", () => {
    expect(parseOffer(offer)).toEqual({ isOwners: true, canEdit: true, canForget: true });
    const read = parseFacts(list)?.facts.map(({ id, text, learnedAt, source }) => ({ id, text, ...(learnedAt && { learned_at: learnedAt }), ...(source && { source }) }));
    expect(read).toEqual(list.facts);
  });

  it("states the routes and numbers the code uses", () => {
    for (const route of [`GET ${MEMORY_PATH}`, `GET ${FACTS_PATH}`, `PATCH ${FACTS_PATH}/{id}`, `DELETE ${FACTS_PATH}/{id}`, `POST ${UNDO_PATH}`]) expect(DOC).toContain(`\`${route}\``);
    expect(DOC).toContain(`first ${MAX_FACTS} facts`);
    expect(DOC).toContain(`1 to ${MAX_FACT_ID_LENGTH} letters`);
    expect(DOC).toContain(`at most ${MAX_UNDO_LENGTH} characters`);
    expect(DOC).toContain(`${MEMORY_TIMEOUT_MS / 1000} seconds`);
  });
});
