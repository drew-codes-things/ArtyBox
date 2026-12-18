import { describe, expect, it } from "vitest";
import {
  CLAUSE_PAUSE_MS,
  LINE_PAUSE_MS,
  LONG_UNFINISHED_CHARS,
  MAX_SENTENCE_CHARS,
  PARAGRAPH_PAUSE_MS,
  QUESTION_PAUSE_MS,
  SENTENCE_PAUSE_MS,
  SentenceCollector,
  emotionOf,
  isSpeakable,
  pauseAfter,
  toSentence,
} from "../src/speech";

describe("SentenceCollector", () => {
  it("hands out a sentence only once the next one has started", () => {
    const collector = new SentenceCollector();
    expect(collector.push("Hello there. ")).toEqual([]);
    expect(collector.push("How")).toEqual(["Hello there. "]);
    expect(collector.push(" are you? Fine")).toEqual(["How are you? "]);
    expect(collector.flush()).toEqual(["Fine"]);
  });

  it("keeps every character so the sentences join back into the reply", () => {
    const reply = "First line\nSecond one! Third, with a clause.\n\nLast";
    const collector = new SentenceCollector();
    const pieces = [...reply].flatMap((character) => collector.push(character));
    pieces.push(...collector.flush());
    expect(pieces.join("")).toBe(reply);
    expect(pieces).toEqual(["First line\n", "Second one! ", "Third, with a clause.\n\n", "Last"]);
  });

  it("does not split a number with a decimal point", () => {
    const collector = new SentenceCollector();
    expect(collector.push("It costs 3.50 today. Ok")).toEqual(["It costs 3.50 today. "]);
  });

  it("splits sentences in other scripts", () => {
    const collector = new SentenceCollector();
    expect(collector.push("こんにちは。元気ですか？はい")).toEqual(["こんにちは。", "元気ですか？"]);
  });

  it("breaks a long unfinished sentence at a clause", () => {
    const collector = new SentenceCollector();
    const clause = "word ".repeat(30) + "and so, ";
    const tail = "more ".repeat(10);
    expect(clause.length + tail.length).toBeGreaterThanOrEqual(LONG_UNFINISHED_CHARS);
    expect(collector.push(clause + tail)).toEqual([clause]);
  });

  it("never holds more than the longest sentence", () => {
    const collector = new SentenceCollector();
    const out = collector.push("a".repeat(MAX_SENTENCE_CHARS + 50));
    expect(out).toHaveLength(1);
    expect(out[0]).toHaveLength(MAX_SENTENCE_CHARS);
  });

  it("forgets what it held on reset", () => {
    const collector = new SentenceCollector();
    collector.push("Half a sen");
    collector.reset();
    expect(collector.flush()).toEqual([]);
  });
});

describe("sentence messages", () => {
  it("reads an emotion from the sentence", () => {
    expect(emotionOf("That is wonderful!")).toBe("happy");
    expect(emotionOf("Sorry, I could not find it.")).toBe("sad");
    expect(emotionOf("Do you want the long version?")).toBe("surprised");
    expect(emotionOf("The file is saved.")).toBe("neutral");
  });

  it("pauses longer after questions and paragraphs than after clauses", () => {
    expect(pauseAfter("Done. ")).toBe(SENTENCE_PAUSE_MS);
    expect(pauseAfter("Really? ")).toBe(QUESTION_PAUSE_MS);
    expect(pauseAfter("A line\n")).toBe(LINE_PAUSE_MS);
    expect(pauseAfter("A paragraph.\n\n")).toBe(PARAGRAPH_PAUSE_MS);
    expect(pauseAfter("first part, ")).toBe(CLAUSE_PAUSE_MS);
  });

  it("only voices pieces with words or numbers", () => {
    expect(isSpeakable("---\n")).toBe(false);
    expect(isSpeakable("  \n")).toBe(false);
    expect(isSpeakable("42.")).toBe(true);
    expect(isSpeakable("Привет.")).toBe(true);
  });

  it("builds one message carrying text, audio, emotion and pause", () => {
    const audio = new ArrayBuffer(4);
    expect(toSentence("Great news! ", audio)).toEqual({ text: "Great news! ", audio, emotion: "happy", pauseMs: QUESTION_PAUSE_MS });
  });
});
