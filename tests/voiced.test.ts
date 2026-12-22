import { describe, expect, it, vi } from "vitest";
import { ABSENT_RETRY_MS, AUDIO_END_GRACE_MS, FETCHES_AHEAD, VoicedSpeech, type SentencePlayer, type VoiceFallback } from "../src/voiced";
import { SENTENCE_PAUSE_MS } from "../src/speech";
import type { VoiceAnswer } from "../src/voice";
import { Conversation } from "../src/conversation";
import type { StreamEvent } from "../src/stream";

const SECONDS_PER_SENTENCE = 1;
const MS_PER_CHAR = 10;

function fakePlayer() {
  const played: string[] = [];
  const state = { playing: false, ready: true, position: 0 };
  const player: SentencePlayer & { finish(): void } = {
    enqueue: vi.fn(async (audio: ArrayBuffer) => {
      if (!state.ready) return 0;
      played.push(new TextDecoder().decode(audio));
      state.playing = true;
      return SECONDS_PER_SENTENCE;
    }),
    isPlaying: () => state.playing,
    position: () => (state.playing ? state.position : 0),
    canPlay: () => state.ready,
    stop: vi.fn(() => {
      state.playing = false;
    }),
    finish: () => {
      state.playing = false;
    },
  };
  return { player, played, state };
}

function fakeVoice() {
  const asked: { text: string; signal: AbortSignal; answer: (value: VoiceAnswer) => void }[] = [];
  const fetchVoice = vi.fn(
    (text: string, signal: AbortSignal) =>
      new Promise<VoiceAnswer>((resolve) => {
        asked.push({ text, signal, answer: resolve });
      }),
  );
  const speakAll = async () => {
    for (const entry of asked) entry.answer({ kind: "audio", audio: new TextEncoder().encode(entry.text).buffer as ArrayBuffer });
    await settle();
  };
  return { asked, fetchVoice, speakAll };
}

async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) await Promise.resolve();
}

function rig(key: string | null = "https://arty.example", now?: () => number) {
  const { player, played, state } = fakePlayer();
  const voice = fakeVoice();
  const fallbacks: VoiceFallback[] = [];
  const voiceKey = { value: key };
  const speech = new VoicedSpeech({
    player,
    fetchVoice: voice.fetchVoice,
    voiceKey: () => voiceKey.value,
    onFallback: (reason) => fallbacks.push(reason),
    msPerChar: MS_PER_CHAR,
    now,
  });
  return { speech, player, played, state, voice, fallbacks, voiceKey };
}

async function startSentence(speech: VoicedSpeech): Promise<void> {
  speech.advance(16);
  await settle();
}

describe("VoicedSpeech sentence messages", () => {
  it("plays each sentence as one message in order, captions following the audio", async () => {
    const { speech, player, played, voice, state } = rig();
    speech.reset();
    speech.append("Hello there. How are you? Fine");
    speech.end();
    expect(voice.asked.map((entry) => entry.text)).toEqual(["Hello there.", "How are you?"]);
    expect(speech.spokenText()).toBe("");
    await voice.speakAll();
    await startSentence(speech);
    expect(played).toEqual(["Hello there."]);
    expect(speech.spokenText()).toBe("");
    state.position = 0.5;
    speech.advance(500);
    expect(speech.spokenText()).toBe("Hello ");
    player.finish();
    speech.advance(16);
    expect(speech.spokenText()).toBe("Hello there. ");
    speech.advance(SENTENCE_PAUSE_MS - 1);
    await settle();
    expect(played).toEqual(["Hello there."]);
    speech.advance(2);
    await settle();
    expect(played).toEqual(["Hello there.", "How are you?"]);
  });

  it("never starts the next sentence while the previous audio is still playing", async () => {
    const { speech, played, voice, state } = rig();
    speech.reset();
    speech.append("One. Two. ");
    speech.end();
    await voice.speakAll();
    await startSentence(speech);
    state.position = 0.8;
    speech.advance(800);
    await settle();
    expect(played).toEqual(["One."]);
    expect(speech.spokenText()).toBe("One.");
  });

  it("follows the audio's own clock and never completes the caption before the audio ends", async () => {
    const { speech, player, voice, state } = rig();
    speech.reset();
    speech.append("Short one. ");
    speech.end();
    await voice.speakAll();
    await startSentence(speech);
    speech.advance(1500);
    expect(speech.spokenText()).toBe("");
    state.position = 2;
    speech.advance(16);
    expect(speech.spokenText()).toBe("Short one.");
    player.finish();
    speech.advance(16);
    expect(speech.spokenText()).toBe("Short one. ");
  });

  it("asks for at most a few sentences ahead", () => {
    const { speech, voice } = rig();
    speech.reset();
    speech.append("A one. B two. C three. D four. E five. ");
    speech.end();
    expect(voice.asked).toHaveLength(FETCHES_AHEAD);
  });

  it("gives each message its emotion and closes the mouth while audio drives it", async () => {
    const { speech, voice } = rig();
    speech.reset();
    speech.append("That is great! ");
    speech.end();
    expect(speech.emotion()).toBe("neutral");
    await voice.speakAll();
    await startSentence(speech);
    expect(speech.emotion()).toBe("happy");
    speech.advance(200);
    expect(Math.max(...Object.values(speech.mouth()))).toBe(0);
  });

  it("is finished only after the stream ended and the last sentence played", async () => {
    const { speech, player, voice } = rig();
    speech.reset();
    speech.append("Only one.");
    expect(speech.isFinished()).toBe(false);
    speech.end();
    await voice.speakAll();
    await startSentence(speech);
    expect(speech.isFinished()).toBe(false);
    player.finish();
    speech.advance(16);
    expect(speech.isFinished()).toBe(true);
    expect(speech.fullText()).toBe("Only one.");
  });
});

