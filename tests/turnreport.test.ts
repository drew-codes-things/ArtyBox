import { describe, expect, it, vi } from "vitest";
import { chatRequest, HELD_BODY_HEADER } from "../src/brain";
import type { RoomConfig } from "../src/config";
import { MAX_HEARD_CHARS, TurnReporter } from "../src/turnreport";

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
