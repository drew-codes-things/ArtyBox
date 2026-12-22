import { describe, expect, it } from "vitest";
import { shouldHold } from "../src/echo";

const SAID = "Tomorrow will be dry, with a light wind from the west.";

describe("deciding whether what was heard may be the character's own voice", () => {
  it.each([
    "will be dry with a light wind",
    "light wind",
    "with a light wind stop there please",
    "tomorrow will bee dry with a light wind",
    "will bee dry with",
  ])("holds %s when it began while the reply played", (heard) => {
    expect(shouldHold(heard, SAID, "during")).toBe(true);
  });

  it("leaves the person's own words alone", () => {
    expect(shouldHold("stop that please", SAID, "during")).toBe(false);
    expect(shouldHold("the red one", "Red one or the blue one?", "during")).toBe(false);
    expect(shouldHold("what time is it", "", "during")).toBe(false);
    expect(shouldHold("", SAID, "during")).toBe(false);
  });

  it("just after playback holds only the end of the reply", () => {
    expect(shouldHold("from the west", SAID, "just-after")).toBe(true);
    expect(shouldHold("the west thanks", SAID, "just-after")).toBe(true);
    expect(shouldHold("a light wind", SAID, "just-after")).toBe(false);
    expect(shouldHold("tomorrow will be dry", SAID, "just-after")).toBe(false);
  });

  it("holds nothing that began well clear of the reply", () => {
    expect(shouldHold("from the west", SAID, "clear")).toBe(false);
  });
});