describe("VoicedSpeech fallbacks", () => {
  it("keeps plain text timing when there is no voice to ask", () => {
    const { speech, voice } = rig(null);
    speech.reset();
    speech.append("Hello");
    speech.advance(25);
    expect(speech.spokenText()).toBe("He");
    expect(voice.fetchVoice).not.toHaveBeenCalled();
  });

  it("does not ask for audio before a gesture unlocked sound", () => {
    const { speech, voice, state } = rig();
    state.ready = false;
    speech.reset();
    speech.append("Hello there. Bye. ");
    speech.advance(25);
    expect(voice.fetchVoice).not.toHaveBeenCalled();
    expect(speech.spokenText()).toBe("He");
  });

  it("shows captions with text-timed mouth when the voice does not speak the language", async () => {
    const { speech, voice, played, fallbacks } = rig();
    speech.reset();
    speech.append("Bonjour tout le monde. Merci beaucoup. ");
    speech.end();
    for (const entry of voice.asked) entry.answer({ kind: "language" });
    await settle();
    speech.advance(16);
    speech.advance(15);
    expect(speech.spokenText()).toBe("B");
    expect(Math.max(...Object.values(speech.mouth()))).toBeGreaterThan(0);
    expect(played).toEqual([]);
    expect(fallbacks).toEqual(["language"]);
  });

  it("stops asking an Arty that has no voice, and says so once", async () => {
    const { speech, voice, fallbacks } = rig();
    speech.reset();
    speech.append("One. Two. ");
    speech.end();
    for (const entry of voice.asked) entry.answer({ kind: "absent" });
    await settle();
    speech.reset();
    speech.append("Three. Four. ");
    speech.end();
    expect(voice.fetchVoice).toHaveBeenCalledTimes(2);
    expect(speech.isVoiced()).toBe(false);
    expect(fallbacks).toEqual(["absent"]);
  });

  it("tries a missing voice again after a while", async () => {
    const clock = { now: 0 };
    const { speech, voice } = rig("https://arty.example", () => clock.now);
    speech.reset();
    speech.append("One. Two. ");
    speech.end();
    for (const entry of voice.asked) entry.answer({ kind: "absent" });
    await settle();
    clock.now = ABSENT_RETRY_MS - 1;
    speech.reset();
    expect(speech.isVoiced()).toBe(false);
    clock.now = ABSENT_RETRY_MS;
    speech.reset();
    expect(speech.isVoiced()).toBe(true);
  });

  it("asks again after the connection changes", async () => {
    const { speech, voice, voiceKey } = rig();
    speech.reset();
    speech.append("One. Two. ");
    speech.end();
    for (const entry of voice.asked) entry.answer({ kind: "absent" });
    await settle();
    voiceKey.value = "https://other.example";
    speech.reset();
    expect(speech.isVoiced()).toBe(true);
  });

  it("falls back to captions when the audio cannot be played", async () => {
    const { speech, voice, player, fallbacks } = rig();
    speech.reset();
    speech.append("Hello there. ");
    speech.end();
    await voice.speakAll();
    vi.mocked(player.enqueue).mockResolvedValueOnce(0);
    await startSentence(speech);
    speech.advance(25);
    expect(speech.spokenText()).toBe("He");
    expect(fallbacks).toEqual(["failed"]);
  });
});

