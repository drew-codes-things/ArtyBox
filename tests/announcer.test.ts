import { describe, expect, it } from "vitest";
import { SentenceAnnouncer } from "../src/announcer";

describe("SentenceAnnouncer", () => {
  it("announces nothing until a sentence is complete", () => {
    const announcer = new SentenceAnnouncer();
    expect(announcer.push("Hel")).toEqual([]);
    expect(announcer.push("Hello wor")).toEqual([]);
  });

  it("announces each completed sentence once", () => {
    const announcer = new SentenceAnnouncer();
    expect(announcer.push("Hello there. How ")).toEqual(["Hello there."]);
    expect(announcer.push("Hello there. How are you? Fine")).toEqual(["How are you?"]);
    expect(announcer.push("Hello there. How are you? Fine")).toEqual([]);
  });

  it("does not split on a full stop with no space after it yet", () => {
    const announcer = new SentenceAnnouncer();
    expect(announcer.push("It costs 3.")).toEqual([]);
    expect(announcer.push("It costs 3.5 pounds. Next")).toEqual(["It costs 3.5 pounds."]);
  });

  it("is called far less often than the caption is rewritten", () => {
    const announcer = new SentenceAnnouncer();
    const text = "One two three. Four five six. Seven eight nine.";
    let announcements = 0;
    for (let length = 1; length <= text.length; length += 1) announcements += announcer.push(text.slice(0, length)).length;
    expect(announcements).toBe(2);
  });

  it("flushes the unfinished remainder when the reply ends", () => {
    const announcer = new SentenceAnnouncer();
    announcer.push("Done. Half a sen");
    expect(announcer.flush("Done. Half a sentence")).toEqual(["Half a sentence"]);
    expect(announcer.flush("Done. Half a sentence")).toEqual([]);
  });

  it("flush announces the last full sentence too", () => {
    const announcer = new SentenceAnnouncer();
    expect(announcer.flush("Only one.")).toEqual(["Only one."]);
  });

  it("starts again after reset or when the text shrinks", () => {
    const announcer = new SentenceAnnouncer();
    announcer.push("First. ");
    announcer.reset();
    expect(announcer.push("Second. ")).toEqual(["Second."]);
    expect(announcer.push("A. ")).toEqual(["A."]);
  });
});
