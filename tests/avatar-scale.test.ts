import { describe, expect, it, vi } from "vitest";
import { Avatar } from "../src/avatar";
import { adoptFake, fakeVrm } from "./helpers/fake-vrm";

function loaded(options: { reducedMotion?: boolean } = {}) {
  const avatar = new Avatar({ reducedMotion: options.reducedMotion ?? true });
  const fake = adoptFake(avatar);
  return { avatar, ...fake };
}

describe("bones and scale", () => {
  it("has no bone points without a character", () => {
    expect(new Avatar({ reducedMotion: true }).bonePoint("head")).toBeNull();
    expect(loaded().avatar.bonePoint("jaw")).toBeNull();
  });

  it("measures the body once per character", () => {
    const { avatar } = loaded();
    const measure = vi.spyOn(avatar, "bodyHeight").mockReturnValue(3.2);
    const first = avatar.bodyScale();
    avatar.bodyScale();
    expect(measure).toHaveBeenCalledTimes(1);
    measure.mockReturnValue(1.6);
    adoptFake(avatar);
    expect(avatar.bodyScale()).toBeLessThan(first);
  });

  it("measures again after an outfit change", () => {
    const { avatar } = loaded();
    const measure = vi.spyOn(avatar, "bodyHeight").mockReturnValue(1.6);
    avatar.bodyScale();
    avatar.applyVisibilityRules(null);
    avatar.bodyScale();
    expect(measure).toHaveBeenCalledTimes(2);
  });
});

describe("a model with fewer bones or a tiny body", () => {
  it.each([["chest", "neck"], ["hips"]])("can still be posed without %s", (...missing) => {
    const avatar = new Avatar({ reducedMotion: true });
    adoptFake(avatar, fakeVrm(missing));
    expect(() => avatar.holdForPhoto({ pose: "wave", expression: "current" })).not.toThrow();
  });

  it("is never scaled below the smallest body", () => {
    const { avatar } = loaded();
    vi.spyOn(avatar, "bodyHeight").mockReturnValue(0.5);
    expect(avatar.bodyScale()).toBe(0.5);
  });
});
