import { afterEach, describe, expect, it, vi } from "vitest";
import { AudioQueue } from "../src/audio";
import { BrowserMic } from "../src/micinput";

afterEach(() => vi.unstubAllGlobals());

class FakeContext extends EventTarget {
  state = "running" as string;
  currentTime = 0;
  destination = {};
  sources: { onended: (() => void) | null; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[] = [];
  resume = vi.fn(async () => {
    this.state = "running";
  });
  close = vi.fn(async () => {
    this.state = "closed";
  });
  createAnalyser = () => ({ fftSize: 0, connect: () => {}, getFloatTimeDomainData: () => {} });
  createGain = () => ({ gain: { value: 1 }, connect: () => {} });
  createMediaStreamSource = () => ({ connect: () => {} });
  createBufferSource = () => {
    const source = { buffer: null, onended: null, connect: () => {}, start: vi.fn(), stop: vi.fn() };
    this.sources.push(source);
    return source;
  };
  decodeAudioData = async () => ({ duration: 2 });

  change(state: string): void {
    this.state = state;
    this.dispatchEvent(new Event("statechange"));
  }
}

function page() {
  const document = Object.assign(new EventTarget(), { hidden: false });
  const mediaDevices = new EventTarget();
  vi.stubGlobal("document", document);
  vi.stubGlobal("navigator", { mediaDevices });
  return { document, mediaDevices };
}

function player() {
  const contexts: FakeContext[] = [];
  const queue = new AudioQueue(() => {
    const context = new FakeContext();
    contexts.push(context);
    return context as unknown as AudioContext;
  });
  return { queue, contexts };
}

describe("sound comes back", () => {
  it("opens nothing for page events before the first click", () => {
    const { document, mediaDevices } = page();
    const { contexts } = player();
    for (const type of ["visibilitychange", "pointerdown", "keydown"]) document.dispatchEvent(new Event(type));
    mediaDevices.dispatchEvent(new Event("devicechange"));
    expect(contexts).toHaveLength(0);
  });

  it.each(["suspended", "interrupted"])("resumes by itself after the context is %s", async (state) => {
    page();
    const { queue, contexts } = player();
    queue.unlock();
    contexts[0]!.change(state);
    expect(contexts[0]!.resume).toHaveBeenCalledOnce();
  });

  it("waits for the tab to be visible again, then resumes", () => {
    const { document } = page();
    const { queue, contexts } = player();
    queue.unlock();
    document.hidden = true;
    contexts[0]!.change("interrupted");
    expect(contexts[0]!.resume).not.toHaveBeenCalled();
    document.hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(contexts[0]!.resume).toHaveBeenCalledOnce();
  });

  it.each(["pointerdown", "keydown"])("tries again on the next %s when the system refused", (type) => {
    const { document } = page();
    const { queue, contexts } = player();
    queue.unlock();
    contexts[0]!.resume.mockImplementationOnce(async () => Promise.reject(new Error("in a call")));
    contexts[0]!.change("interrupted");
    document.dispatchEvent(new Event(type));
    expect(contexts[0]!.resume).toHaveBeenCalledTimes(2);
  });

  it("resumes after the output device changes", () => {
    const { mediaDevices } = page();
    const { queue, contexts } = player();
    queue.unlock();
    contexts[0]!.state = "suspended";
    mediaDevices.dispatchEvent(new Event("devicechange"));
    expect(contexts[0]!.resume).toHaveBeenCalledOnce();
  });

  it("does not start the same sentence a second time when it comes back", async () => {
    page();
    const { queue, contexts } = player();
    queue.unlock();
    await queue.enqueue(new ArrayBuffer(8));
    contexts[0]!.change("interrupted");
    await Promise.resolve();
    expect(contexts[0]!.sources).toHaveLength(1);
    expect(contexts[0]!.sources[0]!.start).toHaveBeenCalledOnce();
  });

  it("opens one new context on the next click when the old one was closed", async () => {
    page();
    const { queue, contexts } = player();
    queue.unlock();
    await queue.enqueue(new ArrayBuffer(8));
    contexts[0]!.change("closed");
    queue.unlock();
    queue.unlock();
    expect(contexts).toHaveLength(2);
    expect(queue.canPlay()).toBe(true);
    expect(queue.isPlaying()).toBe(false);
    expect(await queue.enqueue(new ArrayBuffer(8))).toBe(2);
  });

  it("leaves a running context alone", () => {
    const { document, mediaDevices } = page();
    const { queue, contexts } = player();
    queue.unlock();
    contexts[0]!.resume.mockClear();
    document.dispatchEvent(new Event("pointerdown"));
    mediaDevices.dispatchEvent(new Event("devicechange"));
    expect(contexts[0]!.resume).not.toHaveBeenCalled();
  });

  it("hears a tap or key before the page can stop it, and lets go the same way", async () => {
    const { document } = page();
    const added = vi.spyOn(document, "addEventListener");
    const removed = vi.spyOn(document, "removeEventListener");
    const context = new FakeContext();
    const stream = { getTracks: () => [], getAudioTracks: () => [] } as unknown as MediaStream;
    const mic = new BrowserMic({ getUserMedia: async () => stream }, () => context as unknown as AudioContext);
    await mic.open({ onFrame: () => {}, onLost: () => {}, onMuted: () => {} });
    mic.close();
    for (const calls of [added.mock.calls, removed.mock.calls]) {
      for (const type of ["pointerdown", "keydown"]) expect(calls.find((call) => call[0] === type)?.[2]).toEqual({ capture: true });
    }
  });

  it("stops asking a system that keeps refusing, until a tap", () => {
    vi.useFakeTimers();
    const { document, mediaDevices } = page();
    const { queue, contexts } = player();
    queue.unlock();
    const context = contexts[0]!;
    context.resume.mockImplementation(async () => {
      if (context.resume.mock.calls.length < 100) context.change("suspended");
    });
    context.change("suspended");
    mediaDevices.dispatchEvent(new Event("devicechange"));
    expect(context.resume).toHaveBeenCalledTimes(3);
    context.resume.mockImplementation(async () => undefined);
    document.dispatchEvent(new Event("pointerdown"));
    expect(context.resume).toHaveBeenCalledTimes(4);
    vi.advanceTimersByTime(10_000);
    context.change("suspended");
    expect(context.resume).toHaveBeenCalledTimes(5);
    vi.useRealTimers();
  });

  it("stops listening to a context it has thrown away", () => {
    const { document } = page();
    const { queue, contexts } = player();
    queue.unlock();
    contexts[0]!.change("closed");
    queue.unlock();
    contexts[0]!.resume.mockClear();
    contexts[0]!.change("suspended");
    document.dispatchEvent(new Event("pointerdown"));
    expect(contexts[0]!.resume).not.toHaveBeenCalled();
  });

  it("stops listening to the page once the microphone is released", async () => {
    const { document, mediaDevices } = page();
    const context = new FakeContext();
    const stream = { getTracks: () => [], getAudioTracks: () => [] } as unknown as MediaStream;
    const mic = new BrowserMic({ getUserMedia: async () => stream }, () => context as unknown as AudioContext);
    await mic.open({ onFrame: () => {}, onLost: () => {}, onMuted: () => {} });
    context.resume.mockClear();
    context.change("interrupted");
    expect(context.resume).toHaveBeenCalledOnce();
    mic.close();
    context.resume.mockClear();
    context.change("suspended");
    document.dispatchEvent(new Event("pointerdown"));
    mediaDevices.dispatchEvent(new Event("devicechange"));
    expect(context.resume).not.toHaveBeenCalled();
  });
});
