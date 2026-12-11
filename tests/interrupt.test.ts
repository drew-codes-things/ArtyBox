import { describe, expect, it, vi } from "vitest";
import { interruptReply } from "../src/interrupt";
import { Conversation, EMPTY_TURN_MESSAGE, MAX_HISTORY_MESSAGES, MAX_INTERRUPTION_RECORDS, type StreamFactory } from "../src/conversation";
import type { StreamEvent } from "../src/stream";
import { TextTimedSpeech } from "../src/visemes";

function targets(spoken: string, full: string) {
  const calls: string[] = [];
  return {
    calls,
    value: {
      audio: { stop: () => calls.push("audio") },
      mouth: { stop: () => calls.push("mouth") },
      reply: { stop: () => calls.push("reply") },
      speech: { spokenText: () => spoken, fullText: () => full },
    },
  };
}

describe("interruptReply", () => {
  it("stops audio, mouth and reply together", () => {
    const { calls, value } = targets("Hel", "Hello there");
    interruptReply(value, "stop");
    expect(calls).toEqual(["audio", "mouth", "reply"]);
  });

  it("records how much was actually spoken", () => {
    const { value } = targets("Hel", "Hello there");
    const record = interruptReply(value, "exit", () => 42);
    expect(record).toMatchObject({ reason: "exit", spokenText: "Hel", spokenChars: 3, totalChars: 11, at: 42, failures: [] });
  });

  it("still stops the others when one target throws, and reports it", () => {
    const { calls, value } = targets("a", "ab");
    value.audio.stop = () => {
      throw new Error("context closed");
    };
    const record = interruptReply(value, "stop");
    expect(calls).toEqual(["mouth", "reply"]);
    expect(record.failures).toEqual(["audio: context closed"]);
  });

  it("counts characters, not UTF-16 units", () => {
    const { value } = targets("😀😀", "😀😀😀");
    const record = interruptReply(value, "barge-in");
    expect([record.spokenChars, record.totalChars]).toEqual([2, 3]);
  });
});

function makeConversation(events: StreamEvent[], gate: Promise<void> = Promise.resolve()) {
  const audio = { stop: vi.fn(), isPlaying: () => false, volume: () => 0 };
  const captions: string[] = [];
  const states: string[] = [];
  const aborted = { value: false };
  const speech = new TextTimedSpeech(10);
  const conversation = new Conversation({
    audio,
    speech,
    stream: async function* (_messages, signal) {
      signal.addEventListener("abort", () => {
        aborted.value = true;
      });
      for (const event of events) {
        yield event;
        await gate;
      }
    },
    events: {
      onState: (state) => states.push(state),
      onCaption: (spoken) => captions.push(spoken),
      onTool: () => {},
      onTurnStart: () => {},
      onError: () => {},
    },
  });
  return { conversation, audio, captions, states, aborted };
}

