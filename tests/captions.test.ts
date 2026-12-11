import { describe, expect, it } from "vitest";
import { showCaption } from "../src/captions";

describe("showCaption", () => {
  it("scrolls the caption box to the newest text", () => {
    const box = { textContent: "", scrollTop: 0, scrollHeight: 900 };
    showCaption(box, "a long reply");
    expect(box.textContent).toBe("a long reply");
    expect(box.scrollTop).toBe(900);
  });
});
