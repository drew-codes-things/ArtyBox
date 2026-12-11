import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { Avatar } from "../src/avatar";

interface FakeGltf {
  userData: { vrm?: { scene: object } };
}

interface AvatarInternals {
  loader: { loadAsync: (url: string) => Promise<FakeGltf> };
  adopt: (vrm: unknown) => void;
}

function pendingLoad(): { promise: Promise<FakeGltf>; finish: (gltf: FakeGltf) => void; fail: (error: Error) => void } {
  let finish: (gltf: FakeGltf) => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  const promise = new Promise<FakeGltf>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  return { promise, finish, fail };
}

describe("Avatar.loadFromUrl", () => {
  it("keeps the older valid character when a newer file holds no VRM", async () => {
    const avatar = new Avatar({ reducedMotion: false });
    const internals = avatar as unknown as AvatarInternals;
    const adopted = vi.fn();
    internals.adopt = adopted;
    const slowDefault = pendingLoad();
    const plainGlb = pendingLoad();
    internals.loader.loadAsync = (url) => (url === "default.vrm" ? slowDefault.promise : plainGlb.promise);

    const defaultLoad = avatar.loadFromUrl("default.vrm");
    const pickedLoad = avatar.loadFromUrl("plain.vrm");
    plainGlb.finish({ userData: {} });
    await expect(pickedLoad).rejects.toThrow(/not a VRM file/);
    const validVrm = { scene: {} };
    slowDefault.finish({ userData: { vrm: validVrm } });

    expect(await defaultLoad).toBe(true);
    expect(adopted).toHaveBeenCalledWith(validVrm);
  });
});

describe("Avatar.loadFromUrl with fallbacks", () => {
  it("adopts the first fallback that loads when the first address fails", async () => {
    const avatar = new Avatar({ reducedMotion: false });
    const internals = avatar as unknown as AvatarInternals;
    const adopted = vi.fn();
    internals.adopt = adopted;
    const placeholder = { scene: {} };
    internals.loader.loadAsync = async (url) => {
      if (url === "default.vrm") throw new Error("HTTP 404");
      return { userData: { vrm: placeholder } };
    };

    expect(await avatar.loadFromUrl("default.vrm", ["placeholder.vrm"])).toBe(true);
    expect(adopted).toHaveBeenCalledWith(placeholder);
  });

  it("reports the first address's error when every address fails", async () => {
    const avatar = new Avatar({ reducedMotion: false });
    const internals = avatar as unknown as AvatarInternals;
    internals.loader.loadAsync = async (url) => {
      throw new Error(`could not fetch ${url}`);
    };

    await expect(avatar.loadFromUrl("default.vrm", ["placeholder.vrm"])).rejects.toThrow("could not fetch default.vrm");
  });

  it("never lets the fallback replace a character picked after it began", async () => {
    const avatar = new Avatar({ reducedMotion: false });
    const internals = avatar as unknown as AvatarInternals;
    const adopted = vi.fn();
    internals.adopt = adopted;
    const failingDefault = pendingLoad();
    const picked = { scene: {} };
    internals.loader.loadAsync = (url) => {
      if (url === "default.vrm") return failingDefault.promise;
      if (url === "picked.vrm") return Promise.resolve({ userData: { vrm: picked } });
      return Promise.resolve({ userData: { vrm: { scene: new THREE.Group() } } });
    };

    const startLoad = avatar.loadFromUrl("default.vrm", ["placeholder.vrm"]);
    expect(await avatar.loadFromUrl("picked.vrm")).toBe(true);
    failingDefault.finish({ userData: {} });

    expect(await startLoad).toBe(false);
    expect(adopted).toHaveBeenCalledTimes(1);
    expect(adopted).toHaveBeenCalledWith(picked);
  });
});

