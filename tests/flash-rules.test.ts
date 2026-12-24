import { describe, expect, it } from "vitest";
import { COVER_EFFECTS } from "../src/addons/change";
import { staysWithinLimits, type FlashReading } from "../scripts/flash-rules.mjs";

const SHAPES = ["desktop", "phone"];
const reading = (fields: Partial<FlashReading>): FlashReading => ({ luminance: 0, red: 0, area: 0, share: 0, held: 0, frames: 180, ...fields });
const A_FEW_SQUARES = reading({ luminance: 4, share: 0.02 });
const quickChange = (shape: string, cover: string): string => `${shape} outfit change with cover ${cover} 4 a second on beach`;

describe("what the flash check lets pass", () => {
  it.each([{ luminance: 3 }, { red: 3 }])("is up to three flashes a second in every square, %o", (most) => {
    expect(staysWithinLimits("phone background switching 4 a second", reading(most))).toBe(true);
  });

  it.each([{ luminance: 4 }, { red: 4 }])("is not four in one square, %o", (tooMany) => {
    expect(staysWithinLimits("phone background switching 4 a second", reading(tooMany))).toBe(false);
  });

  it.each(SHAPES)("judges only the quick turn by area among the covers on a %s", (shape) => {
    const judgedByArea = COVER_EFFECTS.filter((cover) => staysWithinLimits(quickChange(shape, cover), A_FEW_SQUARES));
    expect(judgedByArea).toEqual(["turn"]);
  });

  it.each(["one after the other on beach", "in the room"])("judges a turn %s by every square", (when) => {
    expect(staysWithinLimits(`phone outfit change with cover turn ${when}`, A_FEW_SQUARES)).toBe(false);
  });

  it("judges the room view by every square", () => {
    expect(staysWithinLimits("phone room view white clothes 4 a second by a white wall", A_FEW_SQUARES)).toBe(false);
  });

  it.each([{ area: 4 }, { share: 0.26 }])("is not a quick turn that flashes over an area, %o", (large) => {
    expect(staysWithinLimits(quickChange("phone", "turn"), { ...A_FEW_SQUARES, ...large })).toBe(false);
  });

  it("holds no frame of a calm scene and a tenth of a starter animation", () => {
    expect(staysWithinLimits("phone scene beach", reading({ held: 1 }))).toBe(false);
    expect(staysWithinLimits("phone starter animation bow on beach", reading({ held: 18 }))).toBe(true);
    expect(staysWithinLimits("phone starter animation bow on beach", reading({ held: 19 }))).toBe(false);
  });
});
