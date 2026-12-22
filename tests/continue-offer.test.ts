import { describe, expect, it } from "vitest";
import { CONTINUE_LIMITS, parseOffer, type ParsedOffer } from "../src/continue/offer";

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
    const started = performance.now();
    const messages = CONTINUE_LIMITS.offeredCharacters / CONTINUE_LIMITS.messageCharacters;
    parseOffer(offer(Array.from({ length: messages }, (_, index) => user(index % 2 === 0 ? nasty : brackets))));
    expect(performance.now() - started).toBeLessThan(5000);
  });
});
