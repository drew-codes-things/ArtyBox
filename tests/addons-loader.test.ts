import { describe, expect, it } from "vitest";
import { MAX_VRM_BYTES } from "../src/vrmfile";
import { ADDON_LIMITS } from "../src/addons/format";
import { AddonFormatError } from "../src/addons/manifest";
import { loadAddonLibrary } from "../src/addons/loader";
import { JPEG_MAGIC, PNG_MAGIC, bytesWithMagic, fakeFile, glbFile, manifestFile } from "./helpers/addon-files";

describe("loadAddonLibrary without a manifest", () => {
  it("reads Avatars, Animations and Items case-insensitively with ids from file names", async () => {
    const library = await loadAddonLibrary([
      glbFile("avatars/Arty Blue.VRM"),
      glbFile("AVATARS/second.vrm"),
      glbFile("Animations/Wave.vrma"),
      glbFile("animations/Dance.VRMA"),
      glbFile("ITEMS/Hat.glb"),
      fakeFile("readme.txt", "hello"),
    ]);
    expect(library.source).toBe("folders");
    expect(library.avatars.map((entry) => entry.id).sort()).toEqual(["arty-blue", "second"]);
    expect(library.avatars.find((entry) => entry.id === "arty-blue")!.name).toBe("Arty Blue");
    expect(library.animations.map((entry) => entry.id).sort()).toEqual(["dance", "wave"]);
    expect(library.items.map((entry) => entry.id)).toEqual(["hat"]);
    expect(library.outfits).toEqual([]);
    expect(library.skipped).toEqual([]);
  });

  it("makes ids unique when file names collide after cleaning", async () => {
    const library = await loadAddonLibrary([glbFile("Avatars/A b.vrm"), glbFile("Avatars/a-b.vrm")]);
    expect(library.avatars.map((entry) => entry.id).sort()).toEqual(["a-b", "a-b-2"]);
  });

  it("skips files of a disallowed type inside the known folders, never crashing", async () => {
    const library = await loadAddonLibrary([
      fakeFile("Avatars/run.exe", "MZ"),
      fakeFile("Items/shortcut.lnk", "L"),
      fakeFile("Animations/script.js", "alert(1)"),
      glbFile("Avatars/ok.vrm"),
    ]);
    expect(library.avatars.map((entry) => entry.id)).toEqual(["ok"]);
    expect(library.skipped).toHaveLength(3);
    expect(library.skipped.every((entry) => /not an allowed/.test(entry.reason))).toBe(true);
  });

  it("applies the size caps per kind", async () => {
    const library = await loadAddonLibrary([
      glbFile("Avatars/big.vrm", MAX_VRM_BYTES + 1),
      glbFile("Avatars/edge.vrm", MAX_VRM_BYTES),
      glbFile("Animations/big.vrma", ADDON_LIMITS.maxAnimationBytes + 1),
      glbFile("Items/big.glb", ADDON_LIMITS.maxItemBytes + 1),
    ]);
    expect(library.avatars.map((entry) => entry.id)).toEqual(["edge"]);
    expect(library.animations).toEqual([]);
    expect(library.items).toEqual([]);
    expect(library.skipped).toHaveLength(3);
    expect(library.skipped.every((entry) => /larger than/.test(entry.reason))).toBe(true);
  });

  it("skips a file whose content is not a glTF binary", async () => {
    const library = await loadAddonLibrary([fakeFile("Avatars/fake.vrm", "this is text, not a model"), glbFile("Avatars/real.vrm")]);
    expect(library.avatars.map((entry) => entry.id)).toEqual(["real"]);
    expect(library.skipped[0].reason).toMatch(/not a glTF binary/);
  });

  it("caps the entry count per kind", async () => {
    const files = Array.from({ length: ADDON_LIMITS.maxEntriesPerKind + 5 }, (_, index) => glbFile(`Items/i${index}.glb`));
    const library = await loadAddonLibrary(files);
    expect(library.items).toHaveLength(ADDON_LIMITS.maxEntriesPerKind);
    expect(library.skipped.some((entry) => /more than/i.test(entry.reason))).toBe(true);
  });

  it("returns an empty library for an empty folder", async () => {
    const library = await loadAddonLibrary([]);
    expect(library.avatars).toEqual([]);
    expect(library.skipped).toEqual([]);
  });
});

