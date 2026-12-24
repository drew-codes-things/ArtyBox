import { describe, expect, it } from "vitest";
import { mayTouch, photoStageFor, whyMemoryStaysClosed } from "../src/stagerules";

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

describe("when memory may be opened", () => {
  it("is only in the room, outside photo mode and off stream", () => {
    const allowed = { inRoom: true, photoActive: false, streaming: false };
    expect(whyMemoryStaysClosed(allowed)).toBeNull();
    expect(whyMemoryStaysClosed({ ...allowed, inRoom: false })).toContain("Exit");
    expect(whyMemoryStaysClosed({ ...allowed, photoActive: true })).toContain("photo mode");
    expect(whyMemoryStaysClosed({ ...allowed, streaming: true })).toContain("stream");
  });
});
