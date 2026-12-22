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
    ["a misspelt keyword with a made-up value", "A [[emotoin:joyful]] b", "A b"],
    ["a tag built around another", "A [[emo[[emotion:sleepy]]tion:sleepy]] b", "A b"],
    ["a tag with a tag inside its brackets", "A [[[gesture:nob]][emotion:sleepy]] b", "A b"],
    ["an outfit id with a space", "A [[outfit:bad id]] b", "A b"],
    ["one closing bracket", "A [[emotion:happy] b", "A b"],
    ["an empty value", "A [[emotion:]] b", "A b"],
    ["a nested tag", "A [[emotion:happy [[gesture:wave]]]] b", "A b"],
    ["never closed", "A [[emotion:happy 0.7 4s I am glad.\nNext", "A I am glad.\nNext"],
    ["never closed and misspelt", "A [[emotion:hapyy I am glad.\nNext", "A I am glad.\nNext"],
    ["over two lines", "A [[emotion:happy\ncalm]] b", "A \ncalm]] b"],
  ])("removes %s without an effect", (_what, reply, text) => {
    expect(strip(reply)).toEqual({ text, cues: [] });
  });

  it("reassembles nothing from a tag nested in another, however deep", () => {
    expect(strip("[[emo[[ges[[gesture:nod]]ture:wave]]tion:sad]] Hi").text).toBe("Hi");
  });

  it.each(["[[emotion [[gesture:nod]]: sad]]", "[[emotion: [[gesture:nod]] sad]]", "[[emotion =[[gesture:nod]]sad]]"])("leaves nothing of %j", (reply) => {
    expect(strip(`${reply} Hi`).text).toBe("Hi");
  });

  it.each([100, 112, 130, 200])("places a cue the same however it is cut, with %i spaces before a nested tag", (spaces) => {
    const reply = `4s[[emo[[emotion:${" ".repeat(spaces)}[[gesture:wave]]4s`;
    expect(strip(...reply)).toEqual(strip(reply));
  });

  it("takes any number of spaces after the opening brackets", () => {
    expect(strip("[[     emotion:happy]] Hi")).toEqual({ text: "Hi", cues: [{ cue: happy(), at: 0 }] });
  });

  it("reads tags again after code ends", () => {
    expect(strip("Type `[[gesture:nod]]` or\n```\n[[outfit:red]]\n```\n[[emotion:happy]] Hi")).toEqual({
      text: "Type `[[gesture:nod]]` or\n```\n[[outfit:red]]\n```\nHi",
      cues: [{ cue: happy(), at: 49 }],
    });
    expect(strip("Use ```[[x``` then [[emotion:happy]] go").text).toBe("Use ```[[x``` then go");
    expect(strip("```a``` b\n[[emotion:happy]] go").text).toBe("```a``` b\ngo");
    expect(strip("A lone ` here\n[[emotion:happy]] go").text).toBe("A lone ` here\ngo");
  });

  it("keeps the line breaks and indentation that follow a tag", () => {
    expect(strip("[[emotion:happy]]\n\n    four").text).toBe("\n    four");
    expect(strip("a\n[[emotion:happy]]\n    b").text).toBe("a\n    b");
    expect(strip("[[emotion:happy]]   three").text).toBe("  three");
  });

  it.each([
    "[[gesture nob]] and [[emotion sda]] stay",
    "[Emotion: happy](https://x.test)",
    "I chose [outfit: red] today",
    "a [emotion:happy 0.7] b [gesture:wave]] c",
    "```\n[[emotion:happy]]\ncode\n```",
    "~~~\n[[outfit:red]]\n~~~",
    "Write `[[gesture:nod]]` to nod.",
    "if [[",
    "A [[",
    "A [[emo",
    "A [[emotion: hap",
    "A [[emotion:happy]",
    "A [[emotion:happy I am glad.",
    "A [",
  ])("leaves the ordinary text %j as it was", (text) => {
    expect(strip(text)).toEqual({ text, cues: [] });
  });

  it("changes nothing in 5000 ordinary texts cut at random places", () => {
    const random = seededRandom(1973);
    const pick = <Value,>(values: readonly Value[]): Value => values[Math.floor(random() * values.length)];
    const parts = [
      "if [[ -f x ]]; then ", "[[Home page]] ", "a[[0]] = b[1][2]; ", "[link](https://x.test) ", "[Emotion: happy](https://x.test) ", "[outfit: red] ",
      "[emotion:sad] ", "[gesture:wave]] ", "`[[emotion:happy]]` ", "\n```\n[[gesture:nod]]\n```\n", "\n~~~\n[[outfit:red]]\n~~~\n", "[x] ", "[ ] ", "[1]",
      "] ", "]] ", "[[ ", "[[emo ", "[[note:happy]] ", "[[gesture drawing]] ", "words ", "Hello. ", "\n", "\n\n", "  ", "    ", "\t", ":", "😀", "é",
    ];
    const endings = ["", "[", "[[", "if [[", "[[emo", "[[emotion:", "[[emotion:hap", "[[emotion:happy]", "[[gesture:nod I see", "`[[emotion:happy"];
    for (let round = 0; round < 5000; round += 1) {
      const reply = Array.from({ length: Math.floor(random() * 9) }, () => pick(parts)).join("") + pick(endings);
      const pieces: string[] = [];
      for (let from = 0; from < reply.length; ) {
        const size = random() < 0.4 ? 1 : 1 + Math.floor(random() * LONGEST_CHUNK);
        pieces.push(reply.slice(from, from + size));
        from += size;
      }
      expect(strip(...pieces), JSON.stringify(pieces)).toEqual({ text: reply, cues: [] });
    }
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
    expect(stripper.push(" [b").text).toBe(" [b");
    expect(stripper.push("ig] [").text).toBe("ig] ");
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
      if (!/[`~]/.test(reply)) expect(strip(`${reply}\n`).text, JSON.stringify(reply)).not.toMatch(/\[\[(?:emotion|gesture|outfit):\w/);
    }
  });

  it("copes with a flood of brackets", () => {
    const flood = "[".repeat(20_000);
    expect(strip(`${flood}x`).text).toBe(`${flood}x`);
  });
});
