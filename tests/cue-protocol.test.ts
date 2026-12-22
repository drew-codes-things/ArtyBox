import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CUE_GESTURES, CUE_LIMITS, CUE_PROTOCOL_VERSION, CUE_TYPES, EMOTIONS, cuesFromEvent } from "../src/cues/protocol";
import { StreamParser } from "../src/stream";

const DOCS = join(import.meta.dirname, "..", "docs");

describe("the list of names", () => {
  it("is the same in the machine-readable file and in the code", () => {
    const published: unknown = JSON.parse(readFileSync(join(DOCS, "emotions.json"), "utf8"));
    expect(published).toEqual({ version: CUE_PROTOCOL_VERSION, types: [...CUE_TYPES], emotions: [...EMOTIONS], gestures: [...CUE_GESTURES], limits: { ...CUE_LIMITS } });
  });

  it("is complete in the instruction for the model", () => {
    const contract = readFileSync(join(DOCS, "emotions.md"), "utf8");
    expect(contract).toContain(`NAME is one of: ${EMOTIONS.join(", ")}.`);
    expect(contract).toContain(`NAME is one of: ${CUE_GESTURES.join(", ")}.`);
  });
});

describe("cues in an event", () => {
  it("reads each kind and limits the numbers", () => {
    expect(
      cuesFromEvent([
        { type: "emotion", name: "sad", strength: 9, seconds: 1e9 },
        { type: "emotion", name: "calm", strength: -1, seconds: "4" },
        { type: "gesture", name: "tilt" },
        { type: "outfit", id: "red-dress" },
      ]),
    ).toEqual([
      { type: "emotion", name: "sad", strength: 1, seconds: CUE_LIMITS.maxSeconds },
      { type: "emotion", name: "calm", strength: 0, seconds: CUE_LIMITS.defaultSeconds },
      { type: "gesture", name: "tilt" },
      { type: "outfit", id: "red-dress" },
    ]);
  });

  it("ignores everything unknown", () => {
    for (const raw of [undefined, null, 7, "happy", {}, { type: "emotion", name: "happy" }]) expect(cuesFromEvent(raw)).toEqual([]);
    const entries = [null, 1, [], {}, { type: "emotion", name: "toString" }, { type: "gesture", name: ["wave"] }, { type: "outfit", id: "../x" }, { type: "outfit", name: "a" }, { type: "dance" }];
    for (const entry of entries) expect(cuesFromEvent([entry])).toEqual([]);
  });

  it("reads a limited number from one event", () => {
    expect(cuesFromEvent(Array.from({ length: 1000 }, () => ({ type: "gesture", name: "nod" })))).toHaveLength(CUE_LIMITS.maxCuesPerEvent);
  });

  it("arrives through the stream before the text of its own chunk", () => {
    const chunk = { choices: [{ delta: { content: "Hi" } }], arty: { cues: [{ type: "gesture", name: "nod" }, { type: "nonsense" }] } };
    expect(new StreamParser().push(`data: ${JSON.stringify(chunk)}\n\n`)).toEqual([
      { type: "cue", cue: { type: "gesture", name: "nod" } },
      { type: "text", text: "Hi" },
    ]);
    expect(new StreamParser().push(`data: {"choices":[],"arty":{"cues":"x"}}\n\n`)).toEqual([]);
  });
});