describe("VoicedSpeech when the audio is interrupted", () => {
  it("shows the sentence at once, empties the player and finishes when the context is suspended mid-sentence", async () => {
    const { speech, voice, played, player, state } = rig();
    speech.reset();
    speech.append("One. Two. ");
    speech.end();
    await voice.speakAll();
    await startSentence(speech);
    expect(played).toEqual(["One."]);
    state.ready = false;
    speech.advance(16);
    expect(speech.spokenText()).toBe("One. ");
    expect(player.stop).toHaveBeenCalled();
    expect(player.isPlaying()).toBe(false);
    for (let frame = 0; frame < 40; frame += 1) {
      speech.advance(50);
      await settle();
    }
    expect(played).toEqual(["One."]);
    expect(speech.spokenText()).toBe("One. Two. ");
    expect(speech.isFinished()).toBe(true);
  });

  it("stops a sentence the audio never finished once its time is up", async () => {
    const { speech, voice, player } = rig();
    speech.reset();
    speech.append("Stuck one. ");
    speech.end();
    await voice.speakAll();
    await startSentence(speech);
    speech.advance(SECONDS_PER_SENTENCE * 1000 + AUDIO_END_GRACE_MS);
    expect(speech.isFinished()).toBe(true);
    expect(player.stop).toHaveBeenCalled();
    expect(player.isPlaying()).toBe(false);
  });

  it("a new turn silences whatever the player still holds", () => {
    const { speech, player } = rig();
    speech.reset();
    expect(player.stop).toHaveBeenCalledOnce();
  });

  it("after mute and unmute the later sentences are asked again without a false notice", async () => {
    const { speech, voice, state, fallbacks } = rig();
    speech.reset();
    speech.append("One. Two. Three. Four. ");
    speech.end();
    state.ready = false;
    speech.silence();
    state.ready = true;
    for (let frame = 0; frame < 60; frame += 1) {
      speech.advance(50);
      await settle();
    }
    const later = voice.asked.slice(FETCHES_AHEAD);
    expect(later.length).toBeGreaterThan(0);
    expect(later.every((entry) => !entry.signal.aborted)).toBe(true);
    for (const entry of later) entry.answer({ kind: "audio", audio: new ArrayBuffer(2) });
    await settle();
    expect(fallbacks).toEqual([]);
  });
});

describe("Conversation Stop with nothing in flight", () => {
  it("still silences the player", () => {
    const { conversation, audio } = voicedConversation([]);
    expect(conversation.stop("stop")).toBeNull();
    expect(audio.stop).toHaveBeenCalledOnce();
  });
});

describe("VoicedSpeech stopping", () => {
  it("stop drops queued sentences, aborts their audio and nothing plays after", async () => {
    const { speech, voice, played, player, state } = rig();
    speech.reset();
    speech.append("One. Two. Three. ");
    speech.end();
    const first = voice.asked[0];
    first.answer({ kind: "audio", audio: new TextEncoder().encode(first.text).buffer as ArrayBuffer });
    await settle();
    await startSentence(speech);
    state.position = 0.5;
    speech.advance(500);
    speech.stop();
    expect(player.stop).toHaveBeenCalled();
    expect(voice.asked[1].signal.aborted).toBe(true);
    voice.asked[1].answer({ kind: "audio", audio: new ArrayBuffer(2) });
    await settle();
    for (let frame = 0; frame < 100; frame += 1) speech.advance(50);
    await settle();
    expect(played).toEqual(["One."]);
    expect(speech.spokenText()).toBe("On");
    expect(speech.isFinished()).toBe(true);
  });

  it("a reply that is still being fetched plays nothing once stopped", async () => {
    const { speech, voice, played } = rig();
    speech.reset();
    speech.append("Late one. ");
    speech.end();
    speech.stop();
    await voice.speakAll();
    for (let frame = 0; frame < 20; frame += 1) speech.advance(50);
    await settle();
    expect(played).toEqual([]);
  });

  it("silence finishes the sentence on screen and shows the rest as captions only", async () => {
    const { speech, voice, played, player, state } = rig();
    speech.reset();
    speech.append("One. Two. Three. ");
    speech.end();
    const first = voice.asked[0];
    first.answer({ kind: "audio", audio: new TextEncoder().encode(first.text).buffer as ArrayBuffer });
    await settle();
    await startSentence(speech);
    state.ready = false;
    speech.silence();
    expect(player.stop).toHaveBeenCalled();
    expect(voice.asked[1].signal.aborted).toBe(true);
    speech.advance(16);
    expect(speech.spokenText()).toBe("One. ");
    for (let frame = 0; frame < 40; frame += 1) {
      speech.advance(50);
      await settle();
    }
    expect(played).toEqual(["One."]);
    expect(speech.spokenText()).toBe("One. Two. Three. ");
    expect(voice.fetchVoice).toHaveBeenCalledTimes(3);
  });
});

