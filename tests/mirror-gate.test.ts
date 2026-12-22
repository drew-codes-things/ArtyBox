import { describe, expect, it } from "vitest";
import { StreamGate, captionTail } from "../src/mirror/gate";
import { MAX_CAPTION_CHARS } from "../src/mirror/message";

function switchedOn(): StreamGate {
  const gate = new StreamGate();
  gate.switchOn();
  return gate;
}

describe("what may reach the stream", () => {
  it("starts off and shows nothing until switched on", () => {
    const gate = new StreamGate();
    gate.replyStarted();
    gate.spoke("private");
    expect(gate.live).toBe(false);
    expect(gate.caption).toBe("");
  });

  it("shows what is spoken in a reply that began while live", () => {
    const gate = switchedOn();
    gate.replyStarted();
    gate.spoke("Hello there");
    expect(gate.caption).toBe("Hello there");
  });

  it("never shows a reply that began before it was switched on", () => {
    const gate = new StreamGate();
    gate.replyStarted();
    gate.switchOn();
    gate.spoke("said before the stream");
    expect(gate.caption).toBe("");
  });

  it("hides at once when paused and does not bring the old caption back", () => {
    const gate = switchedOn();
    gate.replyStarted();
    gate.spoke("Hello");
    gate.setPaused(true);
    expect(gate.live).toBe(false);
    expect(gate.caption).toBe("");
    gate.setPaused(false);
    gate.spoke("Hello again");
    expect(gate.caption).toBe("");
  });

  it("never shows a reply that began while paused", () => {
    const gate = switchedOn();
    gate.setPaused(true);
    gate.replyStarted();
    gate.setPaused(false);
    gate.spoke("asked while hidden");
    expect(gate.caption).toBe("");
  });

  it("forgets the caption when the conversation is cleared", () => {
    const gate = switchedOn();
    gate.replyStarted();
    gate.spoke("Hello");
    gate.clearCaption();
    expect(gate.caption).toBe("");
  });

  it("starts hidden again after being switched off", () => {
    const gate = switchedOn();
    gate.replyStarted();
    gate.spoke("Hello");
    gate.switchOff();
    expect(gate.live).toBe(false);
    gate.switchOn();
    expect(gate.caption).toBe("");
  });

  it("keeps the newest part of a long reply without splitting a character", () => {
    const long = `${"a".repeat(10)}\u{1f600}${"b".repeat(MAX_CAPTION_CHARS - 1)}`;
    expect(captionTail(long)).toBe("b".repeat(MAX_CAPTION_CHARS - 1));
  });
});
