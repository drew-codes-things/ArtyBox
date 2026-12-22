import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { chatRequest } from "../src/brain";
import { folderOutfits } from "../src/characters";
import { CUE_LIMITS, type Cue } from "../src/cues/protocol";
import { TagStripper } from "../src/cues/tags";
import { parseCharacterList } from "../src/hosted";
import { StreamParser } from "../src/stream";

const DOCUMENT = readFileSync(join(import.meta.dirname, "..", "docs", "emotions.md"), "utf8").replace(/\r\n/g, "\n");

function fromCodeSpan(cell: string): string {
  const fence = cell.startsWith("`` ") ? 3 : 1;
  return cell.slice(fence, -fence).replaceAll("\\n", "\n");
}

function describeCue(cue: Cue): string {
  if (cue.type === "emotion") return `emotion ${cue.name} ${cue.strength} ${cue.seconds}s`;
  if (cue.type === "move") return "move";
  return cue.type === "gesture" ? `gesture ${cue.name}` : `outfit ${cue.id}`;
}

const table = DOCUMENT.split("| Written in the reply | Shown | Effect |\n|---|---|---|\n")[1].split("\n\n")[0];
const examples = table.split("\n").map((row) => {
  const [written, shown, effect] = row.slice(2, -2).split(" | ");
  return [fromCodeSpan(written), fromCodeSpan(shown), effect] as const;
});

describe("the examples in the contract", () => {
  it("are all read", () => {
    expect(examples.length).toBeGreaterThan(20);
  });

  it.each(examples)("treats %j as written", (written, shown, effect) => {
    const stripper = new TagStripper();
    const parts = [...Array.from(written, (character) => stripper.push(character)), stripper.finish()];
    expect(parts.map((part) => part.text).join("")).toBe(shown);
    expect(parts.flatMap((part) => part.cues).map(({ cue }) => describeCue(cue)).join(", ") || "none").toBe(effect);
  });

  it("reads the example sentence", () => {
    const stripper = new TagStripper();
    const example = /Example: `([^`]+)`/.exec(DOCUMENT)![1];
    const parts = [stripper.push(example), stripper.finish()];
    expect(parts.map((part) => part.text).join("")).toBe("It is good to see you. Did the rain catch you?");
    expect(parts.flatMap((part) => part.cues).map(({ cue }) => describeCue(cue))).toEqual(["emotion happy 0.8 4s", "emotion worried 0.6 5s"]);
  });

  it("reads the example events", () => {
    const parser = new StreamParser();
    const events = parser.push(`${DOCUMENT.split("\n").filter((line) => line.startsWith("data: ")).join("\n\n")}\n\n`);
    expect(events.map((event) => (event.type === "cue" ? describeCue(event.cue) : event.type))).toEqual(["emotion happy 0.8 4s", "gesture nod", "outfit evening"]);
  });

  it("shows the request field the page sends", () => {
    const config = { baseUrl: "http://brain", apiKey: "", model: "arty", vrmUrl: "", outfitIds: ["day", "evening"] };
    const body = JSON.parse(chatRequest(config, [], new AbortController().signal)[1].body as string);
    expect(JSON.parse(/```json\n(.+)\n```/.exec(DOCUMENT)![1])).toEqual({ reply_tags: body.reply_tags });
    expect(DOCUMENT).toContain(`at most ${CUE_LIMITS.maxOutfitIdsSent}.`);
  });

  it("is right that a served outfit with items cannot be asked for", () => {
    const manifest = {
      format: "artybox-addons",
      version: 2,
      avatars: [{ id: "pal", name: "Pal", file: "Pal.vrm" }],
      outfits: [{ id: "hatted", name: "Hatted", avatar: "pal", items: ["hat"] }],
    };
    const list = parseCharacterList({ characters: [{ id: "0123456789abcdef", name: "Pal", size: 10, file: "pal.vrm" }], skipped: [], manifest });
    expect(folderOutfits(list, list.characters[0])).toEqual([]);
  });
});
