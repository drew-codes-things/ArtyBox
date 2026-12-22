import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { streamChat, type ChatMessage } from "../src/brain";
import { Conversation, EMPTY_TURN_MESSAGE } from "../src/conversation";
import type { CueGesture } from "../src/cues/protocol";
import type { StreamEvent } from "../src/stream";
import { TextTimedSpeech } from "../src/visemes";
import { VoicedSpeech } from "../src/voiced";

const BRAIN_MODULE = pathToFileURL(join(import.meta.dirname, "..", "scripts", "fake-brain.mjs")).href;
const MS_PER_CHAR = 10;
const FRAME_MS = MS_PER_CHAR;
const CLEAN_REPLY = "It is good to see you. The rain worried me a little. Then I saw a duck wearing a tiny hat! Shall I dress up too?";
const TAG_REMAINS = /\[|\]|emotion|gesture/;

interface FakeBrain {
  server: import("node:http").Server;
  requests: { messages: ChatMessage[] }[];
}

let running: FakeBrain | null = null;

afterEach(async () => {
  if (running) await new Promise((resolve) => running!.server.close(resolve));
  running = null;
});

function rig(stream: (messages: ChatMessage[], signal: AbortSignal) => AsyncIterable<StreamEvent>, speech = new TextTimedSpeech(MS_PER_CHAR) as ConstructorParameters<typeof Conversation>[0]["speech"]) {
  const log = { captions: [] as string[], gestures: [] as [CueGesture, string][], outfits: [] as [string, string][], errors: [] as string[], states: [] as string[] };
  const heard = () => log.captions.at(-1) ?? "";
  const conversation = new Conversation({
    audio: { stop: vi.fn(), isPlaying: () => false, volume: () => 0 },
    speech,
    stream,
    events: {
      onState: (state) => log.states.push(state),
      onCaption: (spoken) => log.captions.push(spoken),
      onTool: () => {},
      onTurnStart: () => {},
      onError: (message) => log.errors.push(message),
      onGesture: (name) => log.gestures.push([name, heard()]) > 0,
      onOutfit: (id) => void log.outfits.push([id, heard()]),
    },
  });
  return { conversation, log };
}

async function* events(list: StreamEvent[]): AsyncGenerator<StreamEvent> {
  yield* list;
}

function text(...pieces: string[]): StreamEvent[] {
  return pieces.map((piece) => ({ type: "text", text: piece }));
}

function playToEnd(conversation: Conversation): Map<string, string> {
  const sentenceFaces = new Map<string, string>();
  while (conversation.isBusy()) {
    const { emotion } = conversation.tick(FRAME_MS);
    if (!sentenceFaces.has(emotion)) sentenceFaces.set(emotion, conversation.history.length === 0 ? "" : conversation["lastCaption"]);
  }
  return sentenceFaces;
}

describe("a reply from the fake server with tags and events", () => {
  it("never shows, speaks or saves a tag, and each feeling starts with its sentence", async () => {
    const module = (await import(BRAIN_MODULE)) as { createFakeBrain(options: object): FakeBrain };
    running = module.createFakeBrain({ delayMs: 0, apiKey: "" });
    await new Promise<void>((resolve) => running!.server.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${(running.server.address() as AddressInfo).port}`;
    const { conversation, log } = rig((messages, signal) => streamChat({ baseUrl, apiKey: "", model: "arty", vrmUrl: "" }, messages, signal));
    await conversation.send("Show me your feelings");
    const faces = playToEnd(conversation);
    expect(log.errors).toEqual([]);
    expect(log.captions.at(-1)).toBe(CLEAN_REPLY);
    for (const caption of log.captions) expect(caption).not.toMatch(TAG_REMAINS);
    expect(conversation.history.at(-1)).toEqual({ role: "assistant", content: CLEAN_REPLY });
    expect(faces.get("happy")).toBe("I");
    expect(faces.get("worried")).toBe("It is good to see you. T");
    expect(faces.get("laughing")).toBe("It is good to see you. The rain worried me a little. T");
    expect(faces.get("curious")).toMatch(/tiny hat! S$/);
    expect(log.gestures).toEqual([["nod", "I"]]);
    expect(log.outfits.map(([id]) => id)).toEqual(["evening"]);
    expect(log.outfits[0][1]).toMatch(/tiny hat! S$/);
    await conversation.send("And now?");
    expect(JSON.stringify(running.requests[1].messages)).not.toMatch(/\[\[/);
  });
});

describe("feelings in a conversation", () => {
  it("asks the voice for clean sentences only", async () => {
    const asked: string[] = [];
    const speech = new VoicedSpeech({
      player: { enqueue: async () => 0, isPlaying: () => false, position: () => 0, canPlay: () => true, stop: () => {} },
      fetchVoice: async (sentence) => {
        asked.push(sentence);
        return { kind: "failed" };
      },
      voiceKey: () => "voice",
      msPerChar: MS_PER_CHAR,
    });
    const { conversation } = rig(() => events(text("[[emotion:happy]] Hel", "lo you. [[emo", "tion:sad]] Bye [[gesture:wave]", "] now.")), speech);
    await conversation.send("hi");
    expect(asked).toEqual(["Hello you.", "Bye now."]);
  });

  it("lets go of the face and everything waiting on Stop", async () => {
    const { conversation, log } = rig(() => events(text("[[emotion:happy 1 15s]] First one here. [[emotion:sad]] [[gesture:nod]] [[outfit:red]] Second one.")));
    await conversation.send("hi");
    conversation.tick(5 * MS_PER_CHAR);
    expect(conversation.tick(0)).toMatchObject({ emotion: "happy", strength: 1 });
    conversation.stop("stop");
    for (let frame = 0; frame < 200; frame += 1) expect(conversation.tick(FRAME_MS)).toMatchObject({ emotion: "neutral", strength: 0 });
    expect([log.gestures, log.outfits]).toEqual([[], []]);
  });

  it("lets go of a face that outlasts the reply when Stop is pressed after it", async () => {
    const { conversation } = rig(() => events(text("[[emotion:happy 1 15s]] Hi.")));
    await conversation.send("hi");
    playToEnd(conversation);
    expect(conversation.tick(FRAME_MS).emotion).toBe("happy");
    conversation.stop("stop");
    expect(conversation.tick(FRAME_MS).emotion).toBe("neutral");
  });

  it("guesses lightly from the words of each sentence when the reply names no feeling", async () => {
    const { conversation } = rig(() => events(text("I am sorry. ", "That is great! ", "It is noon.")));
    await conversation.send("hi");
    const faces = playToEnd(conversation);
    expect([...faces.keys()]).toEqual(["sad", "happy", "neutral"]);
    conversation.cues.guessesFromWords = false;
    await conversation.send("hi");
    expect([...playToEnd(conversation).keys()]).toEqual(["neutral"]);
  });

  it("treats a reply of nothing but tags as empty and shows no speaking state", async () => {
    const { conversation, log } = rig(() => events(text("[[emotion:happy]] [[gesture:", "nod]]")));
    await conversation.send("hi");
    expect(log.errors).toEqual([EMPTY_TURN_MESSAGE]);
    expect(log.states).toEqual(["thinking", "listening"]);
  });
});
