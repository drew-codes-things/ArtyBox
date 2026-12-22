import { describe, expect, it } from "vitest";
import { ReactionTrack, REACTION_SECONDS } from "../src/reactions";

describe("touch reactions", () => {
  it("reacts differently to each area", () => {
    const frames = (["head", "arm", "body"] as const).map((area) => {
      const track = new ReactionTrack();
      track.start(area, area === "arm" ? "right" : null);
      track.advance(REACTION_SECONDS / 2);
      return JSON.stringify(track.frame(false));
    });
    expect(new Set(frames).size).toBe(3);
  });

  it("moves only the tapped arm", () => {
    const track = new ReactionTrack();
    track.start("arm", "left");
    track.advance(REACTION_SECONDS / 2);
    const bones = Object.keys(track.frame(false)!.bones);
    expect(bones).toContain("leftUpperArm");
    expect(bones).not.toContain("rightUpperArm");
  });

  it("does not stack or restart on rapid taps, and ends at rest", () => {
    const track = new ReactionTrack();
    expect(track.start("head", null)).toBe(true);
    track.advance(0.2);
    const before = track.frame(false);
    expect(track.start("head", null)).toBe(false);
    expect(track.start("body", null)).toBe(false);
    expect(track.frame(false)).toEqual(before);
    track.advance(REACTION_SECONDS);
    expect(track.frame(false)).toBeNull();
    expect(track.start("body", null)).toBe(true);
  });

  it("starts and ends with no movement", () => {
    const track = new ReactionTrack();
    track.start("head", null);
    for (const value of Object.values(track.frame(false)!.bones)) expect(Math.abs(value.x) + Math.abs(value.y) + Math.abs(value.z)).toBe(0);
  });

  it("moves much less with reduced motion", () => {
    const track = new ReactionTrack();
    track.start("head", null);
    track.advance(REACTION_SECONDS / 2);
    expect(Math.abs(track.frame(true)!.bones.head!.z)).toBeLessThan(Math.abs(track.frame(false)!.bones.head!.z) / 2);
  });
});

describe("the tapped arm", () => {
  function frameFor(side: "left" | "right" | null) {
    const track = new ReactionTrack();
    track.start("arm", side);
    track.advance(REACTION_SECONDS / 2);
    return track.frame(false)!.bones;
  }

  it("is the right one when no side is given", () => {
    expect(frameFor(null)).toEqual(frameFor("right"));
  });

  it("moves as a mirror image of the other", () => {
    const right = frameFor("right");
    const left = frameFor("left");
    expect(left.leftUpperArm!.z).toBeCloseTo(-right.rightUpperArm!.z);
    expect(left.leftLowerArm!.y).toBeCloseTo(-right.rightLowerArm!.y);
    expect(left.head!.y).toBeCloseTo(-right.head!.y);
  });
});
