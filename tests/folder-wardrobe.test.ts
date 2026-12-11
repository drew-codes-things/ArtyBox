import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRMLoaderPlugin } from "@pixiv/three-vrm";
import { beforeAll, describe, expect, it } from "vitest";
import { Avatar } from "../src/avatar";
import { chosenCharacter, folderOutfitRules } from "../src/characters";
import { fetchHostedVrm, parseCharacterList, characterPath, type CharacterList } from "../src/hosted";
import type { RoomConfig } from "../src/config";

const WARDROBE_ID = "0123456789abcdef";
const OTHER_ID = "fedcba9876543210";
const WARDROBE_FILE = "Wardrobe-compact.vrm";
const PLACEHOLDER_SCRIPT = "../scripts/make-placeholder-vrm.mjs";
const CONFIG: RoomConfig = { baseUrl: "", apiKey: "k", model: "arty", vrmUrl: "/v1/artybox/character" };

const WARDROBE_MANIFEST = {
  format: "artybox-addons",
  version: 2,
  avatars: [{ id: "wardrobe", name: "Wardrobe", file: WARDROBE_FILE, defaultOutfit: "sleeveless" }],
  outfits: [
    { id: "sleeveless", name: "Sleeveless", avatar: "wardrobe", hideMeshes: ["leftSleeve", "rightSleeve"] },
    { id: "bare", name: "Bare", avatar: "wardrobe", hideMeshes: ["Torso"] },
  ],
};

function listing(manifest: unknown, file: unknown = WARDROBE_FILE): CharacterList {
  return parseCharacterList({
    characters: [
      { id: WARDROBE_ID, name: "Wardrobe compact", size: 1000, file },
      { id: OTHER_ID, name: "Other", size: 1000, file: "Other.vrm" },
    ],
    skipped: [],
    manifest,
  });
}

function character(list: CharacterList, id: string) {
  return list.characters.find((entry) => entry.id === id)!;
}

let placeholder: Uint8Array;

beforeAll(async () => {
  const module = (await import(PLACEHOLDER_SCRIPT)) as { buildPlaceholderVrm(): Uint8Array };
  placeholder = module.buildPlaceholderVrm();
});

function parseGlb(url: string, bytes: Uint8Array): Promise<unknown> {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Promise((resolve, reject) => loader.parse(copy, url, resolve, reject));
}

describe("a server folder that holds a wardrobe manifest", () => {
  it("keeps the manifest and each character's own file name from the listing", () => {
    const list = listing(WARDROBE_MANIFEST);
    expect(list.manifest).toEqual(WARDROBE_MANIFEST);
    expect(character(list, WARDROBE_ID).file).toBe(WARDROBE_FILE);
  });

  it("drops a file name that is not one plain name in the folder", () => {
    for (const file of ["../x.vrm", "a/b.vrm", "C:\\x.vrm", "", 7, null]) {
      expect(character(listing(WARDROBE_MANIFEST, file), WARDROBE_ID).file).toBeNull();
    }
  });

  it("wears the default outfit of the character the manifest names", () => {
    const list = listing(WARDROBE_MANIFEST);
    const outfit = folderOutfitRules(list, character(list, WARDROBE_ID));
    expect(outfit.problem).toBeNull();
    expect(outfit.rules).toEqual({ showMeshes: [], hideMeshes: ["leftSleeve", "rightSleeve"], showMaterials: [], hideMaterials: [], matchNodeNames: true });
  });

  it("matches the file name ignoring case, like an add-on folder", () => {
    const list = listing({ ...WARDROBE_MANIFEST, avatars: [{ ...WARDROBE_MANIFEST.avatars[0], file: "wardrobe-COMPACT.vrm" }] });
    expect(folderOutfitRules(list, character(list, WARDROBE_ID)).rules?.hideMeshes).toEqual(["leftSleeve", "rightSleeve"]);
  });

  it("leaves a character the manifest does not name, or a folder with no manifest, showing everything", () => {
    const list = listing(WARDROBE_MANIFEST);
    expect(folderOutfitRules(list, character(list, OTHER_ID))).toEqual({ rules: null, problem: null });
    const bare = listing(null);
    expect(folderOutfitRules(bare, character(bare, WARDROBE_ID))).toEqual({ rules: null, problem: null });
  });

  it("checks the manifest with the add-on rules and says why it was not used", () => {
    const newer = listing({ ...WARDROBE_MANIFEST, version: 99 });
    expect(folderOutfitRules(newer, character(newer, WARDROBE_ID)).rules).toBeNull();
    expect(folderOutfitRules(newer, character(newer, WARDROBE_ID)).problem).toMatch(/newer than this ArtyBox/);
    const notManifest = listing({ format: "something-else", version: 1 });
    expect(folderOutfitRules(notManifest, character(notManifest, WARDROBE_ID)).problem).toMatch(/not an artybox-addons manifest/);
  });

  it("ignores a default outfit that is missing or needs an item the folder cannot hold", () => {
    const missing = listing({ ...WARDROBE_MANIFEST, avatars: [{ ...WARDROBE_MANIFEST.avatars[0], defaultOutfit: "gone" }] });
    expect(folderOutfitRules(missing, character(missing, WARDROBE_ID)).rules).toBeNull();
    expect(folderOutfitRules(missing, character(missing, WARDROBE_ID)).problem).toMatch(/gone/);
    const needsItem = listing({ ...WARDROBE_MANIFEST, outfits: [{ ...WARDROBE_MANIFEST.outfits[0], items: ["hat"] }] });
    expect(folderOutfitRules(needsItem, character(needsItem, WARDROBE_ID)).rules).toBeNull();
    expect(folderOutfitRules(needsItem, character(needsItem, WARDROBE_ID)).problem).toMatch(/hat/);
  });

  it("loads the folder character showing one outfit, not every outfit stacked", async () => {
    const list = listing(WARDROBE_MANIFEST);
    const chosen = chosenCharacter(list, 64 * 1024 * 1024, WARDROBE_ID)!;
    const { rules } = folderOutfitRules(list, chosen);
    const requested: string[] = [];
    const hosted = await fetchHostedVrm(
      CONFIG,
      async (url) => {
        requested.push(url);
        return { ok: true, status: 200, blob: async () => new Blob([new Uint8Array(placeholder)]) };
      },
      { path: characterPath(chosen.id), maxBytes: 64 * 1024 * 1024 },
    );
    expect(requested).toEqual([`/v1/artybox/characters/${WARDROBE_ID}`]);
    if (hosted.kind !== "file") throw new Error(`expected a file, got ${hosted.kind}`);
    const avatar = new Avatar({ reducedMotion: false });
    (avatar as unknown as { loader: { loadAsync(url: string): Promise<unknown> } }).loader.loadAsync = (url) => parseGlb(url, placeholder);
    expect(await avatar.loadFromFile(hosted.file, rules)).toBe(true);
    const scene = avatar.vrm!.scene as THREE.Object3D;
    expect(scene.getObjectByName("leftSleeve")!.visible).toBe(false);
    expect(scene.getObjectByName("rightSleeve")!.visible).toBe(false);
    expect(scene.getObjectByName("Torso")!.visible).toBe(true);
  });
});
