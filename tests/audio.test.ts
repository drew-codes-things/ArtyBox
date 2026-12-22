import { describe, expect, it, vi } from "vitest";
import { AudioQueue } from "../src/audio";

interface FakeSource {
  buffer: { duration: number } | null;
  onended: (() => void) | null;
  connect: () => void;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
}

function fakeContext(state: AudioContextState = "running", decode = (data: ArrayBuffer) => Promise.resolve({ duration: data.byteLength / 10 })) {
  const sources: FakeSource[] = [];
  const context = {
    state,
    currentTime: 0,
    destination: {},
    resume: vi.fn(async () => {
      context.state = "running";
    }),
    createAnalyser: () => ({ fftSize: 0, connect: () => {}, getFloatTimeDomainData: () => {} }),
    createGain: () => ({ gain: { value: 1 }, connect: () => {} }),
    createBufferSource: () => {
      const source: FakeSource = { buffer: null, onended: null, connect: () => {}, start: vi.fn(), stop: vi.fn() };
      sources.push(source);
      return source;
    },
    decodeAudioData: vi.fn(decode),
  };
  return { context, sources, factory: vi.fn(() => context as unknown as AudioContext) };
}

describe("AudioQueue", () => {
  it("opens no audio context before a user gesture, so nothing autoplays", async () => {
    const { factory } = fakeContext();
    const queue = new AudioQueue(factory);
    expect(queue.canPlay()).toBe(false);
    expect(await queue.enqueue(new ArrayBuffer(20))).toBe(0);
    expect(factory).not.toHaveBeenCalled();
  });

  it("plays after unlock and reports the sentence length", async () => {
    const { factory, sources } = fakeContext();
    const queue = new AudioQueue(factory);
    queue.unlock();
    expect(queue.canPlay()).toBe(true);
    expect(await queue.enqueue(new ArrayBuffer(20))).toBe(2);
    expect(sources[0].start).toHaveBeenCalledOnce();
    expect(queue.isPlaying()).toBe(true);
    sources[0].onended?.();
    expect(queue.isPlaying()).toBe(false);
  });

  it("reports how far the current sentence has played on the audio clock", async () => {
    const { factory, context, sources } = fakeContext();
    const queue = new AudioQueue(factory);
    queue.unlock();
    context.currentTime = 5;
    await queue.enqueue(new ArrayBuffer(20));
    context.currentTime = 6.5;
    expect(queue.position()).toBe(1.5);
    sources[0].onended?.();
    expect(queue.position()).toBe(0);
  });

  it("resumes a suspended context on the gesture", () => {
    const { factory, context } = fakeContext("suspended");
    const queue = new AudioQueue(factory);
    queue.unlock();
    expect(context.resume).toHaveBeenCalledOnce();
  });

  it("does not count a context that stays suspended or is interrupted as playable", async () => {
    const { factory, context } = fakeContext("suspended");
    context.resume = vi.fn(async () => {});
    const queue = new AudioQueue(factory);
    queue.unlock();
    expect(queue.canPlay()).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(queue.canPlay()).toBe(false);
    expect(await queue.enqueue(new ArrayBuffer(20))).toBe(0);
    (context as { state: string }).state = "interrupted";
    expect(queue.canPlay()).toBe(false);
  });

  it("mute stops the sound at once and refuses more", async () => {
    const { factory, sources } = fakeContext();
    const queue = new AudioQueue(factory);
    queue.unlock();
    await queue.enqueue(new ArrayBuffer(20));
    queue.setMuted(true);
    expect(sources[0].stop).toHaveBeenCalledOnce();
    expect(queue.isPlaying()).toBe(false);
    expect(queue.canPlay()).toBe(false);
    expect(await queue.enqueue(new ArrayBuffer(20))).toBe(0);
    expect(sources).toHaveLength(1);
  });

  it("drops a sentence that was still decoding when stopped", async () => {
    let finish: (value: { duration: number }) => void = () => {};
    const { factory, sources } = fakeContext("running", () => new Promise((resolve) => (finish = resolve)));
    const queue = new AudioQueue(factory);
    queue.unlock();
    const playing = queue.enqueue(new ArrayBuffer(20));
    queue.stop();
    finish({ duration: 2 });
    expect(await playing).toBe(0);
    expect(sources).toHaveLength(0);
  });

  it("treats audio it cannot decode as not played", async () => {
    const { factory } = fakeContext("running", () => Promise.reject(new Error("bad audio")));
    const queue = new AudioQueue(factory);
    queue.unlock();
    expect(await queue.enqueue(new ArrayBuffer(20))).toBe(0);
  });
});

describe("sound blocked by the browser", () => {
  it("is not claimed before any gesture, and is when the context stays suspended", () => {
    const { factory, context } = fakeContext("suspended");
    context.resume.mockImplementation(() => new Promise<void>(() => undefined));
    const queue = new AudioQueue(factory);
    expect(queue.isBlocked()).toBe(false);
    queue.unlock();
    expect(queue.isBlocked()).toBe(true);
    context.state = "running";
    expect(queue.isBlocked()).toBe(false);
  });

  it("is not claimed while muted", () => {
    const { factory, context } = fakeContext("suspended");
    context.resume.mockImplementation(() => new Promise<void>(() => undefined));
    const queue = new AudioQueue(factory);
    queue.unlock();
    queue.setMuted(true);
    expect(queue.isBlocked()).toBe(false);
  });
});