describe("loadAddonLibrary with a manifest", () => {
  const manifest = {
    format: "artybox-addons",
    version: 1,
    avatars: [
      { id: "a", name: "A", file: "models/a.vrm", thumbnail: "models/a.png" },
      { id: "missing", name: "Missing", file: "models/none.vrm" },
      { id: "escape", name: "Escape", file: "../a.vrm" },
    ],
    animations: [{ id: "w", name: "Wave", file: "anim/w.vrma" }],
    items: [{ id: "hat", name: "Hat", file: "items/hat.glb", attach: { bone: "head", position: [0, 0.1, 0], rotation: [0, 0, 0], scale: 1 } }],
    outfits: [{ id: "o", name: "O", avatar: "a", hideMeshes: ["Jacket"], items: ["hat"] }],
  };

  it("uses the manifest and also lists unclaimed files in the conventional folders", async () => {
    const library = await loadAddonLibrary([
      manifestFile(manifest),
      glbFile("models/a.vrm"),
      fakeFile("models/a.png", bytesWithMagic(PNG_MAGIC)),
      glbFile("anim/w.vrma"),
      glbFile("items/hat.glb"),
      glbFile("Avatars/other.vrm"),
    ]);
    expect(library.source).toBe("manifest");
    expect(library.version).toBe(1);
    expect(library.avatars.map((entry) => entry.id)).toEqual(["a", "other"]);
    expect(library.avatars[0].thumbnail?.path).toBe("models/a.png");
    expect(library.animations.map((entry) => entry.id)).toEqual(["w"]);
    expect(library.items[0].attach.bone).toBe("head");
    expect(library.outfits[0]).toMatchObject({ id: "o", avatarId: "a", hideMeshes: ["Jacket"], itemIds: ["hat"] });
    const reasons = library.skipped.map((entry) => entry.reason).join("\n");
    expect(reasons).toMatch(/not in the folder/);
    expect(reasons).toMatch(/parent/);
  });

  it("finds the manifest name in any case and resolves paths case-insensitively", async () => {
    const library = await loadAddonLibrary([
      manifestFile({ ...manifest, avatars: [{ id: "a", name: "A", file: "Models/A.VRM" }], outfits: [], items: [] }, "Artybox-Addons.JSON"),
      glbFile("models/a.vrm"),
    ]);
    expect(library.avatars.map((entry) => entry.id)).toEqual(["a"]);
  });

  it("drops an outfit whose item was skipped", async () => {
    const library = await loadAddonLibrary([manifestFile(manifest), glbFile("models/a.vrm")]);
    expect(library.outfits).toEqual([]);
    expect(library.skipped.some((entry) => entry.kind === "outfit")).toBe(true);
  });

  it("drops a thumbnail that is not an image but keeps the avatar", async () => {
    const library = await loadAddonLibrary([
      manifestFile({ format: "artybox-addons", version: 1, avatars: [{ id: "a", name: "A", file: "a.vrm", thumbnail: "a.png" }] }),
      glbFile("a.vrm"),
      fakeFile("a.png", "not an image"),
    ]);
    expect(library.avatars[0].thumbnail).toBeNull();
    expect(library.skipped[0].reason).toMatch(/not a PNG or JPEG/);
  });

  it("accepts a JPEG thumbnail", async () => {
    const library = await loadAddonLibrary([
      manifestFile({ format: "artybox-addons", version: 1, avatars: [{ id: "a", name: "A", file: "a.vrm", thumbnail: "a.jpg" }] }),
      glbFile("a.vrm"),
      fakeFile("a.jpg", bytesWithMagic(JPEG_MAGIC)),
    ]);
    expect(library.avatars[0].thumbnail?.path).toBe("a.jpg");
  });

  it("refuses an unknown higher version", async () => {
    await expect(loadAddonLibrary([manifestFile({ format: "artybox-addons", version: 3 })])).rejects.toThrow(AddonFormatError);
  });

  it("refuses a manifest that is not valid JSON or is too large", async () => {
    await expect(loadAddonLibrary([fakeFile("artybox-addons.json", "{nope")])).rejects.toThrow(/not valid JSON/);
    await expect(loadAddonLibrary([fakeFile("artybox-addons.json", "{}", ADDON_LIMITS.maxManifestBytes + 1)])).rejects.toThrow(/larger than/);
  });

  it("does not resurrect a file the manifest already named, even when that entry was skipped", async () => {
    const library = await loadAddonLibrary([
      manifestFile({ format: "artybox-addons", version: 1, avatars: [{ id: "bad", name: "Bad", file: "Avatars/bad.vrm", thumbnail: "x/../y.png" }] }),
      fakeFile("Avatars/bad.vrm", "not a glb"),
    ]);
    expect(library.avatars).toEqual([]);
  });

  it("gives a conventional file a fresh id when the manifest already uses that id", async () => {
    const library = await loadAddonLibrary([
      manifestFile({ format: "artybox-addons", version: 1, avatars: [{ id: "arty", name: "Arty", file: "x/a.vrm" }] }),
      glbFile("x/a.vrm"),
      glbFile("Avatars/Arty.vrm"),
    ]);
    expect(library.avatars.map((entry) => entry.id)).toEqual(["arty", "arty-2"]);
  });

  it("never reads the manifest from a subfolder", async () => {
    const library = await loadAddonLibrary([manifestFile(manifest, "sub/artybox-addons.json"), glbFile("Avatars/a.vrm")]);
    expect(library.source).toBe("folders");
  });
});

