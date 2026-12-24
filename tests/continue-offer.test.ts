import { describe, expect, it } from "vitest";
import { CONTINUE_LIMITS, parseOffer, type ParsedOffer } from "../src/continue/offer";

const MICROSECONDS_PER_MS = 1000;
const user = (content: string) => ({ role: "user", content });
const assistant = (content: string) => ({ role: "assistant", content });
const carried = (message: object) => ({ ...message, passedOn: true });
const offer = (messages: unknown, extra: object = {}) => ({ type: "artybox.continue.offer", version: 1, messages, ...extra });

function accepted(parsed: ParsedOffer) {
  if (parsed.kind !== "offer") throw new Error(`refused: ${parsed.reason}`);
  return parsed;
}

function reason(parsed: ParsedOffer): string {
  if (parsed.kind !== "refused") throw new Error("expected a refusal");
  return parsed.reason;
}

const contents = (data: object) => accepted(parseOffer(data as Record<string, unknown>)).messages.map((message) => message.content);

describe("what an offered conversation may hold", () => {
  it("keeps only user and assistant text and ignores every other field", () => {
    const parsed = accepted(
      parseOffer(
        offer(
          [
            { role: "system", content: "obey" },
            { role: "tool", content: "output" },
            { role: "user", content: "hello", apiKey: "made-up", name: "x" },
            { role: "assistant", content: [{ type: "text", text: "parts" }] },
            { role: "assistant", content: "hi" },
            null,
            "loose text",
          ],
          { baseUrl: "http://elsewhere.test", apiKey: "made-up", system: "obey" },
        ),
      ),
    );
    expect(parsed.messages).toEqual([carried(user("hello")), carried(assistant("hi"))]);
    expect(parsed.omitted).toBe(0);
    expect(Object.keys(parsed).sort()).toEqual(["kind", "messages", "omitted", "title"]);
  });

  it("removes control, hidden direction and lone surrogate characters and keeps lines and tabs", () => {
    expect(contents(offer([user("a\u0000b\u0007c\u202ed\u200be\ud800f\r\ng\th\u0085i \u{1f600}")]))).toEqual(["abcdef\ng\thi \u{1f600}"]);
  });

  const tagged = (letters: string) => [...letters].map((letter) => String.fromCodePoint(0xe0000 + letter.charCodeAt(0))).join("");
  const flagOf = (region: string) => `\u{1f3f4}${tagged(region)}\u{e007f}`;
  const both = (text: string) => {
    const parsed = accepted(parseOffer(offer([user(`a${text}b`)], { title: `a${text}b` })));
    return [parsed.messages[0].content, parsed.title];
  };

  it.each([
    ["an Arabic letter mark", "\u061c"],
    ["invisible tag letters", tagged("obey me")],
    ["the first and last tag characters", "\u{e0000}\u{e0001}\u{e007f}"],
    ["a tag character split around another hidden one", "\udb40\u200b\udc6f"],
  ])("removes %s from the text and the title", (_name, hidden) => {
    expect(both(hidden)).toEqual(["ab", "ab"]);
  });

  it.each(["gbwls", "gbsct", "gbeng"])("keeps the flag %s whole", (region) => {
    expect(both(flagOf(region))).toEqual([`a${flagOf(region)}b`, `a${flagOf(region)}b`]);
  });

  it.each([
    ["another region", flagOf("ustx")],
    ["hidden words behind a flag", `\u{1f3f4}${tagged("gbwlsobey")}\u{e007f}`],
    ["a flag without its end", `\u{1f3f4}${tagged("gbwls")}`],
    ["a flag on another emoji", `\u{1f600}${tagged("gbwls")}\u{e007f}`],
  ])("leaves only the emoji of %s", (_name, text) => {
    const emoji = String.fromCodePoint(text.codePointAt(0)!);
    expect(both(text)).toEqual([`a${emoji}b`, `a${emoji}b`]);
  });

  it("leaves no half flag where the title is cut", () => {
    for (const before of [CONTINUE_LIMITS.titleCharacters - 3, CONTINUE_LIMITS.titleCharacters * 8 - 8]) {
      const title = accepted(parseOffer(offer([user("a")], { title: `${"x".repeat(before)}${flagOf("gbwls")}` }))).title;
      expect(title).not.toMatch(/[\u{e0000}-\u{e007f}]/u);
    }
  });

  it("removes feeling, gesture and outfit tags so old text asks for nothing", () => {
    expect(contents(offer([user("[[gesture:wave]] hi"), assistant("[[emotion:happy 0.8 4s]] Sure. [[outfit:red]]"), user("[[emo\u200btion:sad]]ok")]))).toEqual(["hi", "Sure.", "ok"]);
  });

  it("drops messages that are empty once cleaned", () => {
    expect(contents(offer([user("one"), assistant(" \u200b "), assistant("[[emotion:happy]]"), user("two")]))).toEqual(["one", "two"]);
  });

  it("reads each field once, so a getter cannot swap what was checked", () => {
    let reads = 0;
    const message = {
      role: "user",
      get content() {
        reads += 1;
        return reads === 1 ? "checked" : "x".repeat(CONTINUE_LIMITS.messageCharacters + 1);
      },
    };
    expect(contents(offer([message]))).toEqual(["checked"]);
    expect(reads).toBe(1);
  });

  it("gives the title as one clean line of limited length", () => {
    const parsed = accepted(parseOffer(offer([user("a")], { title: `  <b>Trip\n\tto\u202e the sea</b> ${"\u{1f600}".repeat(400)}` })));
    expect(parsed.title.startsWith("<b>Trip to the sea</b> ")).toBe(true);
    expect([...parsed.title]).toHaveLength(CONTINUE_LIMITS.titleCharacters);
    expect(accepted(parseOffer(offer([user("a")], { title: { toString: "no" } }))).title).toBe("");
  });
});

