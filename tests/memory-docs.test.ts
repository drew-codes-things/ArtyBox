import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import type { AppName } from "../src/appname";
import { APP_HEADER, FACTS_PATH, MAX_FACTS, MAX_FACT_ID_LENGTH, MAX_TEXT_LENGTH, MAX_UNDO_LENGTH, MAX_VERSION_LENGTH, MEMORY_PATH, MEMORY_TIMEOUT_MS, UNDO_PATH, VERSION_HEADER, parseFacts, parseOffer, readableText } from "../src/memory/feed";

const BRAIN_MODULE = pathToFileURL(join(import.meta.dirname, "..", "scripts", "fake-brain.mjs")).href;

describe("docs/memory.md", () => {
  const DOC = readFileSync(join(import.meta.dirname, "..", "docs", "memory.md"), "utf8");
  const [offer, list] = [...DOC.matchAll(/```json\r?\n([\s\S]*?)```/g)].map((match) => JSON.parse(match[1]) as Record<string, unknown>);

  it("has examples that the client reads in full", () => {
    expect(parseOffer(offer)).toEqual({ isOwners: true, canEdit: true, canForget: true });
    const read = parseFacts(list)?.facts.map(({ id, version, entity, text, learnedAt, source }) => ({ id, version, entity, text, ...(learnedAt && { learned_at: learnedAt }), ...(source && { source }) }));
    expect(read).toEqual(list.facts);
  });

  it("names the header and every app that ArtyBox can say it is", () => {
    const apps: Record<AppName, true> = { web: true, desktop: true, android: true, iphone: true };
    expect(DOC).toContain(`\`${APP_HEADER}\``);
    for (const app of Object.keys(apps)) expect(DOC).toContain(`| \`${app}\` |`);
  });

  it("states the routes and numbers the code uses", () => {
    for (const route of [`GET ${MEMORY_PATH}`, `GET ${FACTS_PATH}`, `PATCH ${FACTS_PATH}/{id}`, `DELETE ${FACTS_PATH}/{id}`, `POST ${UNDO_PATH}`]) expect(DOC).toContain(`\`${route}\``);
    expect(DOC).toContain(`first ${MAX_FACTS} facts`);
    expect(DOC).toContain(`1 to ${MAX_FACT_ID_LENGTH} letters`);
    expect(DOC).toContain(`1 to ${MAX_VERSION_LENGTH} letters`);
    expect(DOC).toContain(`1 to ${MAX_TEXT_LENGTH} characters`);
    expect(DOC).toContain(`\`${VERSION_HEADER}: "7"\``);
    expect(DOC).toContain(`at most ${MAX_UNDO_LENGTH} characters`);
    expect(DOC).toContain(`${MEMORY_TIMEOUT_MS / 1000} seconds`);
  });

  it("lists the characters that the client takes out and the fake brain refuses", async () => {
    const listed = DOC.slice(DOC.indexOf("These are not allowed:"), DOC.indexOf("The joiners"));
    const ranges = [...listed.matchAll(/U\+([0-9A-F]{4})(?: to U\+([0-9A-F]{4}))?/g)].map(([, first, last = first]) => [parseInt(first, 16), parseInt(last, 16)]);
    expect(ranges.length).toBeGreaterThan(10);
    const { createFakeMemory } = (await import(BRAIN_MODULE)) as { createFakeMemory(facts: object[], session: string): { answer(method: string, path: string, body: object, match: string): [number, object] } };
    for (const code of ranges.flatMap(([first, last]) => Array.from({ length: last - first + 1 }, (_, step) => first + step))) {
      const text = `a${String.fromCodePoint(code)}b`;
      expect(readableText(text), code.toString(16)).toMatch(/^a\n?b$/);
      expect(createFakeMemory([{ id: "a", version: "1", text: "x" }], "owner").answer("PATCH", `${FACTS_PATH}/a`, { text }, '"1"')[0], code.toString(16)).toBe(400);
    }
  });
});
