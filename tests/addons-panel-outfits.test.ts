import { describe, expect, it } from "vitest";
import { emptyLibrary } from "../src/addons/library";
import { outfitOptions, summaryText } from "../src/addons/panel";

const OUTFITS = [
  { id: "casual", name: "Casual" },
  { id: "goth", name: "Goth" },
];

describe("outfitOptions", () => {
  it("offers No outfit first when the character has no default outfit", () => {
    expect(outfitOptions(OUTFITS, null)).toEqual([
      { value: "", label: "No outfit" },
      { value: "casual", label: "Casual" },
      { value: "goth", label: "Goth" },
    ]);
  });

  it("drops No outfit when a default outfit would show every outfit stacked", () => {
    expect(outfitOptions(OUTFITS, "casual").map((option) => option.value)).toEqual(["casual", "goth"]);
  });
});

describe("the summary of a folder", () => {
  const animation = { id: "wave", name: "Wave", file: { path: "Animations/wave.vrma", size: 1, blob: async () => new Blob() } };

  it("counts one thing as one", () => {
    expect(summaryText({ ...emptyLibrary(), source: "manifest", version: 2, animations: [animation] })).toBe("Read manifest version 2: 0 avatars, 1 animation, 0 items, 0 outfits.");
    expect(summaryText({ ...emptyLibrary(), animations: [animation, animation] })).toBe("Read folders without a manifest: 0 avatars, 2 animations, 0 items, 0 outfits.");
  });
});
