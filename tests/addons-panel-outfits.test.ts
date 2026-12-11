import { describe, expect, it } from "vitest";
import { outfitOptions } from "../src/addons/panel";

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