function channel() {
  const queue: StreamEvent[] = [];
  let wake: (() => void) | null = null;
  let closed = false;
  let failure: Error | null = null;
  const nudge = () => {
    wake?.();
    wake = null;
  };
  async function* iterate(): AsyncGenerator<StreamEvent> {
    for (;;) {
      if (queue.length > 0) {
        yield queue.shift()!;
        continue;
      }
      if (failure) throw failure;
      if (closed) return;
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  }
  return {
    iterate,
    text: (text: string) => {
      queue.push({ type: "text", text });
      nudge();
    },
    end: () => {
      closed = true;
      nudge();
    },
    fail: (error: Error) => {
      failure = error;
      nudge();
    },
  };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function scripted() {
  const channels: ReturnType<typeof channel>[] = [];
  const requests: unknown[] = [];
  const errors: string[] = [];
  const states: string[] = [];
  const captions: string[] = [];
  const stream: StreamFactory = (messages) => {
    requests.push(JSON.parse(JSON.stringify(messages)));
    const next = channel();
    channels.push(next);
    return next.iterate();
  };
  const conversation = new Conversation({
    audio: { stop: vi.fn(), isPlaying: () => false, volume: () => 0 },
    speech: new TextTimedSpeech(10),
    stream,
    events: {
      onState: (state) => states.push(state),
      onCaption: (spoken) => captions.push(spoken),
      onTool: () => {},
      onTurnStart: () => {},
      onError: (message) => errors.push(message),
    },
  });
  return { conversation, channels, requests, errors, states, captions };
}

describe("Conversation.stop", () => {
  it("cuts the reply, stops audio and keeps only the spoken part in history", async () => {
    const { conversation, audio, aborted } = makeConversation([{ type: "text", text: "Hello there friend" }]);
    await conversation.send("hi");
    conversation.tick(75);
    const record = conversation.stop("stop");
    expect(audio.stop).toHaveBeenCalledOnce();
    expect(aborted.value).toBe(false);
    expect(record?.spokenText).toBe("Hello t");
    expect(record?.totalChars).toBe(18);
    expect(conversation.history).toEqual([
      { role: "user", content: "hi" },
      { role: "assistant", content: "Hello t" },
    ]);
    expect(conversation.isBusy()).toBe(false);
  });

  it("aborts the in-flight stream and adds no assistant message when nothing was spoken", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { conversation, aborted } = makeConversation([{ type: "text", text: "Hi" }, { type: "text", text: " more" }], gate);
    const sending = conversation.send("hi");
    await flush();
    conversation.stop("stop");
    expect(aborted.value).toBe(true);
    release();
    await sending;
    expect(conversation.history).toEqual([{ role: "user", content: "hi" }]);
  });

  it("closes the mouth after stopping", async () => {
    const { conversation } = makeConversation([{ type: "text", text: "Hello there" }]);
    await conversation.send("hi");
    conversation.tick(30);
    conversation.stop("exit");
    expect(conversation.tick(16).level).toBe(0);
  });

  it("records an interruption entry", async () => {
    const { conversation } = makeConversation([{ type: "text", text: "Hello" }]);
    await conversation.send("hi");
    conversation.stop("stop");
    expect(conversation.interruptions).toHaveLength(1);
    expect(conversation.interruptions[0].reason).toBe("stop");
  });
});

describe("Conversation.stop when nothing is in flight", () => {
  it("does nothing on a fresh conversation", () => {
    const { conversation, captions, states } = scripted();
    expect(conversation.stop("exit")).toBeNull();
    expect(conversation.history).toEqual([]);
    expect(conversation.interruptions).toEqual([]);
    expect(captions).toEqual([]);
    expect(states).toEqual([]);
  });

  it("does not repeat a reply that was fully spoken and logs no interruption", async () => {
    const { conversation, channels } = scripted();
    const sending = conversation.send("hello");
    await flush();
    channels[0].text("Full reply.");
    channels[0].end();
    await sending;
    conversation.tick(5000);
    expect(conversation.isBusy()).toBe(false);
    expect(conversation.stop("exit")).toBeNull();
    expect(conversation.stop("exit")).toBeNull();
    expect(conversation.history).toEqual([
      { role: "user", content: "hello" },
      { role: "assistant", content: "Full reply." },
    ]);
    expect(conversation.interruptions).toEqual([]);
  });

  it("exit, come back, send: the next request carries the reply exactly once", async () => {
    const { conversation, channels, requests } = scripted();
    const first = conversation.send("hello");
    await flush();
    channels[0].text("Short reply.");
    channels[0].end();
    await first;
    conversation.tick(5000);
    conversation.stop("exit");
    const second = conversation.send("hi");
    await flush();
    channels[1].end();
    await second;
    expect(requests[1]).toEqual([
      { role: "user", content: "hello" },
      { role: "assistant", content: "Short reply." },
      { role: "user", content: "hi" },
    ]);
  });

  it("a second Stop during a reply adds the spoken part once and one interruption", async () => {
    const { conversation, channels } = scripted();
    const sending = conversation.send("hi");
    await flush();
    channels[0].text("Hello there friend");
    await flush();
    conversation.tick(75);
    expect(conversation.stop("stop")).not.toBeNull();
    expect(conversation.stop("stop")).toBeNull();
    channels[0].end();
    await sending;
    expect(conversation.history).toEqual([
      { role: "user", content: "hi" },
      { role: "assistant", content: "Hello t" },
    ]);
    expect(conversation.interruptions).toHaveLength(1);
  });
});

describe("Conversation turn guards", () => {
  it("is busy while the speech clock is still revealing text after the stream ended", async () => {
    const { conversation, channels } = scripted();
    const sending = conversation.send("hi");
    await flush();
    channels[0].text("A fairly long sentence to speak.");
    channels[0].end();
    await sending;
    expect(conversation.isBusy()).toBe(true);
    conversation.tick(60000);
    expect(conversation.isBusy()).toBe(false);
  });

  it("drops events that a stopped turn delivers after the next turn began", async () => {
    const { conversation, channels, captions } = scripted();
    const first = conversation.send("one");
    await flush();
    channels[0].text("OLD ");
    await flush();
    conversation.tick(1000);
    conversation.stop("stop");
    const second = conversation.send("two");
    await flush();
    channels[0].text("LATE-OLD-CHUNK");
    await flush();
    channels[1].text("NEW reply");
    channels[1].end();
    channels[0].end();
    await Promise.all([first, second]);
    conversation.tick(60000);
    expect(captions.some((caption) => caption.includes("LATE-OLD-CHUNK"))).toBe(false);
    expect(conversation.history).toEqual([
      { role: "user", content: "one" },
      { role: "assistant", content: "OLD " },
      { role: "user", content: "two" },
      { role: "assistant", content: "NEW reply" },
    ]);
  });

  it("a stopped stream that ends late does not mark the new turn as finished", async () => {
    const { conversation, channels } = scripted();
    const first = conversation.send("one");
    await flush();
    conversation.stop("stop");
    const second = conversation.send("two");
    await flush();
    channels[0].end();
    await first;
    expect(conversation.isBusy()).toBe(true);
    channels[1].text("Answer.");
    channels[1].end();
    await second;
    conversation.tick(60000);
    expect(conversation.history.at(-1)).toEqual({ role: "assistant", content: "Answer." });
  });

  it("a stopped stream that fails late does not report an error for the new turn", async () => {
    const { conversation, channels, errors } = scripted();
    const first = conversation.send("one");
    await flush();
    conversation.stop("stop");
    const second = conversation.send("two");
    await flush();
    channels[0].fail(new Error("socket closed"));
    await first;
    channels[1].text("Fine.");
    channels[1].end();
    await second;
    expect(errors).toEqual([]);
  });
});

describe("Conversation empty and failed turns", () => {
  it("shows a message when the stream ends with no text and no error", async () => {
    const { conversation, channels, errors } = scripted();
    const sending = conversation.send("hi");
    await flush();
    channels[0].end();
    await sending;
    expect(errors).toEqual([EMPTY_TURN_MESSAGE]);
    expect(conversation.isBusy()).toBe(false);
  });

  it("does not add the empty message after a reported error", async () => {
    const { conversation, channels, errors } = scripted();
    const sending = conversation.send("hi");
    await flush();
    channels[0].fail(new Error("boom"));
    await sending;
    expect(errors).toEqual(["boom"]);
  });

  it("does not add the empty message after a normal reply", async () => {
    const { conversation, channels, errors } = scripted();
    const sending = conversation.send("hi");
    await flush();
    channels[0].text("ok");
    channels[0].end();
    await sending;
    expect(errors).toEqual([]);
  });
});

describe("Conversation bounds", () => {
  it("keeps the history bounded and starting with a user message", async () => {
    const { conversation, channels } = scripted();
    for (let index = 0; index < MAX_HISTORY_MESSAGES; index += 1) {
      const sending = conversation.send(`message ${index}`);
      await flush();
      channels[index].text(`reply ${index}.`);
      channels[index].end();
      await sending;
      conversation.tick(60000);
    }
    expect(conversation.history.length).toBeLessThanOrEqual(MAX_HISTORY_MESSAGES);
    expect(conversation.history[0].role).toBe("user");
    expect(conversation.history.at(-1)).toEqual({ role: "assistant", content: `reply ${MAX_HISTORY_MESSAGES - 1}.` });
  });

  it("never sends a request that starts with an assistant message after the cap trims", async () => {
    const { conversation, channels, requests } = scripted();
    for (let index = 0; index < MAX_HISTORY_MESSAGES; index += 1) {
      const sending = conversation.send(`message ${index}`);
      await flush();
      channels[index].text(`reply ${index}.`);
      channels[index].end();
      await sending;
      conversation.tick(60000);
    }
    expect(requests.length).toBe(MAX_HISTORY_MESSAGES);
    for (const request of requests as { role: string }[][]) expect(request[0].role).toBe("user");
  });

  it("keeps the interruption log bounded", async () => {
    const { conversation, channels } = scripted();
    for (let index = 0; index < MAX_INTERRUPTION_RECORDS + 5; index += 1) {
      const sending = conversation.send(`m${index}`);
      await flush();
      channels[index].text("Talking on and on");
      await flush();
      conversation.tick(60);
      conversation.stop("stop");
      channels[index].end();
      await sending;
    }
    expect(conversation.interruptions).toHaveLength(MAX_INTERRUPTION_RECORDS);
  });
});
