import { describe, expect, it, vi } from "vitest";
import { ECHO_TAIL_MS, HandsFree, MAX_QUICK_ENDS, type HandsFreeProblem, type HandsFreeState } from "../src/handsfree";
import type { Mic, MicListener } from "../src/micinput";
import type { PushToTalkHandlers } from "../src/recognition";
import { END_SILENCE_MS, TALK_OVER_SPEECH_MS } from "../src/speechdetect";
import { FRAME_MS, frames, syllables } from "./helpers/frames";

const SILENCE = 0.002;
const VOICE = 0.15;

class FakeMic implements Mic {
  listener: MicListener | null = null;
  closed = false;
  private refuse: ((error: unknown) => void) | null = null;
  private grant: (() => void) | null = null;

  open(listener: MicListener): Promise<void> {
    this.listener = listener;
    return new Promise((resolve, reject) => {
      this.grant = resolve;
      this.refuse = reject;
    });
  }

  async allow(): Promise<void> {
    this.grant?.();
    await Promise.resolve();
  }

  async deny(name: string): Promise<void> {
    this.refuse?.(new DOMException("denied", name));
    await Promise.resolve();
  }

  close(): void {
    this.closed = true;
  }
}

class FakeRecognizer {
  started = false;
  stopped = false;
  cancelled = false;

  constructor(readonly handlers: PushToTalkHandlers) {}

  start(): void {
    this.started = true;
  }

  stop(): void {
    this.stopped = true;
  }

  cancel(): void {
    this.cancelled = true;
  }
}

function rig() {
  const mics: FakeMic[] = [];
  const recognizers: FakeRecognizer[] = [];
  const states: HandsFreeState[] = [];
  const problems: HandsFreeProblem[] = [];
  const sent: string[] = [];
  const reply = { on: false, text: "" };
  const clock = { now: 0 };
  const talkOver = vi.fn(() => {
    reply.on = false;
  });
  const handsFree = new HandsFree({
    createMic: () => {
      mics.push(new FakeMic());
      return mics[mics.length - 1];
    },
    createRecognizer: (handlers) => {
      recognizers.push(new FakeRecognizer(handlers));
      return recognizers[recognizers.length - 1];
    },
    isReplying: () => reply.on,
    replyText: () => reply.text,
    talkOver,
    send: (text) => sent.push(text),
    onTranscript: () => undefined,
    onState: (state) => states.push(state),
    onProblem: (problem) => problems.push(problem),
    onWorking: () => undefined,
    now: () => clock.now,
  });
  const feed = (input: Float32Array[]) => {
    for (const samples of input) mics[mics.length - 1].listener?.onFrame(samples, FRAME_MS);
  };
  const open = async () => {
    const starting = handsFree.start();
    await mics[mics.length - 1].allow();
    await starting;
    feed(frames(SILENCE, 1000));
  };
  const recognizer = () => recognizers[recognizers.length - 1];
  const speak = (milliseconds = 1000) => feed(syllables(VOICE, SILENCE, milliseconds));
  const hush = () => feed(frames(SILENCE, END_SILENCE_MS + 100));
  const finish = (text: string) => recognizer().handlers.onEnd(text);
  return { handsFree, mics, recognizers, recognizer, states, problems, sent, reply, clock, talkOver, feed, open, speak, hush, finish };
}

