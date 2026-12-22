import { describe, expect, it, vi } from "vitest";
import { chatRequest, HELD_BODY_HEADER } from "../src/brain";
import type { RoomConfig } from "../src/config";
import { MAX_HEARD_CHARS, newTurnId, TurnReporter } from "../src/turnreport";

const CONFIG: RoomConfig = { baseUrl: "https://arty.example", apiKey: "made-up-key", model: "arty", vrmUrl: "/x.vrm" };
const SIGNAL = new AbortController().signal;

function sentBody(config: RoomConfig): Record<string, unknown> {
  return JSON.parse(String(chatRequest(config, [{ role: "user", content: "hi" }], SIGNAL)[1].body));
}

function rig(answer: () => Promise<Response> = async () => new Response("{}", { status: 200 })) {
  const fetchImpl = vi.fn((_url: string | URL | Request, _init?: RequestInit) => answer());
  let made = 0;
  return { reporter: new TurnReporter(() => `turn-${++made}`, fetchImpl), fetchImpl };
}

describe("reporting a talk-over to the brain", () => {
  it("names the turn in the chat request only when a report may follow", () => {
    const { reporter } = rig();
    expect(sentBody(reporter.tag(CONFIG, true)!).turn_id).toBe("turn-1");
    expect("turn_id" in sentBody(reporter.tag(CONFIG, false)!)).toBe(false);
    expect("turn_id" in sentBody(reporter.tag({ ...CONFIG, plain: true }, true)!)).toBe(false);
    expect(reporter.tag(null, true)).toBeNull();
  });

  it("stops that turn with what was heard, once", async () => {
    const { reporter, fetchImpl } = rig();
    reporter.tag(CONFIG, true);
    await reporter.reportTalkOver("Tomorrow will be");
    await reporter.reportTalkOver("again");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://arty.example/v1/chat/turns/turn-1/stop");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ heard: "Tomorrow will be" });
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer made-up-key");
  });

  it("cuts a very long reply to what the brain keeps and uses the native body hold", async () => {
    const { reporter, fetchImpl } = rig();
    reporter.tag({ ...CONFIG, holdBody: () => "held-1" }, true);
    await reporter.reportTalkOver("a".repeat(MAX_HEARD_CHARS + 50));
    const init = fetchImpl.mock.calls[0][1];
    expect(JSON.parse(String(init?.body)).heard).toHaveLength(MAX_HEARD_CHARS);
    expect((init?.headers as Record<string, string>)[HELD_BODY_HEADER]).toBe("held-1");
  });

  it("reports nothing for a turn that was not named", async () => {
    const { reporter, fetchImpl } = rig();
    reporter.tag(CONFIG, false);
    await reporter.reportTalkOver("x");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("stays quiet with an older brain that has no stop route, or none at all", async () => {
    for (const answer of [async () => new Response("no", { status: 404 }), async () => Promise.reject(new TypeError("down"))]) {
      const { reporter } = rig(answer);
      reporter.tag(CONFIG, true);
      await expect(reporter.reportTalkOver("x")).resolves.toBeUndefined();
    }
  });
});

const LOWER_CASE_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("naming a turn", () => {
  const bytesOf = (value: number) => (bytes: Uint8Array) => bytes.fill(value);

  it("uses the browser's own id where there is one", () => {
    expect(newTurnId({ randomUUID: () => "a-b-c-d-e", getRandomValues: bytesOf(0) })).toBe("a-b-c-d-e");
  });

  it.each([0, 255, 0x5a])("builds a lower-case version 4 id from random bytes of %i on a plain http page", (value) => {
    expect(newTurnId({ getRandomValues: bytesOf(value) })).toMatch(LOWER_CASE_V4);
  });

  it("keeps the random bits apart from the version and variant", () => {
    expect(newTurnId({ getRandomValues: bytesOf(0xff) })).toBe("ffffffff-ffff-4fff-bfff-ffffffffffff");
  });

  it("sends the message unnamed when no random source exists", () => {
    vi.stubGlobal("crypto", undefined);
    try {
      const reporter = new TurnReporter();
      expect(reporter.tag(CONFIG, true)).toEqual(CONFIG);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
