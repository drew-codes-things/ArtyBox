import { describe, expect, it } from "vitest";
import { emptyLibrary, type AddonLibrary } from "../src/addons/library";
import { defaultOutfitFor, outfitsFor, planSetup, visibilityRules } from "../src/addons/switcher";
import type { SavedSetup } from "../src/addons/setup";

const FILE = { path: "x", size: 1, blob: async () => new Blob() };
const ATTACH = { bone: "head", position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: 1 };

function library(): AddonLibrary {
  return {
    ...emptyLibrary(),
    avatars: [
      { id: "a", name: "A", file: FILE, thumbnail: null, defaultOutfitId: null },
      { id: "b", name: "B", file: FILE, thumbnail: null, defaultOutfitId: null },
    ],
    items: [{ id: "hat", name: "Hat", file: FILE, thumbnail: null, attach: ATTACH, change: null }],
    outfits: [
      { id: "casual", name: "Casual", avatarId: "a", showMeshes: ["Tee"], hideMeshes: ["Coat"], showMaterials: [], hideMaterials: ["Trim"], itemIds: ["hat"], change: null },
      { id: "formal", name: "Formal", avatarId: "b", showMeshes: [], hideMeshes: [], showMaterials: [], hideMaterials: [], itemIds: [], change: null },
    ],
  };
}

const NOTHING: SavedSetup = { avatar: null, outfit: null, items: [], background: null, camera: null };

describe("outfitsFor", () => {
  it("lists only the outfits made for the chosen character", () => {
    expect(outfitsFor(library(), "a").map((outfit) => outfit.id)).toEqual(["casual"]);
    expect(outfitsFor(library(), "b").map((outfit) => outfit.id)).toEqual(["formal"]);
    expect(outfitsFor(library(), null)).toEqual([]);
    expect(outfitsFor(library(), "zzz")).toEqual([]);
  });
});

describe("visibilityRules", () => {
  it("carries exactly the mesh and material lists and nothing else", () => {
    expect(visibilityRules(library().outfits[0], 1)).toEqual({ showMeshes: ["Tee"], hideMeshes: ["Coat"], showMaterials: [], hideMaterials: ["Trim"], matchNodeNames: false });
  });

  it("matches glTF node names only for format version 2 and later", () => {
    const outfit = library().outfits[0];
    expect(visibilityRules(outfit, null).matchNodeNames).toBe(false);
    expect(visibilityRules(outfit, 1).matchNodeNames).toBe(false);
    expect(visibilityRules(outfit, 2).matchNodeNames).toBe(true);
  });
});

describe("defaultOutfitFor", () => {
  it("returns the outfit a character names as its default", () => {
    const withDefault = library();
    withDefault.avatars[0].defaultOutfitId = "casual";
    expect(defaultOutfitFor(withDefault, "a")?.id).toBe("casual");
  });

  it("returns nothing for a character without one, an unknown character or no character", () => {
    expect(defaultOutfitFor(library(), "a")).toBeNull();
    expect(defaultOutfitFor(library(), "zzz")).toBeNull();
    expect(defaultOutfitFor(library(), null)).toBeNull();
  });
});

describe("planSetup", () => {
  it("accepts a setup whose character, outfit and items are all in the folder", () => {
    const plan = planSetup(library(), { ...NOTHING, avatar: "a", outfit: "casual", items: ["hat"] }, null);
    expect(plan).toEqual({ avatarId: "a", outfitId: "casual", itemIds: ["hat"], notes: [] });
  });

  it("reports what is missing instead of failing, and keeps the rest", () => {
    const plan = planSetup(library(), { ...NOTHING, avatar: "gone", outfit: "casual", items: ["hat", "lost"] }, null);
    expect(plan.avatarId).toBeNull();
    expect(plan.outfitId).toBeNull();
    expect(plan.itemIds).toEqual(["hat"]);
    expect(plan.notes).toHaveLength(3);
  });

  it("refuses an outfit that belongs to a different character", () => {
    const plan = planSetup(library(), { ...NOTHING, avatar: "a", outfit: "formal" }, null);
    expect(plan.outfitId).toBeNull();
    expect(plan.notes[0]).toMatch(/formal/);
  });

  it("looks for the outfit among the current character's when the setup names no character", () => {
    const plan = planSetup(library(), { ...NOTHING, outfit: "casual" }, "a");
    expect(plan.outfitId).toBe("casual");
    expect(plan.notes).toEqual([]);
  });

  it("still refuses that outfit when there is no current character or it is another one's", () => {
    expect(planSetup(library(), { ...NOTHING, outfit: "casual" }, null).outfitId).toBeNull();
    expect(planSetup(library(), { ...NOTHING, outfit: "casual" }, "b").outfitId).toBeNull();
  });

  it("keeps the current character as the one to dress when the named character is missing", () => {
    const plan = planSetup(library(), { ...NOTHING, avatar: "gone", outfit: "casual" }, "a");
    expect(plan.avatarId).toBeNull();
    expect(plan.outfitId).toBe("casual");
  });
});