describe("hands-free voice", () => {
  it("is off until switched on and then sends each finished utterance once", async () => {
    const room = rig();
    expect(room.handsFree.isOn()).toBe(false);
    expect(room.mics).toHaveLength(0);
    await room.open();
    room.speak();
    room.hush();
    expect(room.recognizer().stopped).toBe(true);
    room.finish("what time is it");
    expect(room.sent).toEqual(["what time is it"]);
    expect(room.states).toEqual(["opening", "listening", "hearing", "listening"]);
    expect(room.recognizers).toHaveLength(2);
    expect(room.recognizer().started).toBe(true);
  });

  it("sends nothing that the detector did not hear as speech", async () => {
    const room = rig();
    await room.open();
    room.finish("a voice on the radio");
    expect(room.sent).toEqual([]);
  });

  it("keeps the words when recognition ends in the middle of a sentence", async () => {
    const room = rig();
    await room.open();
    room.speak();
    room.finish("first half");
    expect(room.sent).toEqual([]);
    room.speak();
    room.hush();
    room.finish("second half");
    expect(room.sent).toEqual(["first half second half"]);
  });

  it("releases the mic and drops the words when switched off", async () => {
    const room = rig();
    await room.open();
    room.speak();
    const session = room.recognizer();
    room.handsFree.stop();
    expect(room.mics[0].closed).toBe(true);
    expect(session.cancelled).toBe(true);
    session.handlers.onEnd("too late");
    room.feed(syllables(VOICE, SILENCE, 2000));
    expect(room.sent).toEqual([]);
    expect(room.recognizers).toHaveLength(1);
    expect(room.states.at(-1)).toBe("off");
  });

  it("goes off and says why when permission is refused", async () => {
    const room = rig();
    const starting = room.handsFree.start();
    await room.mics[0].deny("NotAllowedError");
    await starting;
    expect(room.handsFree.isOn()).toBe(false);
    expect(room.mics[0].closed).toBe(true);
    expect(room.problems).toEqual(["blocked"]);
    expect(room.recognizers).toHaveLength(0);
  });

  it("goes off when the device is unplugged", async () => {
    const room = rig();
    await room.open();
    room.mics[0].listener?.onLost();
    expect(room.handsFree.isOn()).toBe(false);
    expect(room.recognizer().cancelled).toBe(true);
    expect(room.problems).toEqual(["lost"]);
  });

  it("survives rapid on and off with only the last mic alive", async () => {
    const room = rig();
    const first = room.handsFree.start();
    room.handsFree.stop();
    const second = room.handsFree.start();
    void room.handsFree.start();
    expect(room.mics).toHaveLength(2);
    await room.mics[0].deny("NotAllowedError");
    await room.mics[1].allow();
    await Promise.all([first, second]);
    expect(room.mics[0].closed).toBe(true);
    expect(room.mics[1].closed).toBe(false);
    expect(room.problems).toEqual([]);
    expect(room.recognizers).toHaveLength(1);
    expect(room.states.at(-1)).toBe("listening");
  });

  it("goes off when the recognition service fails", async () => {
    const room = rig();
    await room.open();
    room.recognizer().handlers.onError("failed", "network");
    expect(room.problems).toEqual(["service"]);
    expect(room.handsFree.isOn()).toBe(false);
  });

  it("does not restart recognition forever when it ends at once", async () => {
    const room = rig();
    await room.open();
    for (let end = 0; end < MAX_QUICK_ENDS + 3 && room.handsFree.isOn(); end += 1) room.finish("");
    expect(room.recognizers).toHaveLength(MAX_QUICK_ENDS);
    expect(room.problems).toEqual(["service"]);
  });

  it("keeps listening through ordinary quiet restarts", async () => {
    const room = rig();
    await room.open();
    for (let end = 0; end < MAX_QUICK_ENDS * 3; end += 1) {
      room.clock.now += 8000;
      room.finish("");
    }
    expect(room.handsFree.isOn()).toBe(true);
  });
});

describe("talking over the character", () => {
  async function replying(text = "Tomorrow will be dry with a light wind.") {
    const room = rig();
    await room.open();
    room.reply.on = true;
    room.reply.text = text;
    room.feed(frames(SILENCE, 400));
    return room;
  }

  it("stops the reply once and sends what the person said without the echo", async () => {
    const room = await replying();
    room.speak(TALK_OVER_SPEECH_MS + 400);
    expect(room.talkOver).toHaveBeenCalledTimes(1);
    room.hush();
    room.finish("will be dry with stop that please");
    expect(room.sent).toEqual(["stop that please"]);
  });

  it("is not stopped by a cough, and the cough is not sent", async () => {
    const room = await replying();
    room.feed([...frames(0.3, 320), ...frames(SILENCE, 600)]);
    expect(room.talkOver).not.toHaveBeenCalled();
    room.reply.on = false;
    room.feed(frames(SILENCE, ECHO_TAIL_MS + 100));
    expect(room.sent).toEqual([]);
  });

  it("is not stopped by its own echo, and the echo is thrown away when it finishes", async () => {
    const room = await replying();
    const during = room.recognizer();
    room.feed(syllables(0.035, SILENCE, 4000));
    expect(room.talkOver).not.toHaveBeenCalled();
    room.reply.on = false;
    room.feed(frames(SILENCE, ECHO_TAIL_MS + 100));
    expect(during.cancelled).toBe(true);
    during.handlers.onEnd("tomorrow will be dry");
    expect(room.sent).toEqual([]);
    expect(room.recognizer()).not.toBe(during);
  });

  it("still sends the person's words when they begin just as the reply ends", async () => {
    const room = await replying();
    const session = room.recognizer();
    room.speak(360);
    room.reply.on = false;
    room.speak(800);
    expect(room.talkOver).not.toHaveBeenCalled();
    expect(session.cancelled).toBe(false);
    room.hush();
    session.handlers.onEnd("and on friday");
    expect(room.sent).toEqual(["and on friday"]);
  });

  it("does not throw the words away when the reply ends during the utterance", async () => {
    const room = await replying();
    room.speak(TALK_OVER_SPEECH_MS + 200);
    const session = room.recognizer();
    room.feed(frames(VOICE, ECHO_TAIL_MS + 200));
    expect(session.cancelled).toBe(false);
  });
});
