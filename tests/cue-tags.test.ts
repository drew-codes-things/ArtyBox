import { describe, expect, it } from "vitest";
import { CUE_LIMITS } from "../src/cues/protocol";
import { TagStripper, type PlacedCue } from "../src/cues/tags";
import { seededRandom } from "../src/speechmotion";

const SPLIT_ROUNDS = 6000;
const LONGEST_CHUNK = 12;

function strip(...pieces: string[]): { text: string; cues: PlacedCue[] } {
  const stripper = new TagStripper();
  const parts = [...pieces.map((piece) => stripper.push(piece)), stripper.finish()];
  return { text: parts.map((part) => part.text).join(""), cues: parts.flatMap((part) => part.cues) };
}

const happy = (strength: number = CUE_LIMITS.defaultStrength, seconds: number = CUE_LIMITS.defaultSeconds) => ({ type: "emotion", name: "happy", strength, seconds });

describe("tags in a reply", () => {
  it("takes a tag out and says where its sentence starts", () => {
    expect(strip("Hello there. [[emotion:happy 0.8 4s]] I am glad.")).toEqual({
      text: "Hello there. I am glad.",
      cues: [{ cue: happy(0.8, 4), at: 13 }],
    });
  });

  it.each([
    ["[[emotion:happy]]", happy()],
    ["[[ Emotion : HAPPY , 1 , 2.5S ]]", happy(1, 2.5)],
    ["[[emotion:happy 3s 0]]", happy(0, 3)],
    ["[[emotion:happy 900s]]", happy(0.6, CUE_LIMITS.maxSeconds)],
    ["[[emotion:happy 0s]]", happy(0.6, CUE_LIMITS.minSeconds)],
    ["[[emotion:happy 7 -1 loud]]", happy()],
    ["[[gesture:nod]]", { type: "gesture", name: "nod" }],
    ["[[outfit:red-dress]]", { type: "outfit", id: "red-dress" }],
  ])("reads %s", (tag, cue) => {
    expect(strip(`${tag} Hi`)).toEqual({ text: "Hi", cues: [{ cue, at: 0 }] });
  });

  it.each([
    ["an unknown name", "A [[emotion:sleepy]] b", "A b"],
    ["a misspelt name", "A [[emotion:hapy 0.5]] b", "A b"],
    ["a misspelt keyword", "A [[emotoin:happy]] [[gestur:wave]] [[outfits:red]] b", "A b"],
    ["both misspelt", "A [[emoton:hapy]] b", "A b"],
    ["a missing mark", "A [[emotoin happy 0.5]] b", "A b"],
    ["one closing bracket", "A [[emotion:happy] b", "A b"],
    ["one bracket each side", "A [emotion:happy 0.7] b", "A b"],
    ["one opening bracket", "A [gesture:wave]] b", "A b"],
    ["an empty value", "A [[emotion:]] b", "A b"],
    ["a nested tag", "A [[emotion:happy [[gesture:wave]]]] b", "A b"],
    ["never closed", "A [[emotion:happy 0.7 4s I am glad.\nNext", "A I am glad.\nNext"],
    ["never closed and misspelt", "A [[emotion:hapyy I am glad.", "A I am glad."],
    ["cut off in the keyword", "A [[emo", "A "],
    ["cut off in the name", "A [[emotion: hap", "A "],
    ["cut off at the bracket", "A [[emotion:happy]", "A "],
    ["code", "```\nx = 1 [[emotion:hapy]]\n    [[gesture:wav]]y = 2\n```", "```\nx = 1 \n    y = 2\n```"],
  ])("removes %s without an effect", (_what, reply, text) => {
    expect(strip(reply)).toEqual({ text, cues: [] });
  });

  it("removes a well-formed tag in a code block too", () => {
    expect(strip("```\n[[emotion:happy]]\ncode\n```").text).toBe("```\ncode\n```");
  });

  it("still uses a good tag that follows an unfinished one", () => {
    expect(strip("[[emotion:happy [[gesture:wave]] Hi")).toEqual({ text: "Hi", cues: [{ cue: { type: "gesture", name: "wave" }, at: 0 }] });
  });

  it("keeps the words of a sentence whose tag is not closed within the longest tag", () => {
    const sentence = "word ".repeat(60);
    expect(strip(`[[emotion:happy ${sentence}]]`).text).toBe(`${sentence}]]`);
  });

  it.each([
    "See [[Home page]] and [[happy]] and [[note:happy]].",
    "if [[ -f x ]]; then a[[0]] = b[1][2]; fi",
    "A [link](https://example.test) [ ] [x] done [1] [",
    "[[emotion]] [[emotional:day]] [[motion:happy]] [[outlet:main]] [[gesture drawing]]",
    "[emotion: a strong feeling] and [gesture drawing](x) and [emotion",
    "  Two  spaces\n\n\nand lines [[ ]] ]] stay \t",
    "emotion:happy ((emotion:happy)) {{gesture:wave}} <emotion:happy>",
  ])("leaves %j as it was", (text) => {
    expect(strip(text)).toEqual({ text, cues: [] });
  });

  it("starts afresh after a reset", () => {
    const stripper = new TagStripper();
    stripper.push("Some text [[emotion:ha");
    stripper.reset();
    expect(stripper.push("[[gesture:nod]] Hi")).toEqual({ text: "Hi", cues: [{ cue: { type: "gesture", name: "nod" }, at: 0 }] });
  });

  it("holds back only what may still become a tag", () => {
    const stripper = new TagStripper();
    expect(stripper.push("Hi [[emo").text).toBe("Hi ");
    expect(stripper.push("ji]] ok").text).toBe("[[emoji]] ok");
    expect(stripper.push(" [b").text).toBe(" ");
    expect(stripper.push("ig]").text).toBe("[big]");
  });

  it("gives the same answer however the reply is cut up", () => {
    const random = seededRandom(73);
    const pick = <Value,>(values: readonly Value[]): Value => values[Math.floor(random() * values.length)];
    const parts = [
      "[[emotion:happy 0.8 4s]]", "[[gesture:wave]]", "[[outfit:red-dress]]", "[[emotion:hapy]]", "[[emotoin:happy]]", "[emotion:sad]", "[[emotion:happy]",
      "[[emotion:happy [[gesture:nod]]]]", "[[emotion:calm ", "[[", "]]", "[", "]", "[[emo", ":", " ", "  ", "\n", "\n\n", "```\n", "[[Home]]", "a[[0]]",
      "Hello there. ", "0.5", "4s", "emotion", "happy", "x", "😀", "é", "word ".repeat(30), "[[emotion:" + " ".repeat(130),
    ];
    for (let round = 0; round < SPLIT_ROUNDS; round += 1) {
      const reply = Array.from({ length: 1 + Math.floor(random() * 9) }, () => pick(parts)).join("");
      const pieces: string[] = [];
      for (let from = 0; from < reply.length; ) {
        const size = random() < 0.4 ? 1 : 1 + Math.floor(random() * LONGEST_CHUNK);
        pieces.push(reply.slice(from, from + size));
        from += size;
      }
      const whole = strip(reply);
      expect(strip(...pieces), JSON.stringify(pieces)).toEqual(whole);
      expect(whole.text, JSON.stringify(reply)).not.toMatch(/\[\[(?:emotion|gesture|outfit):\w/);
    }
  });

  it("copes with a flood of brackets", () => {
    const flood = "[".repeat(20_000);
    expect(strip(`${flood}x`).text).toBe(`${flood}x`);
  });
});
