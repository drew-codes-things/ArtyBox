import { describe, expect, it } from "vitest";
import { withoutEcho } from "../src/echo";

const SAID = "Tomorrow will be dry, with a light wind from the west.";

describe("removing the character's words from what was heard", () => {
  it("drops the echo in front of the person's own words", () => {
    expect(withoutEcho("with a light wind stop there please", SAID)).toBe("stop there please");
  });

  it("leaves nothing when only the character was heard", () => {
    expect(withoutEcho("tomorrow will be dry", SAID)).toBe("");
  });

  it("keeps a short repeat, which may well be the person", () => {
    expect(withoutEcho("light wind? how light", SAID)).toBe("light wind? how light");
  });

  it("keeps everything when nothing was said", () => {
    expect(withoutEcho("  what time is it ", "")).toBe("what time is it");
  });
});
