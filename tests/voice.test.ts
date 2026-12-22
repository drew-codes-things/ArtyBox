import { describe, expect, it, vi } from "vitest";
import { MAX_SENTENCE_AUDIO_BYTES, SPEECH_PATH, fetchSentenceAudio } from "../src/voice";
import type { RoomConfig } from "../src/config";
import { HELD_BODY_HEADER } from "../src/brain";

const CONFIG: RoomConfig = { baseUrl: "https://arty.example", apiKey: "device-key", model: "arty", vrmUrl: "/avatars/default.vrm" };
const WAV = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4]);

function answering(status: number, body: BodyInit | null = null, headers: Record<string, string> = {}) {
  return vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(body, { status, headers }));
}

describe("fetchSentenceAudio", () => {
  it("posts one sentence to the speech route with the key", async () => {
    const fetchImpl = answering(200, WAV);
    await fetchSentenceAudio(CONFIG, "Hello there.", new AbortController().signal, fetchImpl);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(CONFIG.baseUrl + SPEECH_PATH);
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer device-key");
    expect(JSON.parse(String(init?.body))).toEqual({ text: "Hello there." });
    expect(init?.redirect).toBe("error");
  });

  it("lets the native app hold the body, as it does for the other posts", async () => {
    const fetchImpl = answering(200, WAV);
    const holdBody = vi.fn(() => "held-9");
    await fetchSentenceAudio({ ...CONFIG, holdBody }, "Hi.", new AbortController().signal, fetchImpl);
    const init = fetchImpl.mock.calls[0][1];
    expect(holdBody).toHaveBeenCalledWith(init?.body);
    expect((init?.headers as Record<string, string>)[HELD_BODY_HEADER]).toBe("held-9");
  });

  it("returns the audio bytes", async () => {
    const answer = await fetchSentenceAudio(CONFIG, "Hi.", new AbortController().signal, answering(200, WAV));
    expect(answer.kind).toBe("audio");
    if (answer.kind === "audio") expect(new Uint8Array(answer.audio)).toEqual(WAV);
  });

  it("says the voice is absent on an Arty without the route or without a voice", async () => {
    for (const status of [404, 405, 501]) {
      expect(await fetchSentenceAudio(CONFIG, "Hi.", new AbortController().signal, answering(status))).toEqual({ kind: "absent" });
    }
  });

  it("says when the voice does not speak the language", async () => {
    expect(await fetchSentenceAudio(CONFIG, "Bonjour.", new AbortController().signal, answering(422))).toEqual({ kind: "language" });
  });

  it("treats refusals, busy servers, empty and oversized audio as a failed sentence", async () => {
    const signal = new AbortController().signal;
    for (const fetchImpl of [
      answering(429),
      answering(502),
      answering(401),
      answering(200, new Uint8Array()),
      answering(200, WAV, { "Content-Length": String(MAX_SENTENCE_AUDIO_BYTES + 1) }),
    ]) {
      expect(await fetchSentenceAudio(CONFIG, "Hi.", signal, fetchImpl)).toEqual({ kind: "failed" });
    }
  });

  it("gives up when the voice takes too long", async () => {
    const hanging = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
    );
    expect(await fetchSentenceAudio(CONFIG, "Hi.", new AbortController().signal, hanging, 5)).toEqual({ kind: "failed" });
  });

  it("stops asking when the reply is stopped", async () => {
    const controller = new AbortController();
    let seen: AbortSignal | undefined;
    const hanging = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      seen = init?.signal ?? undefined;
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
    });
    const pending = fetchSentenceAudio(CONFIG, "Hi.", controller.signal, hanging);
    controller.abort();
    expect(await pending).toEqual({ kind: "failed" });
    expect(seen?.aborted).toBe(true);
  });
});
