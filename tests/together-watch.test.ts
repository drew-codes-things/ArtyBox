import { describe, expect, it, vi } from "vitest";
import { chatRequest } from "../src/brain";
import type { RoomConfig } from "../src/config";
import { Conversation, type ConversationEvents } from "../src/conversation";
import type { StreamEvent } from "../src/stream";
import { TurnReporter } from "../src/turnreport";
import { DUCKED_SHARE, MAX_DUCK_MS, Ducker } from "../src/together/duck";
import { BeatTracker, CLOCK_CYCLE_SECONDS, LOOK_EVERY_MAX_SECONDS, PersonGlance, SWAY_ANGLE, Sway } from "../src/together/motion";
import { FILM_TAIL_MS, Watch, mediaKind, type WatchDeps } from "../src/together/watch";
import { TextTimedSpeech } from "../src/visemes";
import { MAX_SUBTITLE_BYTES } from "../src/together/subtitles";

describe("ducking", () => {
  it("lowers the volume while speaking and puts it back exactly", () => {
    const player = { volume: 0.7 };
    const ducker = new Ducker(player);
    ducker.follow(true);
    ducker.follow(true);
    expect(player.volume).toBeCloseTo(0.7 * DUCKED_SHARE);
    ducker.follow(false);
    expect(player.volume).toBe(0.7);
  });

  it("gives the volume back after its own time limit and does not duck again for the same speech", () => {
    vi.useFakeTimers();
    try {
      const player = { volume: 0.7 };
      const ducker = new Ducker(player);
      ducker.follow(true);
      expect(MAX_DUCK_MS).toBe(30000);
      vi.advanceTimersByTime(MAX_DUCK_MS);
      expect(player.volume).toBe(0.7);
      ducker.follow(true);
      expect(player.volume).toBe(0.7);
      ducker.follow(false);
      ducker.follow(true);
      expect(player.volume).toBeCloseTo(0.7 * DUCKED_SHARE);
      ducker.release();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a volume the person chose while ducked", () => {
    const player = { volume: 1 };
    const ducker = new Ducker(player);
    ducker.follow(true);
    player.volume = 0.6;
    ducker.follow(true);
    ducker.release();
    expect(player.volume).toBe(0.6);
  });
});

function run(sway: Sway, seconds: number, input: Partial<Parameters<Sway["step"]>[0]> = {}): number[] {
  return Array.from({ length: seconds * 50 }, () => sway.step({ deltaSeconds: 0.02, swaying: true, energy: null, reducedMotion: false, ...input }));
}

describe("sway", () => {
  it("sways gently from the clock and settles when the music stops", () => {
    const sway = new Sway();
    const angles = run(sway, Math.ceil(CLOCK_CYCLE_SECONDS) * 3);
    expect(Math.max(...angles)).toBeGreaterThan(SWAY_ANGLE * 0.9);
    expect(Math.max(...angles.map(Math.abs))).toBeLessThanOrEqual(SWAY_ANGLE);
    expect(Math.abs(run(sway, 4, { swaying: false }).at(-1)!)).toBeLessThan(0.001);
  });

  it("holds still with reduced motion", () => {
    expect(new Set(run(new Sway(), 3, { reducedMotion: true }))).toEqual(new Set([0]));
  });

  it("finds a steady beat and ignores silence", () => {
    const beats = new BeatTracker();
    for (let step = 0; step < 500; step += 1) beats.push(step % 25 === 0 ? 0.5 : 0.05, 0.02);
    expect(beats.beatSeconds()).toBeCloseTo(0.5, 1);
    const silent = new BeatTracker();
    for (let step = 0; step < 500; step += 1) silent.push(0, 0.02);
    expect(silent.beatSeconds()).toBeNull();
  });

  it("glances back toward the person now and then, not with reduced motion", () => {
    const glance = new PersonGlance(() => 0.5);
    const looks = Array.from({ length: LOOK_EVERY_MAX_SECONDS * 20 }, () => glance.step(0.05, -0.5, false));
    expect(looks[0]).toBe(0);
    expect(Math.max(...looks)).toBeGreaterThan(0.3);
    const still = new PersonGlance(() => 0);
    expect(Array.from({ length: 1000 }, () => still.step(0.05, -0.5, true)).every((yaw) => yaw === 0)).toBe(true);
  });
});

function watchRig() {
  const player = { src: "", volume: 0.8, muted: false, currentTime: 0, paused: false, ended: false, pause: vi.fn(), play: vi.fn(async () => undefined), load: vi.fn(), removeAttribute: vi.fn() };
  const links = { createObjectURL: vi.fn(() => "blob:film"), revokeObjectURL: vi.fn() };
  const listener = { energy: vi.fn(() => 0.1), close: vi.fn() };
  const state = { now: 0, speaking: false, signal: null as AbortSignal | null };
  const deps: WatchDeps = {
    player,
    links,
    listen: vi.fn(() => listener),
    characterSpeaking: () => state.speaking,
    request: (_messages, signal) => {
      state.signal = signal;
      return (async function* (): AsyncGenerator<StreamEvent> {
        await new Promise((resolve) => signal.addEventListener("abort", resolve));
      })();
    },
    ready: () => true,
    busy: () => false,
    personSpeaking: () => false,
    say: () => true,
    isSaying: () => false,
    hush: vi.fn(),
    onDropped: vi.fn(),
    onFailed: vi.fn(),
    now: () => state.now,
    random: () => 0.5,
  };
  return { watch: new Watch(deps), player, links, listener, state, deps };
}

const film = () => new File(["x"], "film.mp4", { type: "video/mp4" });

describe("together session", () => {
  it("knows video from music and refuses other files", () => {
    expect(mediaKind({ name: "a.mp4", type: "video/mp4" })).toBe("video");
    expect(mediaKind({ name: "a.flac", type: "" })).toBe("music");
    expect(mediaKind({ name: "a.html", type: "text/html" })).toBeNull();
    expect(watchRig().watch.load(new File(["x"], "page.html", { type: "text/html" }))).toBe(false);
  });

  it("frees the file, restores the volume and stops work on leaving", () => {
    const { watch, player, links, listener, state } = watchRig();
    watch.load(new File(["x"], "song.mp3", { type: "audio/mpeg" }));
    watch.startListening();
    watch.askNow();
    state.speaking = true;
    watch.tick();
    expect(player.volume).toBeLessThan(0.8);
    watch.close();
    expect(player.volume).toBe(0.8);
    expect(player.removeAttribute).toHaveBeenCalledWith("src");
    expect(links.revokeObjectURL).toHaveBeenCalledWith("blob:film");
    expect(listener.close).toHaveBeenCalled();
    expect(state.signal?.aborted).toBe(true);
    expect(watch.isOpen()).toBe(false);
    expect(watch.askNow()).toBe("unready");
  });

  it("listens for a beat only for music", () => {
    const { watch, deps } = watchRig();
    watch.load(film());
    watch.startListening();
    expect(deps.listen).not.toHaveBeenCalled();
  });

  it("reads UTF-16 subtitles by their byte order mark", async () => {
    const text = "\uFEFF1\r\n00:00:01,000 --> 00:00:02,000\r\nhéllo\r\n";
    const little = Buffer.from(text, "utf16le");
    for (const bytes of [little, Buffer.from(little).swap16()]) {
      const { watch } = watchRig();
      watch.load(film());
      expect(await watch.addSubtitles(new Blob([new Uint8Array(bytes)]))).toBe(1);
    }
  });

  it("reads no further into a subtitle file than the size cap", async () => {
    const { watch } = watchRig();
    watch.load(film());
    const late = "\n\n00:00:01.000 --> 00:00:02.000\ntoo far in";
    expect(await watch.addSubtitles(new Blob(["x".repeat(MAX_SUBTITLE_BYTES), late]))).toBe(0);
  });

  it("ignores subtitles that finish reading after another file was opened", async () => {
    const { watch } = watchRig();
    watch.load(film());
    const reading = watch.addSubtitles(new Blob(["00:00:01.000 --> 00:00:02.000\nhi"]));
    watch.load(film());
    expect(await reading).toBe(0);
  });

  it("ignores subtitles that finish reading after leaving", async () => {
    const { watch } = watchRig();
    watch.load(film());
    const reading = watch.addSubtitles(new Blob(["00:00:01.000 --> 00:00:02.000\nhi"]));
    watch.close();
    expect(await reading).toBe(0);
  });
});

describe("whether the file can be heard", () => {
  function playing() {
    const r = watchRig();
    r.watch.load(film());
    r.state.now = 60000;
    return r;
  }

  it("counts for one and a half seconds after it stops and no longer", () => {
    const { watch, player, state } = playing();
    expect(watch.filmAudible()).toBe(true);
    player.paused = true;
    state.now += 1500;
    expect(FILM_TAIL_MS).toBe(1500);
    expect(watch.filmAudible()).toBe(true);
    state.now += 1;
    expect(watch.filmAudible()).toBe(false);
  });

  it.each([["muted", { muted: true }], ["at volume 0", { volume: 0 }]])("is silent %s, also when paused or started like that", (_name, silent) => {
    const { watch, player } = playing();
    Object.assign(player, silent);
    expect(watch.filmAudible()).toBe(false);
    watch.noteStarted();
    watch.tick();
    expect(watch.filmAudible()).toBe(false);
    player.paused = true;
    watch.noteStopped();
    expect(watch.filmAudible()).toBe(false);
  });

  it("is heard at once when unmuted, also between two looks", () => {
    const { watch, player } = playing();
    player.muted = true;
    expect(watch.filmAudible()).toBe(false);
    player.muted = false;
    watch.noteSound();
    player.muted = true;
    expect(watch.filmAudible()).toBe(true);
  });

  it("is noted on the tick", () => {
    const { watch, player, state } = playing();
    watch.tick();
    state.now += 100;
    player.paused = true;
    expect(watch.filmAudible()).toBe(true);
  });

  it("is noted on the pause", () => {
    const { watch, player, state } = playing();
    player.paused = true;
    watch.noteStopped();
    state.now += 100;
    expect(watch.filmAudible()).toBe(true);
  });

  it("is noted on the start", () => {
    const { watch, player } = playing();
    watch.noteStarted();
    player.paused = true;
    expect(watch.filmAudible()).toBe(true);
  });

  it("is noted when a hold pauses it, with no look before", () => {
    const { watch, player, state } = playing();
    player.pause.mockImplementation(() => void (player.paused = true));
    const held = watch.holdFilm(() => undefined);
    state.now += FILM_TAIL_MS * 2;
    expect(held.wasAudible()).toBe(true);
  });

  it("is noted on closing", () => {
    const { watch } = playing();
    watch.close();
    expect(watch.filmAudible()).toBe(true);
  });

  it("was audible during a hold only if it made a sound", () => {
    const { watch, player } = playing();
    player.muted = true;
    const silent = watch.holdFilm(() => undefined);
    expect(player.pause).toHaveBeenCalled();
    player.paused = true;
    watch.noteStopped();
    player.paused = false;
    watch.noteStarted();
    expect(silent.wasAudible()).toBe(false);
    player.muted = false;
    watch.noteSound();
    player.paused = true;
    expect(silent.wasAudible()).toBe(true);
  });

  it("resumes only the film it paused, and only if nobody touched it", () => {
    const { watch, player } = playing();
    const hold = () => {
      player.paused = false;
      const held = watch.holdFilm(() => undefined);
      player.paused = true;
      return held;
    };
    hold().release();
    expect(player.play).toHaveBeenCalledTimes(1);
    const started = hold();
    watch.noteStarted();
    started.release();
    const replaced = hold();
    watch.load(film());
    replaced.release();
    watch.holdFilm(() => undefined).release();
    const running = hold();
    player.paused = false;
    running.release();
    expect(player.play).toHaveBeenCalledTimes(1);
  });

  it("gives the volume back when the page is hidden, and lets the timer of the old turn go", () => {
    vi.useFakeTimers();
    try {
      const { watch, player, state } = playing();
      state.speaking = true;
      watch.tick();
      expect(player.volume).toBeLessThan(0.8);
      watch.hide();
      expect(player.volume).toBe(0.8);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

function talk(extra: Partial<ConversationEvents> = {}) {
  const states: string[] = [];
  const requests: unknown[] = [];
  const conversation = new Conversation({
    audio: { stop: vi.fn(), isPlaying: () => false, volume: () => 0 },
    speech: new TextTimedSpeech(10),
    stream: async function* (messages) {
      requests.push(structuredClone(messages));
      yield { type: "text", text: "Answer." } satisfies StreamEvent;
    },
    events: { onState: (next) => states.push(next), onCaption: () => undefined, onTool: () => undefined, onTurnStart: () => undefined, onError: () => undefined, ...extra },
  });
  return { conversation, states, requests };
}

describe("saying a comment", () => {
  it("speaks it without putting it in the history", async () => {
    const { conversation, states, requests } = talk();
    expect(conversation.say("Nice view.")).toBe(true);
    expect(conversation.isSayingAside()).toBe(true);
    conversation.tick(5000);
    expect(states).toEqual(["speaking", "listening"]);
    expect(conversation.history).toEqual([]);
    await conversation.send("hello");
    conversation.tick(5000);
    expect(requests).toEqual([[{ role: "user", content: "hello" }]]);
    expect(conversation.history.map((message) => message.content)).toEqual(["hello", "Answer."]);
  });

  it("moves with the feeling and gesture it is given", () => {
    const onGesture = vi.fn(() => true);
    const { conversation } = talk({ onGesture });
    conversation.say("Nice view.", [{ type: "emotion", name: "happy", strength: 0.5, seconds: 5 }, { type: "gesture", name: "nod" }]);
    expect(conversation.tick(20)).toMatchObject({ emotion: "happy", strength: 0.5 });
    expect(onGesture).toHaveBeenCalledWith("nod");
  });

  it("keeps a stopped comment out of the history and refuses while busy", async () => {
    const { conversation } = talk();
    await conversation.send("hello");
    expect(conversation.say("Over you.")).toBe(false);
    expect(conversation.isSayingAside()).toBe(false);
    conversation.tick(5000);
    conversation.say("A long remark about the view.");
    conversation.tick(100);
    conversation.stop("stop");
    expect(conversation.history.map((message) => message.content)).toEqual(["hello", "Answer."]);
  });
});

describe("comment requests", () => {
  const config: RoomConfig = { baseUrl: "http://brain:1", apiKey: "", model: "arty", vrmUrl: "/x.vrm" };
  const bodyOf = (active: RoomConfig) => JSON.parse(chatRequest(active, [], new AbortController().signal)[1].body as string) as Record<string, unknown>;

  it("turns tools off for a comment only, and not for a plain server", () => {
    expect(bodyOf({ ...config, toolsOff: true }).tool_choice).toBe("none");
    expect(bodyOf(config)).not.toHaveProperty("tool_choice");
    expect(bodyOf({ ...config, toolsOff: true, plain: true })).not.toHaveProperty("tool_choice");
  });

  it("does not report a talk-over of a comment against an earlier turn", async () => {
    const fetchImpl = vi.fn(async () => new Response(""));
    const turns = new TurnReporter(() => "id-1", fetchImpl as unknown as typeof fetch);
    turns.tag(config, true);
    turns.forget();
    await turns.reportTalkOver("Nice view.");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
