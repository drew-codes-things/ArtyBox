import { describe, expect, it } from "vitest";
import { judgeHeard } from "../src/echo";

const SAID = "Tomorrow will be dry, with a light wind from the west.";

describe("judging whether what was heard is the character's own voice", () => {
  it("calls a long word for word run echo", () => {
    expect(judgeHeard("will be dry with a light wind", SAID)).toBe("echo");
  });

  it("is unsure about a short repeat, a mix and a misheard word", () => {
    expect(judgeHeard("tomorrow will be dry", SAID)).toBe("unsure");
    expect(judgeHeard("light wind", SAID)).toBe("unsure");
    expect(judgeHeard("with a light wind stop there please", SAID)).toBe("unsure");
    expect(judgeHeard("tomorrow will bee dry with a light wind", SAID)).toBe("unsure");
  });

  it("leaves the person's own words alone", () => {
    expect(judgeHeard("stop that please", SAID)).toBe("own");
    expect(judgeHeard("the red one", "Red one or the blue one?")).toBe("own");
    expect(judgeHeard("what time is it", "")).toBe("own");
    expect(judgeHeard("", SAID)).toBe("own");
  });
});