describe("Avatar loads reserved before their source is fetched", () => {
  it("keeps a fast pick when a slower pick that began first finishes later", async () => {
    const avatar = new Avatar({ reducedMotion: false });
    const internals = avatar as unknown as AvatarInternals;
    const adopted = vi.fn();
    internals.adopt = adopted;
    const slow = { scene: new THREE.Group() };
    const fast = { scene: new THREE.Group() };
    internals.loader.loadAsync = async (url) => ({ userData: { vrm: url === "slow.vrm" ? slow : fast } });

    const slowTicket = avatar.reserveLoad();
    const fastTicket = avatar.reserveLoad();
    expect(await avatar.loadFromUrl("fast.vrm", [], fastTicket)).toBe(true);
    expect(avatar.isCurrentLoad(slowTicket)).toBe(false);
    expect(await avatar.loadFromUrl("slow.vrm", [], slowTicket)).toBe(false);

    expect(adopted).toHaveBeenCalledTimes(1);
    expect(adopted).toHaveBeenCalledWith(fast);
  });

  it("still adopts a reserved load when nothing newer was picked", async () => {
    const avatar = new Avatar({ reducedMotion: false });
    const internals = avatar as unknown as AvatarInternals;
    internals.adopt = vi.fn();
    internals.loader.loadAsync = async () => ({ userData: { vrm: { scene: new THREE.Group() } } });
    const ticket = avatar.reserveLoad();
    expect(avatar.isCurrentLoad(ticket)).toBe(true);
    expect(await avatar.loadFromUrl("only.vrm", [], ticket)).toBe(true);
  });
});

describe("a newer pick that fails", () => {
  function avatarWithLoads(): { avatar: Avatar; adopted: ReturnType<typeof vi.fn>; loads: Map<string, ReturnType<typeof pendingLoad>> } {
    const avatar = new Avatar({ reducedMotion: false });
    const internals = avatar as unknown as AvatarInternals;
    const adopted = vi.fn();
    internals.adopt = adopted;
    const loads = new Map<string, ReturnType<typeof pendingLoad>>();
    internals.loader.loadAsync = (url) => {
      const pending = pendingLoad();
      loads.set(url, pending);
      return pending.promise;
    };
    return { avatar, adopted, loads };
  }

  it("lets an older load in flight take the stage when nothing is shown yet", async () => {
    const { avatar, adopted, loads } = avatarWithLoads();
    const loadA = avatar.loadFromUrl("a.vrm", [], avatar.reserveLoad());
    const loadB = avatar.loadFromUrl("b.vrm", [], avatar.reserveLoad());
    loads.get("b.vrm")!.fail(new Error("HTTP 404"));
    await expect(loadB).rejects.toThrow(/404/);
    const vrmA = { scene: new THREE.Group() };
    loads.get("a.vrm")!.finish({ userData: { vrm: vrmA } });
    expect(await loadA).toBe(true);
    expect(adopted).toHaveBeenCalledWith(vrmA);
  });

  it("does not let an older load replace the character already shown", async () => {
    const { avatar, adopted, loads } = avatarWithLoads();
    const shown = avatar.loadFromUrl("shown.vrm", [], avatar.reserveLoad());
    const vrmShown = { scene: new THREE.Group() };
    loads.get("shown.vrm")!.finish({ userData: { vrm: vrmShown } });
    expect(await shown).toBe(true);
    const loadA = avatar.loadFromUrl("a.vrm", [], avatar.reserveLoad());
    const loadB = avatar.loadFromUrl("b.vrm", [], avatar.reserveLoad());
    loads.get("b.vrm")!.fail(new Error("HTTP 404"));
    await expect(loadB).rejects.toThrow(/404/);
    loads.get("a.vrm")!.finish({ userData: { vrm: { scene: new THREE.Group() } } });
    expect(await loadA).toBe(false);
    expect(adopted).toHaveBeenCalledTimes(1);
    expect(adopted).toHaveBeenCalledWith(vrmShown);
  });
});
