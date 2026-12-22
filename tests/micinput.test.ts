import { afterEach, describe, expect, it, vi } from "vitest";
import { BrowserMic, FRAME_INTERVAL_MS, micProblem } from "../src/micinput";

afterEach(() => vi.useRealTimers());

function fakeTrack() {
  const listeners: Record<string, (() => void)[]> = {};
  const fire = (type: string) => listeners[type]?.forEach((listener) => listener());
  return {
    muted: false,
    stop: vi.fn(),
    addEventListener: (type: string, listener: () => void) => (listeners[type] ??= []).push(listener),
    end: () => fire("ended"),
    mute: () => fire("mute"),
    unmute: () => fire("unmute"),
  };
}

function fakeAudio() {
  const track = fakeTrack();
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream;
  const context = {
    resume: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    createAnalyser: () => ({ fftSize: 0, getFloatTimeDomainData: (samples: Float32Array) => samples.fill(0.5) }),
    createMediaStreamSource: () => ({ connect: () => undefined }),
  };
  return { track, stream, context };
}

function rig(getUserMedia?: () => Promise<MediaStream>) {
  const audio = fakeAudio();
  const ask = vi.fn(getUserMedia ?? (async () => audio.stream));
  const mic = new BrowserMic({ getUserMedia: ask }, () => audio.context as unknown as AudioContext);
  const listener = { onFrame: vi.fn(), onLost: vi.fn(), onMuted: vi.fn() };
  return { ...audio, ask, mic, listener };
}

describe("microphone input", () => {
  it("asks for echo cancellation and hands over frames until closed, then releases everything", async () => {
    vi.useFakeTimers();
    const { mic, listener, ask, track, context } = rig();
    await mic.open(listener);
    expect(ask).toHaveBeenCalledWith({ audio: expect.objectContaining({ echoCancellation: true }) });
    vi.advanceTimersByTime(FRAME_INTERVAL_MS * 3);
    expect(listener.onFrame).toHaveBeenCalledTimes(3);
    mic.close();
    vi.advanceTimersByTime(FRAME_INTERVAL_MS * 3);
    expect(listener.onFrame).toHaveBeenCalledTimes(3);
    expect(track.stop).toHaveBeenCalled();
    expect(context.close).toHaveBeenCalled();
  });

  it("tells when the system mutes the track, including one muted from the start", async () => {
    vi.useFakeTimers();
    const { mic, listener, track } = rig();
    track.muted = true;
    await mic.open(listener);
    track.unmute();
    track.mute();
    expect(listener.onMuted.mock.calls).toEqual([[true], [false], [true]]);
    mic.close();
  });

  it("releases a stream that arrives after it was closed", async () => {
    let arrive: (stream: MediaStream) => void = () => undefined;
    const { mic, listener, track, stream } = rig(() => new Promise<MediaStream>((resolve) => (arrive = resolve)));
    const opening = mic.open(listener);
    mic.close();
    arrive(stream);
    await opening;
    expect(track.stop).toHaveBeenCalled();
    expect(listener.onFrame).not.toHaveBeenCalled();
  });

  it("closes its audio context when permission is refused", async () => {
    const { mic, listener, context } = rig(async () => Promise.reject(new DOMException("no", "NotAllowedError")));
    await expect(mic.open(listener)).rejects.toThrow("no");
    expect(context.close).toHaveBeenCalled();
  });

  it("reports an unplugged device once", async () => {
    const { mic, listener, track } = rig();
    await mic.open(listener);
    track.end();
    track.end();
    expect(listener.onLost).toHaveBeenCalledTimes(1);
  });

  it("names what went wrong", () => {
    expect(micProblem(new DOMException("", "NotAllowedError"))).toBe("blocked");
    expect(micProblem(new DOMException("", "NotFoundError"))).toBe("missing");
    expect(micProblem(new DOMException("", "NotReadableError"))).toBe("busy");
    expect(micProblem(null)).toBe("failed");
  });
});
