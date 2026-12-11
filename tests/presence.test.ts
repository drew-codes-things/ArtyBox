import { describe, expect, it, vi } from "vitest";
import { Presence } from "../src/presence";

function regions() {
  return [{ inert: false }, { inert: false }];
}

describe("Presence", () => {
  it("makes every region inert on leave and active on enter", () => {
    const list = regions();
    const presence = new Presence(list);
    presence.leave();
    expect(list.map((region) => region.inert)).toEqual([true, true]);
    expect(presence.inRoom).toBe(false);
    presence.enter();
    expect(list.map((region) => region.inert)).toEqual([false, false]);
    expect(presence.inRoom).toBe(true);
  });

  it("refuses to run guarded actions while the user is out", () => {
    const presence = new Presence(regions());
    const startMicrophone = vi.fn();
    const guarded = presence.whenPresent(startMicrophone);
    guarded();
    presence.leave();
    guarded();
    guarded();
    expect(startMicrophone).toHaveBeenCalledTimes(1);
    presence.enter();
    guarded();
    expect(startMicrophone).toHaveBeenCalledTimes(2);
  });

  it("passes arguments through", () => {
    const presence = new Presence([]);
    const seen: string[] = [];
    presence.whenPresent((text: string) => seen.push(text))("hello");
    expect(seen).toEqual(["hello"]);
  });
});
