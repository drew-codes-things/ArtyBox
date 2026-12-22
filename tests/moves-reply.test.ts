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

  it("is the only one the reply gets", () => {
    const playMove = vi.fn(() => true);
    const director = new CueDirector({ playGesture: () => true, askOutfit: () => true, playMove });
    const second = { steps: [{ seconds: 1, knees: 1 }] };
    for (const cue of cuesFromEvent([{ type: "move", steps: STEPS }, { type: "move", ...second }])) director.add({ cue, at: 0 });
    director.advance(16, "One", false, "neutral");
    director.add({ cue: cuesFromEvent([{ type: "move", ...second }])[0], at: 0 });
    director.advance(16, "One two", false, "neutral");
    expect(playMove.mock.calls).toEqual([[MOVE]]);
    director.clear();
    director.add({ cue: cuesFromEvent([{ type: "move", ...second }])[0], at: 0 });
    director.advance(16, "One", false, "neutral");
    expect(playMove).toHaveBeenLastCalledWith(second);
  });

  it("is dropped without a word when it is hostile, and the reply goes on", () => {
    const steps = JSON.stringify(STEPS);
    const hostile = [
      `{"type":"move","steps":${steps},"__proto__":{"steps":[]}}`,
      `{"type":"move","steps":${steps},"constructor":1}`,
      `{"type":"move","steps":[{"seconds":1,"knees":1,"toString":1}]}`,
      `{"type":"move","steps":[{"seconds":1,"__proto__":{"knees":1}}]}`,
      `{"type":"move","steps":[{"seconds":1,"head":{"__proto__":1}}]}`,
      `{"type":"move","steps":[{"seconds":1,"rightHand":"constructor"}]}`,
      `{"type":"move","steps":[{"seconds":1e999,"knees":1}]}`,
      `{"type":"move","steps":[{"seconds":1,"knees":-1e999}]}`,
      `{"type":"move","steps":[{"seconds":"1","knees":1}]}`,
      `{"type":"move","steps":[{"seconds":11,"knees":1}]}`,
      `{"type":"move","steps":${JSON.stringify(Array.from({ length: 100_000 }, () => STEPS[0]))}}`,
      `{"type":"move","steps":${"[".repeat(5000)}${"]".repeat(5000)}}`,
      `{"type":"move","name":"${"a".repeat(100_000)}","steps":${steps}}`,
      `{"type":"move","steps":{"length":1}}`,
    ];
    for (const entry of hostile) {
      const events = new StreamParser().push(`data: {"choices":[{"delta":{"content":"Hi"}}],"arty":{"cues":[${entry}]}}\n\n`);
      expect(events, entry.slice(0, 80)).toEqual([{ type: "text", text: "Hi" }]);
    }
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
