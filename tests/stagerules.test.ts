import { describe, expect, it } from "vitest";
import { mayTouch, photoStageFor } from "../src/stagerules";

describe("who may be touched or photographed", () => {
  it("allows touch only in the room, outside photo mode and with the 3D view", () => {
    expect(mayTouch({ inRoom: true, photoActive: false, portraitOnly: false, mixedReality: false })).toBe(true);
    expect(mayTouch({ inRoom: false, photoActive: false, portraitOnly: false, mixedReality: false })).toBe(false);
    expect(mayTouch({ inRoom: true, photoActive: true, portraitOnly: false, mixedReality: false })).toBe(false);
    expect(mayTouch({ inRoom: true, photoActive: false, portraitOnly: true, mixedReality: false })).toBe(false);
    expect(mayTouch({ inRoom: true, photoActive: false, portraitOnly: false, mixedReality: true })).toBe(false);
  });

  it("offers no stage to photograph in portrait mode", () => {
    const stage = {};
    expect(photoStageFor(false, stage)).toBe(stage);
    expect(photoStageFor(true, stage)).toBeNull();
  });
});
