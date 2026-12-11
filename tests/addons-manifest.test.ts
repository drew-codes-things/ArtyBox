import { describe, expect, it } from "vitest";
import { AddonFormatError, keepOutfitsWithKnownTargets, parseManifest } from "../src/addons/manifest";

const base = { format: "artybox-addons", version: 1 };

describe("parseManifest version rules", () => {
  it("accepts version 1 with empty lists", () => {
    const parsed = parseManifest({ ...base });
    expect(parsed.avatars).toEqual([]);
    expect(parsed.skipped).toEqual([]);
  });

  it("refuses an unknown higher version with a clear message", () => {
    expect(() => parseManifest({ ...base, version: 3 })).toThrow(AddonFormatError);
    expect(() => parseManifest({ ...base, version: 3 })).toThrow(/version 3.*newer.*Update ArtyBox/s);
  });

  it("refuses a wrong format name, a missing version and a bad version", () => {
    expect(() => parseManifest({ format: "other", version: 1 })).toThrow(/not an artybox-addons/);
    expect(() => parseManifest({ format: "artybox-addons" })).toThrow(/version/);
    expect(() => parseManifest({ ...base, version: 1.5 })).toThrow(/version/);
    expect(() => parseManifest({ ...base, version: 0 })).toThrow(/version/);
    expect(() => parseManifest([])).toThrow(/JSON object/);
    expect(() => parseManifest(null)).toThrow(/JSON object/);
  });

  it("ignores unknown fields at every level", () => {
    const parsed = parseManifest({
      ...base,
      future: { anything: true },
      avatars: [{ id: "a", name: "A", file: "Avatars/a.vrm", future: 1 }],
    });
    expect(parsed.avatars).toHaveLength(1);
    expect(parsed.skipped).toEqual([]);
  });
});

describe("parseManifest entries", () => {
  it("skips entries with a reason instead of throwing", () => {
    const parsed = parseManifest({
      ...base,
      avatars: [
        { id: "ok", name: "Ok", file: "Avatars/ok.vrm" },
        { id: "bad id!", name: "Bad", file: "Avatars/b.vrm" },
        { id: "noname", file: "Avatars/c.vrm" },
        { id: "escape", name: "Escape", file: "../x.vrm" },
        { id: "wrongtype", name: "Wrong", file: "Avatars/x.exe" },
        "not an object",
        { id: "ok", name: "Dup", file: "Avatars/d.vrm" },
      ],
    });
    expect(parsed.avatars.map((entry) => entry.id)).toEqual(["ok"]);
    expect(parsed.skipped).toHaveLength(6);
    const reasons = parsed.skipped.map((entry) => entry.reason).join("\n");
    expect(reasons).toMatch(/id/);
    expect(reasons).toMatch(/name/);
    expect(reasons).toMatch(/parent/);
    expect(reasons).toMatch(/\.vrm/);
    expect(reasons).toMatch(/duplicate/i);
  });

  it("requires the right file type for each kind", () => {
    const parsed = parseManifest({
      ...base,
      animations: [{ id: "w", name: "Wave", file: "a.vrm" }],
      items: [{ id: "h", name: "Hat", file: "h.vrma" }],
    });
    expect(parsed.animations).toEqual([]);
    expect(parsed.items).toEqual([]);
    expect(parsed.skipped).toHaveLength(2);
  });

  it("caps the number of entries per kind and says so", () => {
    const avatars = Array.from({ length: 205 }, (_, index) => ({ id: `a${index}`, name: "A", file: `a${index}.vrm` }));
    const parsed = parseManifest({ ...base, avatars });
    expect(parsed.avatars).toHaveLength(200);
    expect(parsed.skipped.some((entry) => /more than 200/i.test(entry.reason))).toBe(true);
  });

  it("reads item attachment with defaults and refuses out-of-range values", () => {
    const parsed = parseManifest({
      ...base,
      items: [
        { id: "plain", name: "Plain", file: "p.glb" },
        { id: "hat", name: "Hat", file: "h.glb", attach: { bone: "head", position: [0, 0.1, 0], rotation: [0, 0, 0], scale: 1.5 } },
        { id: "far", name: "Far", file: "f.glb", attach: { bone: "head", position: [0, 99, 0] } },
        { id: "badbone", name: "Bad", file: "b.glb", attach: { bone: "head; drop", scale: 1 } },
      ],
    });
    expect(parsed.items.map((item) => item.id)).toEqual(["plain", "hat"]);
    expect(parsed.items[0].attach).toEqual({ bone: "head", position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 });
    expect(parsed.items[1].attach.scale).toBe(1.5);
    expect(parsed.skipped).toHaveLength(2);
  });

  it("reads outfits and drops outfits that name no known avatar", () => {
    const parsed = parseManifest({
      ...base,
      avatars: [{ id: "a", name: "A", file: "a.vrm" }],
      items: [{ id: "hat", name: "Hat", file: "h.glb" }],
      outfits: [
        { id: "casual", name: "Casual", avatar: "a", hideMeshes: ["Jacket"], showMeshes: ["Tee"], hideMaterials: ["M1"], showMaterials: ["M2"], items: ["hat"] },
        { id: "lost", name: "Lost", avatar: "zzz" },
        { id: "badItem", name: "Bad", avatar: "a", items: ["nope"] },
        { id: "badNames", name: "Bad", avatar: "a", hideMeshes: [5] },
      ],
    });
    expect(parsed.skipped).toHaveLength(2);
    const kept = keepOutfitsWithKnownTargets(parsed.outfits, parsed.avatars, parsed.items, parsed.skipped);
    expect(kept.map((outfit) => outfit.id)).toEqual(["casual"]);
    expect(kept[0]).toMatchObject({ avatarId: "a", hideMeshes: ["Jacket"], showMeshes: ["Tee"], hideMaterials: ["M1"], showMaterials: ["M2"], itemIds: ["hat"] });
    expect(parsed.skipped).toHaveLength(3);
  });
});

describe("parseManifest default outfit", () => {
  const avatar = { id: "a", name: "A", file: "Avatars/a.vrm", defaultOutfit: "casual" };

  it("accepts version 2 and reads the default outfit of an avatar", () => {
    const parsed = parseManifest({ ...base, version: 2, avatars: [avatar] });
    expect(parsed.version).toBe(2);
    expect(parsed.avatars[0].defaultOutfitId).toBe("casual");
  });

  it("leaves it empty when an avatar does not name one", () => {
    expect(parseManifest({ ...base, version: 2, avatars: [{ ...avatar, defaultOutfit: undefined }] }).avatars[0].defaultOutfitId).toBeNull();
  });

  it("ignores the field in a version 1 manifest, which never had it", () => {
    expect(parseManifest({ ...base, version: 1, avatars: [avatar] }).avatars[0].defaultOutfitId).toBeNull();
  });

  it("skips an avatar whose default outfit is not an id", () => {
    const parsed = parseManifest({ ...base, version: 2, avatars: [{ ...avatar, defaultOutfit: "Not An Id" }] });
    expect(parsed.avatars).toEqual([]);
    expect(parsed.skipped[0].reason).toMatch(/defaultOutfit/);
  });
});
