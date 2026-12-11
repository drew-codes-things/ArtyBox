import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, type VRM } from "@pixiv/three-vrm";
import { beforeAll, describe, expect, it } from "vitest";
import { DESKTOP_ALLOWANCE, STANDARD_ALLOWANCE } from "../src/allowance";
import { loadAddonLibrary } from "../src/addons/loader";
import { modelFileProblem } from "../src/addons/modelguard";
import { vrmFileProblem } from "../src/vrmfile";
import { glbFile } from "./helpers/addon-files";
import { packTestGlb } from "./helpers/glb";

const PLACEHOLDER_SCRIPT = "../scripts/make-placeholder-vrm.mjs";
const HUNDRED_MB = 100 * 1024 * 1024;
const GLB_HEADER_BYTES = 12;
const CHUNK_HEADER_BYTES = 8;
const FLOAT = 5126;
const FLOAT_BYTES = 4;
const BUILD_TIMEOUT_MS = 60_000;

interface GltfModel {
  buffers: { byteLength: number }[];
  bufferViews: { buffer: number; byteOffset?: number; byteLength: number }[];
  accessors: { bufferView?: number; componentType: number; count: number; type: string }[];
}

function splitGlb(bytes: Uint8Array): { json: GltfModel; binary: Uint8Array } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jsonLength = view.getUint32(GLB_HEADER_BYTES, true);
  const jsonStart = GLB_HEADER_BYTES + CHUNK_HEADER_BYTES;
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(jsonStart, jsonStart + jsonLength))) as GltfModel;
  const binaryHeader = jsonStart + jsonLength;
  const binaryLength = view.getUint32(binaryHeader, true);
  const binaryStart = binaryHeader + CHUNK_HEADER_BYTES;
  return { json, binary: bytes.subarray(binaryStart, binaryStart + binaryLength) };
}

function enlargedPlaceholder(placeholder: Uint8Array, extraBytes: number): Uint8Array {
  const { json, binary } = splitGlb(placeholder);
  const enlarged = new Uint8Array(binary.length + extraBytes);
  enlarged.set(binary);
  json.bufferViews.push({ buffer: 0, byteOffset: binary.length, byteLength: extraBytes });
  json.accessors.push({ bufferView: json.bufferViews.length - 1, componentType: FLOAT, count: extraBytes / FLOAT_BYTES, type: "SCALAR" });
  json.buffers[0]!.byteLength = enlarged.length;
  return new Uint8Array(packTestGlb(json, enlarged));
}

function parseVrm(bytes: Uint8Array): Promise<VRM | undefined> {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Promise((resolve, reject) => loader.parse(copy, "", (gltf) => resolve(gltf.userData.vrm as VRM | undefined), reject));
}

let large: Uint8Array;

beforeAll(async () => {
  const module = (await import(PLACEHOLDER_SCRIPT)) as { buildPlaceholderVrm(): Uint8Array };
  large = enlargedPlaceholder(module.buildPlaceholderVrm(), HUNDRED_MB);
}, BUILD_TIMEOUT_MS);

describe("a large but valid character", () => {
  it("is over 100 MB, so it tests the larger allowance", () => {
    expect(large.length).toBeGreaterThan(HUNDRED_MB);
  });

  it("passes the model guard with the larger limits and the standard ones", () => {
    expect(modelFileProblem(large, DESKTOP_ALLOWANCE.model)).toBeNull();
    expect(modelFileProblem(large, STANDARD_ALLOWANCE.model)).toBeNull();
  });

  it("fits the desktop allowance and not the standard one", () => {
    expect(vrmFileProblem({ name: "large.vrm", size: large.length }, DESKTOP_ALLOWANCE.maxBytes)).toBeNull();
    expect(vrmFileProblem({ name: "large.vrm", size: large.length }, STANDARD_ALLOWANCE.maxBytes)).toMatch(/larger than 64 MB/);
  });

  it(
    "still loads as a VRM with its humanoid",
    async () => {
      const vrm = await parseVrm(large);
      expect(vrm?.humanoid.getNormalizedBoneNode("head")).toBeTruthy();
    },
    BUILD_TIMEOUT_MS,
  );
});

describe("add-ons on desktop", () => {
  it("refuse a 100 MB add-on character whatever the window allows its own characters", async () => {
    expect(DESKTOP_ALLOWANCE.maxBytes).toBeGreaterThan(HUNDRED_MB);
    const library = await loadAddonLibrary([glbFile("Avatars/large.vrm", HUNDRED_MB)]);
    expect(library.avatars).toEqual([]);
    expect(library.skipped.map((entry) => entry.reason).join(" ")).toMatch(/larger than 64 MB/);
  });
});