describe("default outfit of a character", () => {
  const v2 = {
    format: "artybox-addons",
    version: 2,
    avatars: [
      { id: "a", name: "A", file: "Avatars/a.vrm", defaultOutfit: "casual" },
      { id: "b", name: "B", file: "Avatars/b.vrm", defaultOutfit: "casual" },
      { id: "c", name: "C", file: "Avatars/c.vrm", defaultOutfit: "ghost" },
    ],
    outfits: [{ id: "casual", name: "Casual", avatar: "a" }],
  };
  const files = [manifestFile(v2), glbFile("Avatars/a.vrm"), glbFile("Avatars/b.vrm"), glbFile("Avatars/c.vrm")];

  it("keeps a default that is an outfit of that character", async () => {
    const library = await loadAddonLibrary(files);
    expect(library.avatars.find((entry) => entry.id === "a")?.defaultOutfitId).toBe("casual");
    expect(library.version).toBe(2);
  });

  it("drops a default that names another character's outfit or no outfit, and says so", async () => {
    const library = await loadAddonLibrary(files);
    expect(library.avatars.find((entry) => entry.id === "b")?.defaultOutfitId).toBeNull();
    expect(library.avatars.find((entry) => entry.id === "c")?.defaultOutfitId).toBeNull();
    const notes = library.skipped.filter((entry) => /default outfit/i.test(entry.reason)).map((entry) => entry.label);
    expect(notes.sort()).toEqual(["b", "c"]);
  });

  it("says an item is missing when that is why the default outfit was dropped", async () => {
    const manifest = {
      format: "artybox-addons",
      version: 2,
      avatars: [{ id: "a", name: "A", file: "Avatars/a.vrm", defaultOutfit: "casual" }],
      outfits: [{ id: "casual", name: "Casual", avatar: "a", items: ["absent-hat"] }],
    };
    const library = await loadAddonLibrary([manifestFile(manifest), glbFile("Avatars/a.vrm")]);
    expect(library.avatars[0].defaultOutfitId).toBeNull();
    const reasons = library.skipped.filter((entry) => entry.label === "a").map((entry) => entry.reason);
    expect(reasons).toContain("The default outfit casual was ignored because an item it needs is missing.");
    expect(reasons.join(" ")).not.toContain("is not an outfit of this character");
  });

  it("gives characters found by folder name no default", async () => {
    const library = await loadAddonLibrary([glbFile("Avatars/x.vrm")]);
    expect(library.avatars[0].defaultOutfitId).toBeNull();
  });
});