function voicedConversation(events: StreamEvent[]) {
  const { speech, player, played, voice, state } = rig();
  const states: string[] = [];
  const captions: string[] = [];
  const audio = { stop: vi.fn(() => player.stop()), isPlaying: () => player.isPlaying(), volume: () => (player.isPlaying() ? 0.2 : 0) };
  const conversation = new Conversation({
    audio,
    speech,
    stream: async function* () {
      for (const event of events) yield event;
    },
    events: {
      onState: (state) => states.push(state),
      onCaption: (spoken) => captions.push(spoken),
      onTool: () => {},
      onTurnStart: () => {},
      onError: () => {},
    },
  });
  return { conversation, speech, player, played, voice, states, captions, audio, state };
}

describe("Conversation with a voice", () => {
  it("speaks the last unfinished sentence when the stream ends, then settles with the whole reply", async () => {
    const { conversation, player, voice, states } = voicedConversation([{ type: "text", text: "Hi. Last bit" }]);
    await conversation.send("hello");
    expect(voice.asked.map((entry) => entry.text)).toEqual(["Hi.", "Last bit"]);
    await voice.speakAll();
    conversation.tick(16);
    await settle();
    player.finish();
    conversation.tick(16);
    conversation.tick(SENTENCE_PAUSE_MS);
    await settle();
    player.finish();
    conversation.tick(16);
    expect(states.at(-1)).toBe("listening");
    expect(conversation.history.at(-1)).toEqual({ role: "assistant", content: "Hi. Last bit" });
  });

  it("moves the mouth from the real audio and reports the sentence emotion", async () => {
    const { conversation, voice } = voicedConversation([{ type: "text", text: "Wonderful! Yes." }]);
    await conversation.send("hello");
    await voice.speakAll();
    conversation.tick(16);
    await settle();
    const frame = conversation.tick(16);
    expect(frame.level).toBeGreaterThan(0);
    expect(frame.emotion).toBe("happy");
  });

  it("Stop keeps the caption at what was heard, even though the audio clock stops with it", async () => {
    const { conversation, voice, captions, state } = voicedConversation([{ type: "text", text: "Hello there friend. Bye. " }]);
    await conversation.send("hello");
    await voice.speakAll();
    conversation.tick(16);
    await settle();
    state.position = 0.5;
    conversation.tick(16);
    const record = conversation.stop("stop");
    expect(record?.spokenText).toBe("Hello ther");
    for (let frame = 0; frame < 20; frame += 1) conversation.tick(50);
    expect(captions.at(-1)).toBe("Hello ther");
    expect(conversation.history.at(-1)).toEqual({ role: "assistant", content: "Hello ther" });
  });

  it("hold-to-talk barge-in stops the voice and drops what was queued", async () => {
    const { conversation, voice, played, audio } = voicedConversation([{ type: "text", text: "One. Two. Three. " }]);
    await conversation.send("hello");
    await voice.speakAll();
    conversation.tick(16);
    await settle();
    const record = conversation.stop("barge-in");
    expect(audio.stop).toHaveBeenCalled();
    expect(record?.reason).toBe("barge-in");
    for (let frame = 0; frame < 40; frame += 1) {
      conversation.tick(50);
      await settle();
    }
    expect(played).toEqual(["One."]);
    expect(conversation.isBusy()).toBe(false);
  });
});
