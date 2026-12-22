import { describe, expect, it } from "vitest";
import { ActivityTracker, MIN_SHOW_MS, categoryForTool, watchActivity } from "../src/activity";
import type { StreamEvent } from "../src/stream";

describe("tool names", () => {
  it.each([
    ["web_search", "searching"],
    ["research__web_search", "searching"],
    ["workspace__gmail_search", "searching"],
    ["grep", "searching"],
    ["check_price", "searching"],
    ["read_web_page", "reading"],
    ["read_attached_file", "reading"],
    ["workspace__read_file", "reading"],
    ["list_show", "reading"],
    ["weather", "reading"],
    ["calendar_events", "reading"],
    ["note_save", "writing"],
    ["write_file", "writing"],
    ["edit_file", "writing"],
    ["calendar_add", "writing"],
    ["workspace__gmail_send", "writing"],
    ["make_document", "writing"],
    ["workspace__run_command", "computer"],
    ["run_command", "computer"],
    ["computer_read_file", "computer"],
    ["chrome_click", "computer"],
    ["workspace__browser_open", "computer"],
    ["wake_pc", "computer"],
    ["made_up_tool", "working"],
    ["", "working"],
    ["__proto__", "working"],
    ["research__weather", "reading"],
    ["desktop-tools__note_save", "writing"],
  ])("shows %s as %s", (name, activity) => {
    expect(categoryForTool(name)).toBe(activity);
  });
});

describe("activity tracker", () => {
  it("shows the first state at once and holds it for the minimum time", () => {
    const tracker = new ActivityTracker();
    const turn = tracker.begin(1000);
    expect(tracker.current(1000)).toBe("thinking");
    tracker.observe(turn, { type: "tool", name: "web_search" }, 1010);
    expect(tracker.current(1000 + MIN_SHOW_MS - 1)).toBe("thinking");
    expect(tracker.current(1000 + MIN_SHOW_MS)).toBe("searching");
  });

  it("keeps only the latest of several quick changes", () => {
    const tracker = new ActivityTracker();
    const turn = tracker.begin(0);
    tracker.observe(turn, { type: "tool", name: "web_search" }, 10);
    tracker.observe(turn, { type: "tool", name: "write_file" }, 20);
    expect(tracker.current(MIN_SHOW_MS)).toBe("writing");
  });

  it("does not blink when the same state comes back before the change applies", () => {
    const tracker = new ActivityTracker();
    const turn = tracker.begin(0);
    tracker.observe(turn, { type: "text", text: "a" }, 10);
    tracker.observe(turn, { type: "tool", name: "made_up_tool" }, 20);
    tracker.observe(turn, { type: "text", text: "b" }, 30);
    expect(tracker.current(MIN_SHOW_MS - 1)).toBe("thinking");
    expect(tracker.current(MIN_SHOW_MS)).toBeNull();
  });

  it("goes idle when the reply arrives and ignores keepalives", () => {
    const tracker = new ActivityTracker();
    const turn = tracker.begin(0);
    tracker.observe(turn, { type: "working" }, 5000);
    expect(tracker.current(5000)).toBe("thinking");
    tracker.observe(turn, { type: "text", text: "Hi" }, 6000);
    expect(tracker.current(6000)).toBeNull();
  });

  it("clears at once on an error", () => {
    const tracker = new ActivityTracker();
    const turn = tracker.begin(0);
    tracker.observe(turn, { type: "error", message: "no" }, 1);
    expect(tracker.current(1)).toBeNull();
    tracker.observe(turn, { type: "tool", name: "web_search" }, 2);
    expect(tracker.current(2)).toBeNull();
  });

  it("ignores a late event from a turn that was replaced", () => {
    const tracker = new ActivityTracker();
    const old = tracker.begin(0);
    tracker.begin(10);
    tracker.fail(old);
    tracker.finish(old, 20);
    expect(tracker.current(2000)).toBe("thinking");
  });
});

describe("a change nobody has polled for", () => {
  it("still takes effect before the next request replaces it", () => {
    const tracker = new ActivityTracker();
    const turn = tracker.begin(0);
    tracker.observe(turn, { type: "tool", name: "web_search" }, 10);
    tracker.observe(turn, { type: "text", text: "a" }, 2000);
    expect(tracker.current(2000)).toBe("searching");
  });
});

async function* events(list: StreamEvent[], failure?: Error): AsyncGenerator<StreamEvent> {
  yield* list;
  if (failure) throw failure;
}

describe("watching a reply stream", () => {
  const clock = () => 0;

  it("passes every event through and goes idle at the end", async () => {
    const tracker = new ActivityTracker();
    const seen: StreamEvent[] = [];
    const source: StreamEvent[] = [{ type: "tool", name: "web_search" }, { type: "done", steps: 1 }];
    for await (const event of watchActivity(events(source), tracker, new AbortController().signal, clock)) seen.push(event);
    expect(seen).toEqual(source);
    expect(tracker.current(MIN_SHOW_MS)).toBeNull();
  });

  it("shows nothing for a stream that was already cancelled but passes it through", async () => {
    const tracker = new ActivityTracker();
    const controller = new AbortController();
    controller.abort();
    const seen: (string | null)[] = [];
    for await (const event of watchActivity(events([{ type: "tool", name: "web_search" }]), tracker, controller.signal, clock)) {
      seen.push(event.type, tracker.current(0));
    }
    expect(seen).toEqual(["tool", null]);
  });

  it("lets the minimum time run when cancelled after the stream ended", async () => {
    const tracker = new ActivityTracker();
    const controller = new AbortController();
    for await (const event of watchActivity(events([]), tracker, controller.signal, clock)) void event;
    controller.abort();
    expect(tracker.current(1)).toBe("thinking");
  });

  it("goes idle when the stream just ends", async () => {
    const tracker = new ActivityTracker();
    for await (const event of watchActivity(events([{ type: "tool", name: "web_search" }]), tracker, new AbortController().signal, clock)) void event;
    expect(tracker.current(MIN_SHOW_MS)).toBeNull();
  });

  it("clears at once when the connection is lost", async () => {
    const tracker = new ActivityTracker();
    const consume = async () => {
      for await (const event of watchActivity(events([], new TypeError("network")), tracker, new AbortController().signal, clock)) void event;
    };
    await expect(consume()).rejects.toThrow("network");
    expect(tracker.current(1)).toBeNull();
  });

  it("clears at once on cancel even while the stream is still waiting", async () => {
    const tracker = new ActivityTracker();
    const controller = new AbortController();
    async function* stuck(): AsyncGenerator<StreamEvent> {
      await new Promise<void>(() => undefined);
    }
    void watchActivity(stuck(), tracker, controller.signal, clock).next();
    expect(tracker.current(0)).toBe("thinking");
    controller.abort();
    expect(tracker.current(0)).toBeNull();
  });
});
