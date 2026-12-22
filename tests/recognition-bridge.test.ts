import { afterEach, describe, expect, it, vi } from "vitest";
import { PushToTalk, VOICE_BRIDGE_NAME, parseVoiceReply, recognitionConstructor } from "../src/recognition";

class FakeBridge {
  sent: string[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;

  postMessage(message: string): void {
    this.sent.push(message);
  }

  reply(data: unknown): void {
    this.onmessage?.({ data });
  }
}

class BrowserRecognition {
  static made: BrowserRecognition[] = [];
  lang = "";
  interimResults = false;
  continuous = false;
  onresult: ((event: { results: unknown }) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  onaudiostart: (() => void) | null = null;
  started = 0;
  stopped = 0;
  aborted = 0;

  constructor() {
    BrowserRecognition.made.push(this);
  }

  start(): void {
    this.started += 1;
  }

  stop(): void {
    this.stopped += 1;
  }

  abort(): void {
    this.aborted += 1;
  }

  fail(error: string): void {
    this.onerror?.({ error });
    this.onend?.();
  }
}

function talkWithBoth(bridge: FakeBridge) {
  BrowserRecognition.made = [];
  const Recognition = recognitionConstructor({ webkitSpeechRecognition: BrowserRecognition, [VOICE_BRIDGE_NAME]: bridge });
  if (!Recognition) throw new Error("expected a recogniser");
  const heard: Array<[string, boolean]> = [];
  const ended: string[] = [];
  const errors: string[] = [];
  const working = vi.fn();
  const talk = new PushToTalk(Recognition, {
    onTranscript: (text, final) => heard.push([text, final]),
    onEnd: (text) => ended.push(text),
    onError: (message) => errors.push(message),
    onWorking: working,
  }, "en-GB");
  return { talk, heard, ended, errors, working };
}

function talkWith(bridge: FakeBridge) {
  const Recognition = recognitionConstructor({ [VOICE_BRIDGE_NAME]: bridge });
  if (!Recognition) throw new Error("expected the bridge to be used");
  const heard: Array<[string, boolean]> = [];
  const ended: string[] = [];
  const errors: string[] = [];
  const talk = new PushToTalk(Recognition, {
    onTranscript: (text, final) => heard.push([text, final]),
    onEnd: (text) => ended.push(text),
    onError: (message) => errors.push(message),
  }, "en-GB");
  return { talk, heard, ended, errors };
}

describe("recognitionConstructor and the app's voice bridge", () => {
  it("uses the browser speech API alone when there is no bridge", () => {
    expect(recognitionConstructor({ webkitSpeechRecognition: BrowserRecognition })).toBe(BrowserRecognition);
  });

  it("tries the browser speech API first when there is a bridge too", () => {
    const bridge = new FakeBridge();
    const { talk } = talkWithBoth(bridge);
    talk.start();
    expect(BrowserRecognition.made).toHaveLength(1);
    expect(BrowserRecognition.made[0].started).toBe(1);
    expect(BrowserRecognition.made[0].lang).toBe("en-GB");
    expect(bridge.sent).toEqual([]);
  });

  for (const refusal of ["not-allowed", "service-not-allowed"]) {
    it(`falls back to the bridge when the browser API refuses to start with ${refusal}`, () => {
      const bridge = new FakeBridge();
      const { talk, heard, ended, errors } = talkWithBoth(bridge);
      talk.start();
      BrowserRecognition.made[0].fail(refusal);
      expect(BrowserRecognition.made[0].aborted).toBe(1);
      expect(bridge.sent).toEqual(["start"]);
      bridge.reply(JSON.stringify({ type: "final", text: "through the app" }));
      expect(errors).toEqual([]);
      expect(heard).toEqual([["through the app", true]]);
      expect(ended).toEqual(["through the app"]);
      talk.start();
      expect(BrowserRecognition.made).toHaveLength(1);
      expect(bridge.sent).toEqual(["start", "start"]);
    });
  }

  it("passes on that the browser API has started hearing sound", () => {
    const { talk, working } = talkWithBoth(new FakeBridge());
    talk.start();
    expect(working).not.toHaveBeenCalled();
    BrowserRecognition.made[0].onaudiostart?.();
    expect(working).toHaveBeenCalledTimes(1);
  });

  it("hears nothing more from the browser API it has given up on", () => {
    const { talk, working } = talkWithBoth(new FakeBridge());
    talk.start();
    BrowserRecognition.made[0].fail("not-allowed");
    BrowserRecognition.made[0].onaudiostart?.();
    expect(working).not.toHaveBeenCalled();
    expect(BrowserRecognition.made[0].onaudiostart).toBeNull();
  });

  it("does not fall back for other browser errors", () => {
    const bridge = new FakeBridge();
    const { talk, ended, errors } = talkWithBoth(bridge);
    talk.start();
    BrowserRecognition.made[0].fail("network");
    expect(errors).toEqual(["Speech input failed: network"]);
    expect(ended).toEqual([""]);
    expect(bridge.sent).toEqual([]);
  });

  it("shows the bridge's refusal once and does not loop back to the browser", () => {
    const bridge = new FakeBridge();
    const { talk, ended, errors } = talkWithBoth(bridge);
    talk.start();
    BrowserRecognition.made[0].fail("not-allowed");
    bridge.reply(JSON.stringify({ type: "error", error: "not-allowed" }));
    expect(errors).toEqual(["Speech input failed: not-allowed"]);
    expect(ended).toEqual([""]);
    expect(bridge.sent).toEqual(["start"]);
    expect(BrowserRecognition.made).toHaveLength(1);
  });

  it("does not fall back once the browser API has heard something", () => {
    const bridge = new FakeBridge();
    const { talk, errors } = talkWithBoth(bridge);
    talk.start();
    BrowserRecognition.made[0].onresult?.({ results: [{ 0: { transcript: "hi" }, isFinal: false }] });
    BrowserRecognition.made[0].fail("not-allowed");
    expect(errors).toEqual(["Speech input failed: not-allowed"]);
    expect(bridge.sent).toEqual([]);
  });

  it("does not start the bridge when talk was already let go, but uses it next time", () => {
    const bridge = new FakeBridge();
    const { talk, ended, errors } = talkWithBoth(bridge);
    talk.start();
    talk.stop();
    BrowserRecognition.made[0].fail("service-not-allowed");
    expect(errors).toEqual([]);
    expect(ended).toEqual([""]);
    expect(bridge.sent).toEqual([]);
    talk.start();
    expect(BrowserRecognition.made).toHaveLength(1);
    expect(bridge.sent).toEqual(["start"]);
  });

  it("a cancel during the switch leaves the bridge quiet", () => {
    const bridge = new FakeBridge();
    const { talk, ended } = talkWithBoth(bridge);
    talk.start();
    BrowserRecognition.made[0].fail("not-allowed");
    talk.cancel();
    bridge.reply(JSON.stringify({ type: "final", text: "late" }));
    expect(bridge.sent).toEqual(["start", "stop"]);
    expect(ended).toEqual([]);
  });

  it("uses the bridge only when there is no browser speech API", () => {
    expect(recognitionConstructor({ [VOICE_BRIDGE_NAME]: new FakeBridge() })).not.toBeNull();
  });

  it("finds nothing with neither, or with a bridge that cannot post", () => {
    expect(recognitionConstructor({})).toBeNull();
    expect(recognitionConstructor({ [VOICE_BRIDGE_NAME]: { onmessage: null } })).toBeNull();
    expect(recognitionConstructor({ [VOICE_BRIDGE_NAME]: "start" })).toBeNull();
  });

  it("sends start on press and stop on release", () => {
    const bridge = new FakeBridge();
    const { talk } = talkWith(bridge);
    talk.start();
    talk.stop();
    expect(bridge.sent).toEqual(["start", "stop"]);
  });

  it("shows partial text and ends with the final text", () => {
    const bridge = new FakeBridge();
    const { talk, heard, ended } = talkWith(bridge);
    talk.start();
    bridge.reply(JSON.stringify({ type: "partial", text: "hello" }));
    bridge.reply(JSON.stringify({ type: "final", text: "hello there " }));
    expect(heard).toEqual([["hello", false], ["hello there", true]]);
    expect(ended).toEqual(["hello there"]);
  });

  it("reports an error, then ends with what was heard so far", () => {
    const bridge = new FakeBridge();
    const { talk, ended, errors } = talkWith(bridge);
    talk.start();
    bridge.reply(JSON.stringify({ type: "partial", text: "half" }));
    bridge.reply(JSON.stringify({ type: "error", error: "not-allowed" }));
    expect(errors).toEqual(["Speech input failed: not-allowed"]);
    expect(ended).toEqual(["half"]);
  });

  it("stays quiet when nothing was said", () => {
    const bridge = new FakeBridge();
    const { talk, ended, errors } = talkWith(bridge);
    talk.start();
    bridge.reply(JSON.stringify({ type: "error", error: "no-speech" }));
    expect(errors).toEqual([]);
    expect(ended).toEqual([""]);
  });

  it("ignores anything after the session ended, and after a cancel", () => {
    const bridge = new FakeBridge();
    const { talk, heard, ended } = talkWith(bridge);
    talk.start();
    bridge.reply(JSON.stringify({ type: "final", text: "one" }));
    bridge.reply(JSON.stringify({ type: "final", text: "late" }));
    talk.start();
    talk.cancel();
    bridge.reply(JSON.stringify({ type: "final", text: "after cancel" }));
    expect(heard).toEqual([["one", true]]);
    expect(ended).toEqual(["one"]);
    expect(bridge.sent).toEqual(["start", "start", "stop"]);
  });

  it("ignores malformed replies", () => {
    const bridge = new FakeBridge();
    const { talk, heard, ended, errors } = talkWith(bridge);
    talk.start();
    for (const junk of ["", "partial", "{", "[]", "null", '{"type":"partial"}', '{"type":"final","text":5}', '{"type":"shout","text":"x"}', '{"type":"error"}', 42]) {
      bridge.reply(junk);
    }
    expect(heard).toEqual([]);
    expect(ended).toEqual([]);
    expect(errors).toEqual([]);
  });
});

describe("a bridge that never answers a stop", () => {
  afterEach(() => vi.useRealTimers());

  it("ends the turn after a short wait so the next press still works", () => {
    vi.useFakeTimers();
    const bridge = new FakeBridge();
    const { talk, ended } = talkWith(bridge);
    talk.start();
    talk.stop();
    vi.advanceTimersByTime(2900);
    expect(ended).toEqual([]);
    vi.advanceTimersByTime(200);
    expect(ended).toEqual([""]);
    talk.start();
    expect(bridge.sent).toEqual(["start", "stop", "start"]);
    bridge.reply(JSON.stringify({ type: "final", text: "again" }));
    expect(ended).toEqual(["", "again"]);
  });

  it("does not end twice when the bridge answers in time", () => {
    vi.useFakeTimers();
    const bridge = new FakeBridge();
    const { talk, ended } = talkWith(bridge);
    talk.start();
    talk.stop();
    bridge.reply(JSON.stringify({ type: "final", text: "ok" }));
    vi.advanceTimersByTime(10000);
    expect(ended).toEqual(["ok"]);
  });
});

describe("parseVoiceReply", () => {
  it("reads the three reply kinds", () => {
    expect(parseVoiceReply('{"type":"partial","text":"a"}')).toEqual({ type: "partial", text: "a" });
    expect(parseVoiceReply('{"type":"final","text":""}')).toEqual({ type: "final", text: "" });
    expect(parseVoiceReply('{"type":"error","error":"network"}')).toEqual({ type: "error", error: "network" });
  });

  it("refuses anything else", () => {
    expect(parseVoiceReply(undefined)).toBeNull();
    expect(parseVoiceReply({ type: "final", text: "not a string message" })).toBeNull();
    expect(parseVoiceReply('{"type":"error","error":7}')).toBeNull();
  });
});
