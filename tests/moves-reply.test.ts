import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Conversation } from "../src/conversation";
import { CueDirector, GESTURE_PATIENCE_MS } from "../src/cues/director";
import { cuesFromEvent } from "../src/cues/protocol";
import { TagStripper } from "../src/cues/tags";
import { AMOUNT_LIMITS, ANGLE_LIMITS, HAND_TARGETS, MOVE_LIMITS, MOVE_VERSION, parseMove } from "../src/moves/format";
import { StreamParser } from "../src/stream";
import { TextTimedSpeech } from "../src/visemes";

const DOCS = join(import.meta.dirname, "..", "docs");
const STEPS = [{ seconds: 0.5, rightHand: "chin" }];
const MOVE = { steps: STEPS };

describe("a move in a reply event", () => {
  it("is read beside the other cues", () => {
    expect(cuesFromEvent([{ type: "move", steps: STEPS }, { type: "move", name: "Chin", steps: STEPS }])).toEqual([
      { type: "move", move: MOVE },
      { type: "move", move: { name: "Chin", steps: STEPS } },
    ]);
  });

  it("is dropped whole when anything in it is wrong", () => {
    for (const entry of [{ type: "move" }, { type: "move", steps: [] }, { type: "move", steps: STEPS, code: "x" }, { type: "move", steps: [{ seconds: 1, rightHand: "nose" }] }]) {
      expect(cuesFromEvent([entry])).toEqual([]);
    }
  });

  it("cannot be written as a tag in the text", () => {
    const stripper = new TagStripper();
    const parts = [stripper.push('[[move:{"steps":[]}]] Hi'), stripper.finish()];
    expect(parts.flatMap((part) => part.cues)).toEqual([]);
  });

  it("waits for its sentence and is given up like a gesture", () => {
    const playMove = vi.fn(() => false);
    const director = new CueDirector({ playGesture: () => true, askOutfit: () => true, playMove });
    director.add({ cue: cuesFromEvent([{ type: "move", steps: STEPS }])[0], at: 4 });
    director.advance(16, "One ", false, "neutral");
    expect(playMove).not.toHaveBeenCalled();
    director.advance(16, "One two", false, "neutral");
    expect(playMove).toHaveBeenCalledWith(MOVE);
    director.advance(GESTURE_PATIENCE_MS, "One two", false, "neutral");
    playMove.mockClear();
    director.advance(16, "One two", false, "neutral");
    expect(playMove).not.toHaveBeenCalled();
  });

  it("reaches the character from the stream", async () => {
    const onMove = vi.fn(() => true);
    const chunk = { choices: [{ delta: { content: "Hello there." }, finish_reason: "stop" }], arty: { cues: [{ type: "move", steps: STEPS }] } };
    const conversation = new Conversation({
      audio: { stop: vi.fn(), isPlaying: () => false, volume: () => 0 },
      speech: new TextTimedSpeech(10),
      stream: async function* () {
        yield* new StreamParser().push(`data: ${JSON.stringify(chunk)}\n\n`);
      },
      events: { onState: () => {}, onCaption: () => {}, onTool: () => {}, onTurnStart: () => {}, onError: () => {}, onMove },
    });
    await conversation.send("hi");
    for (let frame = 0; frame < 50; frame += 1) conversation.tick(10);
    expect(onMove.mock.calls).toEqual([[MOVE]]);
  });
});

describe("the written contract for moves", () => {
  it("has the same names and limits as the code", () => {
    const published: unknown = JSON.parse(readFileSync(join(DOCS, "gestures.json"), "utf8"));
    expect(published).toEqual({
      version: MOVE_VERSION,
      limits: { ...MOVE_LIMITS },
      handTargets: [...HAND_TARGETS],
      angles: JSON.parse(JSON.stringify(ANGLE_LIMITS)),
      amounts: JSON.parse(JSON.stringify(AMOUNT_LIMITS)),
    });
  });

  it("shows an event this client accepts", () => {
    const contract = readFileSync(join(DOCS, "gestures.md"), "utf8").replace(/\r\n/g, "\n");
    const events = new StreamParser().push(`${/^data: .+$/m.exec(contract)![0]}\n\n`);
    expect(events.map((event) => event.type === "cue" && event.cue.type)).toEqual(["move"]);
    expect(parseMove(JSON.parse(/```json\n([\s\S]+?)\n```/.exec(contract)![1]))).not.toBeNull();
  });
});
