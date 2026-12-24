import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRMAnimationLoaderPlugin, type VRMAnimation } from "@pixiv/three-vrm-animation";
import { parseManifest } from "../src/addons/manifest";
import { loadAddonLibrary } from "../src/addons/loader";
import type { AddonFile } from "../src/addons/files";
import { installPictureLoading, installProgressEvent } from "./helpers/addon-rig";
import { validateAgainstSchema } from "./helpers/json-schema";

beforeAll(installProgressEvent);
beforeAll(installPictureLoading);

const EXAMPLE_DIR = join(import.meta.dirname, "..", "examples", "addons");
const SCHEMA_PATH = join(import.meta.dirname, "..", "docs", "addon-manifest.schema.json");

function listFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const full = join(directory, name);
    return statSync(full).isDirectory() ? listFiles(full) : [full];
  });
}

function exampleFiles(): AddonFile[] {
  return listFiles(EXAMPLE_DIR).map((full) => {
    const bytes = readFileSync(full);
    return { path: relative(EXAMPLE_DIR, full).split("\\").join("/"), size: bytes.byteLength, blob: async () => new Blob([bytes as BlobPart]) };
  });
}

function parseGlb(bytes: Buffer): Promise<{ scene: { children: unknown[] }; userData: Record<string, unknown> }> {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMAnimationLoaderPlugin(parser));
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Promise((resolve, reject) => loader.parse(copy, "", (gltf) => resolve(gltf as never), reject));
}

describe("the shipped example add-on folder", () => {
  const schema = JSON.parse(readFileSync(SCHEMA_PATH, "utf8")) as Record<string, unknown>;
  const manifest = JSON.parse(readFileSync(join(EXAMPLE_DIR, "artybox-addons.json"), "utf8")) as unknown;

  it("validates against the published JSON schema", () => {
    expect(validateAgainstSchema(schema, manifest)).toEqual([]);
  });

  it("the schema rejects bad manifests", () => {
    expect(validateAgainstSchema(schema, { format: "artybox-addons", version: 3 })).not.toEqual([]);
    expect(validateAgainstSchema(schema, { format: "artybox-addons", version: 0 })).not.toEqual([]);
    expect(validateAgainstSchema(schema, { format: "artybox-addons", version: 1, avatars: [{ id: "BAD ID", name: "x", file: "a.vrm" }] })).not.toEqual([]);
    expect(validateAgainstSchema(schema, { format: "nope", version: 1 })).not.toEqual([]);
  });

  it("loads through the loader with nothing skipped", async () => {
    const library = await loadAddonLibrary(exampleFiles());
    expect(library.source).toBe("manifest");
    expect(library.skipped).toEqual([]);
    expect(library.items.length).toBeGreaterThan(0);
    expect(library.animations.length).toBeGreaterThan(0);
    expect(library.avatars).toEqual([]);
  });

  it("ships no avatar models", () => {
    const names = listFiles(EXAMPLE_DIR).map((full) => full.toLowerCase());
    expect(names.filter((name) => name.endsWith(".vrm"))).toEqual([]);
  });

  it("the example item parses as a model with geometry", async () => {
    const library = await loadAddonLibrary(exampleFiles());
    const item = library.items[0];
    const bytes = Buffer.from(await (await item.file.blob()).arrayBuffer());
    const gltf = await parseGlb(bytes);
    expect(gltf.scene.children.length).toBeGreaterThan(0);
  });

  it("the example animation parses as a VRM animation", async () => {
    const library = await loadAddonLibrary(exampleFiles());
    const bytes = Buffer.from(await (await library.animations[0].file.blob()).arrayBuffer());
    const gltf = await parseGlb(bytes);
    const animations = gltf.userData.vrmAnimations as VRMAnimation[];
    expect(animations).toHaveLength(1);
    expect(animations[0].duration).toBeGreaterThan(0);
    expect(animations[0].humanoidTracks.rotation.size).toBeGreaterThan(0);
  });
});

describe("the shipped wardrobe example manifest", () => {
  const schema = JSON.parse(readFileSync(SCHEMA_PATH, "utf8")) as Record<string, unknown>;
  const manifest = JSON.parse(readFileSync(join(EXAMPLE_DIR, "..", "wardrobe", "artybox-addons.json"), "utf8")) as Record<string, unknown>;

  it("validates against the published JSON schema", () => {
    expect(validateAgainstSchema(schema, manifest)).toEqual([]);
  });

  it("is version 2, names glTF nodes with Blender names and has a default outfit that exists", () => {
    const parsed = parseManifest(manifest);
    expect(parsed.skipped).toEqual([]);
    expect(parsed.version).toBe(2);
    const outfitIds = parsed.outfits.map((outfit) => outfit.id);
    expect(parsed.avatars[0].defaultOutfitId).not.toBeNull();
    expect(outfitIds).toContain(parsed.avatars[0].defaultOutfitId);
    expect(parsed.outfits.flatMap((outfit) => outfit.hideMeshes)).toContain("goth.skirt");
  });

  it("the schema accepts a default outfit and refuses one that is not an id", () => {
    const avatar = { id: "a", name: "A", file: "Avatars/a.vrm" };
    expect(validateAgainstSchema(schema, { format: "artybox-addons", version: 2, avatars: [{ ...avatar, defaultOutfit: "casual" }] })).toEqual([]);
    expect(validateAgainstSchema(schema, { format: "artybox-addons", version: 2, avatars: [{ ...avatar, defaultOutfit: "Not Id" }] })).not.toEqual([]);
  });
});