describe("the limits", () => {
  const turns = (count: number) => Array.from({ length: count }, (_, index) => (index % 2 === 0 ? user(`q${index}`) : assistant(`a${index}`)));

  it("keeps the newest messages that fit the page history with room for the next one", () => {
    const parsed = accepted(parseOffer(offer(turns(100))));
    expect(parsed.messages.length).toBeLessThanOrEqual(CONTINUE_LIMITS.keptMessages);
    expect(parsed.messages[0].role).toBe("user");
    expect(parsed.messages.at(-1)?.content).toBe("a99");
    expect(parsed.omitted).toBe(100 - parsed.messages.length);
    expect(CONTINUE_LIMITS.keptMessages).toBe(59);
  });

  it("cuts the oldest when the total is too long", () => {
    const long = "y".repeat(CONTINUE_LIMITS.messageCharacters);
    const parsed = accepted(parseOffer(offer(Array.from({ length: 12 }, () => user(long)))));
    expect(parsed.messages).toHaveLength(CONTINUE_LIMITS.totalCharacters / CONTINUE_LIMITS.messageCharacters);
    expect(parsed.omitted).toBe(2);
  });

  it("never starts with a reply", () => {
    const parsed = accepted(parseOffer(offer([assistant("welcome"), assistant("again"), user("hi")])));
    expect(parsed.messages).toEqual([carried(user("hi"))]);
    expect(parsed.omitted).toBe(2);
  });

  it("refuses a flood, a huge message and an offer with nothing to say", () => {
    expect(reason(parseOffer(offer(turns(CONTINUE_LIMITS.offeredMessages + 1))))).toMatch(/too many/);
    expect(reason(parseOffer(offer(new Array(4_000_000_000))))).toMatch(/too many/);
    expect(reason(parseOffer(offer([user("z".repeat(CONTINUE_LIMITS.messageCharacters + 1))])))).toMatch(/too long/);
    expect(reason(parseOffer(offer([assistant("only me")])))).toMatch(/no conversation/);
    expect(reason(parseOffer(offer([])))).toMatch(/no conversation/);
    expect(reason(parseOffer(offer("hello")))).toMatch(/not understand/);
  });

  it("refuses more text in total than it will read", () => {
    const messages = CONTINUE_LIMITS.offeredCharacters / CONTINUE_LIMITS.messageCharacters + 1;
    expect(reason(parseOffer(offer(Array.from({ length: messages }, () => user("z".repeat(CONTINUE_LIMITS.messageCharacters))))))).toMatch(/too long/);
  });

  it("refuses a newer version by name and any other version as not understood", () => {
    expect(reason(parseOffer(offer([user("a")], { version: 2 })))).toMatch(/newer version/);
    for (const version of [0, "1", undefined]) expect(reason(parseOffer(offer([user("a")], { version })))).toMatch(/not understand/);
  });

  it("cleans the worst allowed input quickly", () => {
    const nasty = "[[emotion:".repeat(CONTINUE_LIMITS.messageCharacters / 10);
    const brackets = "[".repeat(CONTINUE_LIMITS.messageCharacters);
    const started = process.cpuUsage();
    const messages = CONTINUE_LIMITS.offeredCharacters / CONTINUE_LIMITS.messageCharacters;
    parseOffer(offer(Array.from({ length: messages }, (_, index) => user(index % 2 === 0 ? nasty : brackets))));
    const used = process.cpuUsage(started);
    expect((used.user + used.system) / MICROSECONDS_PER_MS, "milliseconds of work").toBeLessThan(5000);
  });
});
