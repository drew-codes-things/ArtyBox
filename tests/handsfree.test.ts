import { describe, expect, it, vi } from "vitest";
import { ECHO_TAIL_MS, END_WAIT_MS, HandsFree, MAX_QUICK_ENDS, MAX_STALLS, type HandsFreeProblem, type HandsFreeState } from "../src/handsfree";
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
  const held: string[] = [];
  const muted: boolean[] = [];
  const reply = { on: false, text: "" };
  const film = { on: false };
  const heldAsFilm: boolean[] = [];
  const shown: [string, boolean][] = [];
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
    hold: (text, asFilm) => {
      held.push(text);
      heldAsFilm.push(asFilm);
    },
    filmAudible: () => film.on,
    onMuted: (is) => muted.push(is),
    onTranscript: (text, asFilm) => shown.push([text, asFilm]),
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
  return { handsFree, mics, recognizers, recognizer, states, problems, sent, held, muted, reply, film, heldAsFilm, shown, clock, talkOver, feed, open, speak, hush, finish };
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

  async function talkOverWith(room: Awaited<ReturnType<typeof replying>>, heard: string) {
    room.speak(TALK_OVER_SPEECH_MS + 400);
    room.hush();
    room.finish(heard);
  }

  it("stops the reply once and sends clean words", async () => {
    const room = await replying();
    await talkOverWith(room, "stop that please");
    expect(room.talkOver).toHaveBeenCalledTimes(1);
    expect(room.sent).toEqual(["stop that please"]);
  });

  it("sends an answer that borrows words from the reply", async () => {
    const room = await replying("red one or the blue one?");
    await talkOverWith(room, "the red one");
    expect(room.sent).toEqual(["the red one"]);
  });

  it("keeps an answer that quotes the reply word for word, for the person to send", async () => {
    const room = await replying("Do you want the red one?");
    await talkOverWith(room, "the red one");
    expect(room.sent).toEqual([]);
    expect(room.held).toEqual(["the red one"]);
  });

  it("never cuts words out: a mixed utterance is kept whole and left for the person to send", async () => {
    const room = await replying("Shall I send the email now?");
    room.reply.on = false;
    room.feed(frames(SILENCE, 200));
    await talkOverWith(room, "send the email now but not to Sam");
    expect(room.sent).toEqual([]);
    expect(room.held).toEqual(["send the email now but not to Sam"]);
  });

  it("holds a long run of the character's own words where it can be seen", async () => {
    const room = await replying();
    await talkOverWith(room, "tomorrow will be dry with a light wind");
    expect(room.sent).toEqual([]);
    expect(room.held).toEqual(["tomorrow will be dry with a light wind"]);
  });

  it("does not send the character's words because one was misheard", async () => {
    const room = await replying();
    await talkOverWith(room, "tomorrow will bee dry with a light wind");
    expect(room.sent).toEqual([]);
    expect(room.held).toEqual(["tomorrow will bee dry with a light wind"]);
  });

  it("stops filtering after a noise blip as the reply ends", async () => {
    const room = await replying();
    room.feed(frames(SILENCE, 100));
    room.reply.on = false;
    room.feed(frames(SILENCE, ECHO_TAIL_MS - 80));
    room.feed(frames(0.3, 160));
    room.feed(frames(SILENCE, 1000));
    await talkOverWith(room, "tomorrow will be dry with a light wind");
    expect(room.sent).toEqual(["tomorrow will be dry with a light wind"]);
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

describe("when recognition or the mic goes quiet", () => {
  it("restarts when recognition never ends after stop, keeping the words to send", async () => {
    const room = rig();
    await room.open();
    room.speak();
    const session = room.recognizer();
    session.handlers.onTranscript("turn it down", false);
    room.hush();
    room.feed(frames(SILENCE, END_WAIT_MS));
    expect(session.cancelled).toBe(true);
    expect(room.recognizer()).not.toBe(session);
    expect(room.held).toEqual(["turn it down"]);
    expect(room.sent).toEqual([]);
  });

  it("says so when recognition keeps not ending", async () => {
    const room = rig();
    await room.open();
    for (let stall = 0; stall < MAX_STALLS; stall += 1) {
      room.speak();
      room.hush();
      room.feed(frames(SILENCE, END_WAIT_MS));
    }
    expect(room.problems).toEqual(["service"]);
    expect(room.handsFree.isOn()).toBe(false);
  });

  it("reports a muted microphone, also one that was muted as it opened", async () => {
    const room = rig();
    const starting = room.handsFree.start();
    room.mics[0].listener?.onMuted(true);
    await room.mics[0].allow();
    await starting;
    room.mics[0].listener?.onMuted(false);
    expect(room.muted).toEqual([true, true, false]);
  });
});

const CHOICE = "Do you want the red one or the blue one?";
const LIGHTS = "Should I turn off all the lights or only the kitchen?";

describe("speech begun around the end of a reply", () => {
  async function answered(reply: string, delayMs: number | "during", heard: string, spokenMs = 800) {
    const room = rig();
    await room.open();
    room.reply.on = true;
    room.reply.text = reply;
    room.feed(frames(SILENCE, 400));
    if (delayMs !== "during") {
      room.reply.on = false;
      room.feed(frames(SILENCE, delayMs));
    }
    room.speak(spokenMs);
    room.hush();
    room.finish(heard);
    return { sent: room.sent, held: room.held };
  }
  const SENT = (words: string) => ({ sent: [words], held: [] });
  const HELD = (words: string) => ({ sent: [], held: [words] });

  it.each([0, 80, 200, 480])("sends a quick answer naming an earlier choice, %i ms after", async (delay) => {
    expect(await answered(CHOICE, delay, "the red one")).toEqual(SENT("the red one"));
    expect(await answered(LIGHTS, delay, "turn off all the lights")).toEqual(SENT("turn off all the lights"));
  });

  it.each([
    [CHOICE, "the blue one"],
    [CHOICE, "blue one"],
    [LIGHTS, "only the kitchen"],
    [CHOICE, "blue one yes please"],
    [CHOICE, "do you want the red one or the blue one"],
    [LIGHTS, "should I turn off all the lights or only the chicken"],
  ])("holds what may be the end of %s heard again: %s", async (reply, heard) => {
    expect(await answered(reply, 200, heard)).toEqual(HELD(heard));
  });

  it("sends the last words of the reply once the tail has passed", async () => {
    expect(await answered(CHOICE, ECHO_TAIL_MS + 200, "the blue one")).toEqual(SENT("the blue one"));
  });

  it("holds, and never drops, a repeat of the reply begun while it played", async () => {
    expect(await answered(LIGHTS, "during", "turn off all the lights")).toEqual(HELD("turn off all the lights"));
  });

  it.each([0, 100, 300])("does not lose a short answer begun %i ms after", async (delay) => {
    expect(await answered(CHOICE, delay, "yes", 360)).toEqual(SENT("yes"));
  });
});

describe("a reply starting while the person is already speaking", () => {
  async function replyStartsAfter(before: (room: ReturnType<typeof rig>) => void) {
    const room = rig();
    await room.open();
    before(room);
    room.reply.on = true;
    room.reply.text = "Here is the forecast.";
    room.feed(frames(SILENCE, 80));
    return room;
  }

  it("is talked over at once and what they said is sent", async () => {
    const room = await replyStartsAfter((r) => r.speak(600));
    expect(room.talkOver).toHaveBeenCalledTimes(1);
    room.speak(400);
    room.hush();
    room.finish("hang on a moment");
    expect(room.talkOver).toHaveBeenCalledTimes(1);
    expect(room.sent).toEqual(["hang on a moment"]);
  });

  it("is talked over when they are pausing mid sentence", async () => {
    const room = await replyStartsAfter((r) => {
      r.speak(600);
      r.feed(frames(SILENCE, 400));
    });
    expect(room.talkOver).toHaveBeenCalledTimes(1);
  });

  it("carries on over a faint sound or a sentence already finished", async () => {
    const faint = await replyStartsAfter((r) => r.feed(syllables(0.035, SILENCE, 800)));
    expect(faint.talkOver).not.toHaveBeenCalled();
    const finished = await replyStartsAfter((r) => {
      r.speak(600);
      r.hush();
    });
    expect(finished.talkOver).not.toHaveBeenCalled();
  });
});

describe("hands-free voice beside a playing file", () => {
  it("never sends speech that began while the file was audible, even when recognition ends after it stopped", async () => {
    const room = rig();
    await room.open();
    room.film.on = true;
    room.speak();
    room.film.on = false;
    room.hush();
    room.finish("open the pod bay doors");
    expect(room.sent).toEqual([]);
    expect(room.held).toEqual(["open the pod bay doors"]);
    expect(room.heldAsFilm).toEqual([true]);
  });

  it("holds speech that starts in a finishing session while the file is audible", async () => {
    const room = rig();
    await room.open();
    room.speak();
    room.hush();
    room.film.on = true;
    room.speak(600);
    room.film.on = false;
    room.finish("my own words");
    room.hush();
    room.finish("a line from the film");
    expect(room.sent).toEqual(["my own words"]);
    expect(room.held).toEqual(["a line from the film"]);
  });

  it("holds speech whose first sound was over the file, when a new session picks it up", async () => {
    const room = rig();
    await room.open();
    room.speak();
    room.hush();
    room.film.on = true;
    room.feed(frames(VOICE, 120));
    room.film.on = false;
    room.finish("my own words");
    room.speak();
    room.hush();
    room.finish("a line from the film");
    expect(room.held).toEqual(["a line from the film"]);
  });

  it("keeps the hold when recognition restarts in the middle of the sentence", async () => {
    const room = rig();
    await room.open();
    room.film.on = true;
    room.speak();
    room.film.on = false;
    room.finish("first half");
    room.speak();
    room.hush();
    room.finish("second half");
    expect(room.sent).toEqual([]);
    expect(room.held).toEqual(["first half second half"]);
  });

  it("keeps the film flag over a restart when the file only joined in after the first word", async () => {
    const room = rig();
    await room.open();
    room.speak();
    room.film.on = true;
    room.speak(200);
    room.film.on = false;
    room.finish("first half");
    room.recognizer().handlers.onTranscript("second", false);
    room.speak();
    room.hush();
    room.finish("second half");
    expect(room.shown).toEqual([["first half second", true]]);
    expect(room.sent).toEqual([]);
    expect(room.held).toEqual(["first half second half"]);
  });

  it("forgets the words of a dropped film line and goes on with the later ones", async () => {
    const room = rig();
    await room.open();
    room.film.on = true;
    room.speak();
    const first = room.recognizer();
    first.handlers.onTranscript("a film", false);
    room.handsFree.skipFilmLine();
    expect(first.cancelled).toBe(true);
    first.handlers.onEnd("a film line");
    room.film.on = false;
    room.speak(200);
    room.hush();
    room.finish("and more");
    expect(room.sent).toEqual([]);
    expect(room.held).toEqual(["and more"]);
  });

  it("does not skip words that are not from the film or not shown yet", async () => {
    const room = rig();
    await room.open();
    room.speak();
    room.recognizer().handlers.onTranscript("my words", false);
    room.handsFree.skipFilmLine();
    room.hush();
    room.finish("my words");
    expect(room.sent).toEqual(["my words"]);
    room.film.on = true;
    room.speak();
    room.handsFree.skipFilmLine();
    room.hush();
    room.finish("a film line");
    expect(room.held).toEqual(["a film line"]);
  });

  it("holds when recognition never ends", async () => {
    const room = rig();
    await room.open();
    room.film.on = true;
    room.speak();
    room.recognizer().handlers.onTranscript("a film line", false);
    room.film.on = false;
    room.hush();
    room.feed(frames(SILENCE, END_WAIT_MS + 100));
    expect(room.held).toEqual(["a film line"]);
    expect(room.heldAsFilm).toEqual([true]);
  });

  it("drops what recognition heard of the file before the person spoke, and then sends", async () => {
    const room = rig();
    await room.open();
    room.film.on = true;
    room.feed(frames(SILENCE, 1000));
    const during = room.recognizer();
    room.film.on = false;
    room.feed(frames(SILENCE, 1000));
    expect(during.cancelled).toBe(true);
    room.speak();
    room.hush();
    room.finish("pause it there");
    expect(room.sent).toEqual(["pause it there"]);
    expect(room.held).toEqual([]);
  });
});
