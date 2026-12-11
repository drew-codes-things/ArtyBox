import { describe, expect, it } from "vitest";
import { walkDirectory, filesFromInput, type DirectoryHandleLike } from "../src/addons/folder";
import { loadAddonLibrary } from "../src/addons/loader";
import { parseManifest } from "../src/addons/manifest";
import { fakeFile, glbFile, manifestFile } from "./helpers/addon-files";

const BASE = { format: "artybox-addons", version: 1 };
const ENTRIES_PER_KIND = 200;
const NOTE_LIMIT = 200;
const READ_LIMIT = 400;

function fileHandle(name: string) {
  return { kind: "file" as const, name, getFile: async () => new File([new Uint8Array([0x67, 0x6c, 0x54, 0x46])], name) };
}

function directory(name: string, children: unknown[]): DirectoryHandleLike {
  return {
    kind: "directory",
    name,
    async *values() {
      for (const child of children) yield child as never;
    },
  };
}

describe("folder names that are also object keys", () => {
  for (const folder of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
    it(`a ${folder} folder is ignored and the rest still loads`, async () => {
      const library = await loadAddonLibrary([glbFile("Items/hat.glb"), glbFile(`${folder}/x.glb`)]);
      expect(library.items.map((item) => item.id)).toEqual(["hat"]);
    });
  }
});

describe("the overflow notice", () => {
  it("is reported even when invalid entries come first", () => {
    const invalid = Array.from({ length: 10 }, () => 0);
    const valid = Array.from({ length: 250 }, (_, index) => ({ id: `i${index}`, name: "Item", file: `Items/i${index}.glb` }));
    const parsed = parseManifest({ ...BASE, items: [...invalid, ...valid] });
    expect(parsed.items).toHaveLength(ENTRIES_PER_KIND);
    expect(parsed.skipped.some((entry) => /More than 200 items/.test(entry.reason))).toBe(true);
  });
});

describe("the skipped list", () => {
  it("keeps a fixed number of reasons and one line for the rest", () => {
    const parsed = parseManifest({ ...BASE, avatars: Array.from({ length: 5000 }, () => 0) });
    expect(parsed.skipped.length).toBeLessThanOrEqual(NOTE_LIMIT + 1);
    expect(parsed.skipped.at(-1)).toMatchObject({ kind: "more" });
    expect(parsed.skipped.at(-1)!.reason).toMatch(/more were skipped/);
  });

  it("does not add the extra line when everything fits", () => {
    const parsed = parseManifest({ ...BASE, avatars: [0, 0] });
    expect(parsed.skipped).toHaveLength(2);
  });
});

describe("finding the manifest", () => {
  it("reads the root files before walking into folders", async () => {
    const root = directory("root", [directory("Textures", Array.from({ length: 2000 }, (_, index) => fileHandle(`t${index}.png`))), fileHandle("artybox-addons.json")]);
    const { files } = await walkDirectory(root);
    expect(files.some((file) => file.path === "artybox-addons.json")).toBe(true);
  });

  it("keeps the root manifest from a flat file list before the cap", () => {
    const list = [...Array.from({ length: 2100 }, (_, index) => new File([""], `t${index}.png`)), new File([""], "artybox-addons.json")];
    const withPaths = list.map((file, index) => {
      Object.defineProperty(file, "webkitRelativePath", { value: index === list.length - 1 ? "pack/artybox-addons.json" : `pack/Textures/${file.name}` });
      return file;
    });
    expect(filesFromInput(withPaths).some((file) => file.path === "artybox-addons.json")).toBe(true);
  });
});

describe("outfits and folder convention entries", () => {
  it("an outfit can name an avatar that was found by folder convention", async () => {
    const library = await loadAddonLibrary([
      manifestFile({ ...BASE, outfits: [{ id: "formal", name: "Formal", avatar: "arty" }] }),
      fakeFile("Avatars/arty.vrm", new Uint8Array([0x67, 0x6c, 0x54, 0x46, 0])),
    ]);
    expect(library.outfits.map((outfit) => outfit.id)).toEqual(["formal"]);
  });

  it("an outfit that names nothing known is still dropped with the reason", async () => {
    const library = await loadAddonLibrary([manifestFile({ ...BASE, outfits: [{ id: "formal", name: "Formal", avatar: "ghost" }] })]);
    expect(library.outfits).toHaveLength(0);
    expect(library.skipped[0]!.reason).toMatch(/No avatar with id ghost/);
  });
});

describe("the notice for a long list", () => {
  const valid = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `i${index}`, name: "Item", file: `Items/i${index}.glb` }));

  it("says only the first 400 entries were read when valid entries are cut off by the read cap", () => {
    const parsed = parseManifest({ ...BASE, items: [...Array.from({ length: 250 }, () => 0), ...valid(200)] });
    expect(parsed.items).toHaveLength(150);
    const notes = parsed.skipped.map((entry) => entry.reason).filter((reason) => /read|More than/.test(reason));
    expect(notes).toEqual([`Only the first ${READ_LIMIT} items were read, the rest were ignored.`]);
  });

  it("says more than 200 when valid entries beyond the 200th are dropped", () => {
    const parsed = parseManifest({ ...BASE, items: valid(300) });
    expect(parsed.items).toHaveLength(ENTRIES_PER_KIND);
    expect(parsed.skipped.map((entry) => entry.reason)).toEqual(["More than 200 items, the rest were ignored."]);
  });
});
