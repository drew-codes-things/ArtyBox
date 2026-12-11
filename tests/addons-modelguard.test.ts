import { describe, expect, it } from "vitest";
import { BLOCKED_URL, GLTF_MAX_BYTE_STRIDE, LARGE_MODEL_LIMITS, MAX_ANIMATION_CHANNELS, MAX_ANIMATION_SAMPLERS, MAX_EXPRESSION_BINDS, MAX_EXPRESSIONS, MAX_GEOMETRY_WORK, MAX_EXTRAS_BYTES, MAX_IMPLIED_BYTES, MAX_JSON_BYTES, MAX_MESH_NODES, MAX_NODE_DEPTH, MAX_NODES, MAX_PLACED_JOINTS, MAX_PLACED_PRIMITIVES, MAX_SPRING_COLLIDER_GROUPS, MAX_SPRING_COLLIDERS, MAX_SPRING_COLLISIONS, MAX_SPRING_JOINTS, MAX_TEXTURE_PIXELS, MAX_TEXTURE_SIDE, MAX_ZERO_FILLED_BYTES, STANDARD_MODEL_LIMITS, isAllowedModelUrl, modelFileProblem } from "../src/addons/modelguard";
import { MAX_PRIMITIVE_ATTRIBUTES, STANDARD_ARRAY_CAPS } from "../src/addons/modelschema";
import { packTestGlb, triangleJson } from "./helpers/glb";
import { base64Of, gifHeader, glbWithEmbeddedImage, jpegHeader, pngHeader, webpHeader } from "./helpers/images";

const OWN_BLOB = "blob:https://arty.example/1234";
const OWN = new Set([OWN_BLOB]);
const TWELVE_BYTES = new Uint8Array(12);

function problem(json: unknown, binary: Uint8Array = TWELVE_BYTES): string | null {
  return modelFileProblem(new Uint8Array(packTestGlb(json, binary)));
}

const PRIMITIVES_PER_TEST_MESH = 200;

function spreadOverMeshes(primitives: object[]): { meshes: object[]; nodes: object[]; scenes: object[] } {
  const meshes: object[] = [];
  for (let start = 0; start < primitives.length; start += PRIMITIVES_PER_TEST_MESH) meshes.push({ primitives: primitives.slice(start, start + PRIMITIVES_PER_TEST_MESH) });
  const nodes = meshes.map((_, mesh) => ({ mesh }));
  return { meshes, nodes, scenes: [{ nodes: nodes.map((_, node) => node) }] };
}

describe("which urls a model may load", () => {
  it("allows blob urls, which the loader makes for embedded textures, and data uris", () => {
    expect(isAllowedModelUrl(OWN_BLOB, OWN)).toBe(true);
    expect(isAllowedModelUrl("blob:https://arty.example/texture-made-by-the-loader", OWN)).toBe(true);
    expect(isAllowedModelUrl("data:application/octet-stream;base64,AAAA", OWN)).toBe(true);
  });

  it("refuses http, https, protocol relative, relative, same host and file urls", () => {
    for (const url of ["http://127.0.0.1:1/beacon.bin", "https://arty.example/v1/chat/completions", "//evil.example/x.bin", "tex.png", "file:///etc/passwd", "ftp://x/y"]) {
      expect(isAllowedModelUrl(url, OWN)).toBe(false);
    }
    expect(BLOCKED_URL.startsWith("data:")).toBe(true);
  });

  it("allows the hosted model address that was asked for", () => {
    expect(isAllowedModelUrl("https://arty.example/artybox/avatar.vrm", new Set(["https://arty.example/artybox/avatar.vrm"]))).toBe(true);
  });
});

describe("what a model file may declare", () => {
  it("accepts a normal small model", () => {
    expect(problem(triangleJson())).toBeNull();
  });

  it("refuses a file that is not a glb", () => {
    expect(modelFileProblem(new Uint8Array([1, 2, 3]))).toMatch(/not a glTF binary/);
  });

  it("refuses a header that claims more bytes than the file holds", () => {
    const bytes = new Uint8Array(packTestGlb(triangleJson(), TWELVE_BYTES));
    new DataView(bytes.buffer).setUint32(12, 0xfffffff0, true);
    expect(modelFileProblem(bytes)).toMatch(/chunk/);
  });

  it("refuses an accessor without a buffer view that would allocate far more than the file", () => {
    const json = triangleJson({ accessors: [{ componentType: 5126, count: 100_000_000, type: "VEC3" }] });
    expect(problem(json)).toMatch(/accessor 0/);
  });

  it("refuses an accessor that reads past its buffer view", () => {
    const json = triangleJson({ accessors: [{ bufferView: 0, componentType: 5126, count: 50, type: "VEC3" }] });
    expect(problem(json)).toMatch(/accessor 0/);
  });

  it("refuses a buffer or buffer view larger than the binary chunk", () => {
    expect(problem(triangleJson({ buffers: [{ byteLength: 1_000_000 }] }))).toMatch(/buffer 0/);
    expect(problem(triangleJson({ bufferViews: [{ buffer: 0, byteLength: 1_000_000 }] }))).toMatch(/buffer view 0/);
  });

  it("refuses a texture image with huge dimensions", () => {
    const png = new Uint8Array(33);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const view = new DataView(png.buffer);
    view.setUint32(8, 13);
    png.set([0x49, 0x48, 0x44, 0x52], 12);
    view.setUint32(16, 60000);
    view.setUint32(20, 60000);
    const binary = new Uint8Array(12 + png.length);
    binary.set(png, 12);
    const json = triangleJson({
      bufferViews: [
        { buffer: 0, byteLength: 12 },
        { buffer: 0, byteOffset: 12, byteLength: png.length },
      ],
      buffers: [{ byteLength: binary.length }],
      images: [{ bufferView: 1, mimeType: "image/png" }],
    });
    expect(problem(json, binary)).toMatch(/image 0/);
  });
});

const HUGE = 20000;
const IMAGE_PROBLEM = /image 0/;

describe("textures the guard cannot measure are refused", () => {
  it("accepts a small PNG and a small JPEG in the binary chunk", () => {
    expect(modelFileProblem(glbWithEmbeddedImage(pngHeader(512, 512), "image/png"))).toBeNull();
    expect(modelFileProblem(glbWithEmbeddedImage(jpegHeader(512, 512), "image/jpeg"))).toBeNull();
  });

  it("refuses a huge PNG in the binary chunk", () => {
    expect(modelFileProblem(glbWithEmbeddedImage(pngHeader(HUGE, HUGE), "image/png"))).toMatch(IMAGE_PROBLEM);
  });

  it("refuses an image named by a data uri, whatever its size", () => {
    const huge = packTestGlb(triangleJson({ images: [{ uri: `data:image/png;base64,${base64Of(pngHeader(HUGE, HUGE))}` }], textures: [{ source: 0 }] }), new Uint8Array(12));
    const small = packTestGlb(triangleJson({ images: [{ uri: `data:image/png;base64,${base64Of(pngHeader(8, 8))}` }], textures: [{ source: 0 }] }), new Uint8Array(12));
    expect(modelFileProblem(new Uint8Array(huge))).toMatch(IMAGE_PROBLEM);
    expect(modelFileProblem(new Uint8Array(small))).toMatch(IMAGE_PROBLEM);
  });

  it("refuses a second buffer stored as a data uri, even one that holds an image", () => {
    const png = pngHeader(HUGE, HUGE);
    const glb = packTestGlb(
      triangleJson({
        buffers: [{ byteLength: 12 }, { byteLength: png.length, uri: `data:application/octet-stream;base64,${base64Of(png)}` }],
        bufferViews: [{ buffer: 0, byteLength: 12 }, { buffer: 1, byteLength: png.length }],
        images: [{ bufferView: 1, mimeType: "image/png" }],
        textures: [{ source: 0 }],
      }),
      new Uint8Array(12),
    );
    expect(modelFileProblem(new Uint8Array(glb))).toMatch(/buffers list holds 2 entries, more than the 1 allowed/);
  });

  it("measures a JPEG that has fill bytes or restart markers before its frame header", () => {
    expect(modelFileProblem(glbWithEmbeddedImage(jpegHeader(HUGE, HUGE, [0xff]), "image/jpeg"))).toMatch(IMAGE_PROBLEM);
    expect(modelFileProblem(glbWithEmbeddedImage(jpegHeader(HUGE, HUGE, [0xff, 0xff, 0xff]), "image/jpeg"))).toMatch(IMAGE_PROBLEM);
    expect(modelFileProblem(glbWithEmbeddedImage(jpegHeader(HUGE, HUGE, [0xff, 0x01]), "image/jpeg"))).toMatch(IMAGE_PROBLEM);
    expect(modelFileProblem(glbWithEmbeddedImage(jpegHeader(256, 256, [0xff, 0xff]), "image/jpeg"))).toBeNull();
  });

  it("refuses a JPEG with no frame header", () => {
    expect(modelFileProblem(glbWithEmbeddedImage(new Uint8Array([0xff, 0xd8, 0xff, 0xd9, 0, 0, 0, 0, 0, 0, 0, 0]), "image/jpeg"))).toMatch(IMAGE_PROBLEM);
  });

  it("refuses a GIF or WebP, even when labelled as a PNG", () => {
    expect(modelFileProblem(glbWithEmbeddedImage(gifHeader(HUGE, HUGE), "image/png"))).toMatch(IMAGE_PROBLEM);
    expect(modelFileProblem(glbWithEmbeddedImage(gifHeader(8, 8), "image/gif"))).toMatch(IMAGE_PROBLEM);
    expect(modelFileProblem(glbWithEmbeddedImage(webpHeader(16000, 16000), "image/png"))).toMatch(IMAGE_PROBLEM);
  });

  it("refuses an image with no source at all", () => {
    expect(problem(triangleJson({ images: [{ mimeType: "image/png" }], textures: [{ source: 0 }] }))).toMatch(IMAGE_PROBLEM);
  });

  it("refuses an image whose buffer view does not exist or lies outside the file", () => {
    expect(problem(triangleJson({ images: [{ bufferView: 9 }] }))).toMatch(IMAGE_PROBLEM);
    expect(problem(triangleJson({ images: [{ bufferView: 0 }] }))).toMatch(IMAGE_PROBLEM);
  });
});

describe("how many meshes a model may place", () => {
  function glbWithMeshNodes(count: number): Uint8Array {
    const nodes = Array.from({ length: count }, () => ({ mesh: 0 }));
    return new Uint8Array(packTestGlb(triangleJson({ nodes, scenes: [{ nodes: nodes.map((_node, index) => index) }] }), TWELVE_BYTES));
  }

  it("accepts a model at the limit", () => {
    expect(modelFileProblem(glbWithMeshNodes(MAX_MESH_NODES))).toBeNull();
  });

  it("refuses one mesh node more than the limit, however small the file is", () => {
    const bytes = glbWithMeshNodes(MAX_MESH_NODES + 1);
    expect(bytes.length).toBeLessThan(200_000);
    expect(modelFileProblem(bytes)).toMatch(/mesh nodes/);
  });

  it("lets the larger limits place more mesh nodes, but not without bound", () => {
    expect(modelFileProblem(glbWithMeshNodes(MAX_MESH_NODES + 1), LARGE_MODEL_LIMITS)).toBeNull();
    expect(modelFileProblem(glbWithMeshNodes(LARGE_MODEL_LIMITS.maxMeshNodes + 1), LARGE_MODEL_LIMITS)).toMatch(/mesh nodes/);
  });

  it("does not count nodes that only hold other nodes", () => {
    const nodes = [{ children: [1, 2] }, { mesh: 0 }, { mesh: 0 }];
    expect(problem(triangleJson({ nodes }))).toBeNull();
  });
});

describe("malformed glTF JSON gets the guard's own wording", () => {
  const problemFor = (json: Record<string, unknown>): string | null => modelFileProblem(new Uint8Array(packTestGlb(json, new Uint8Array(12))));

  it("refuses lists that are not arrays and entries that are not objects without throwing", () => {
    expect(problemFor(triangleJson({ nodes: 5 }))).toBe("The model's nodes list is malformed.");
    expect(problemFor(triangleJson({ nodes: [null] }))).toBe("The model's nodes list is malformed.");
    expect(problemFor(triangleJson({ images: {} }))).toBe("The model's images list is malformed.");
    expect(problemFor(triangleJson({ images: [null] }))).toBe("The model's images list is malformed.");
    expect(problemFor(triangleJson({ buffers: "x" }))).toBe("The model's buffers list is malformed.");
    expect(problemFor(triangleJson({ accessors: [3] }))).toBe("The model's accessors list is malformed.");
  });

  it("still accepts a well formed model", () => {
    expect(problemFor(triangleJson())).toBeNull();
  });
});

describe("the chunk layout of a glb", () => {
  const JSON_TYPE = 0x4e4f534a;
  const BIN_TYPE = 0x004e4942;
  const ALIGN = 4;

  function chunk(type: number, content: Uint8Array, fill = 0): Uint8Array {
    const length = Math.ceil(content.length / ALIGN) * ALIGN;
    const out = new Uint8Array(8 + length).fill(fill);
    const view = new DataView(out.buffer);
    view.setUint32(0, length, true);
    view.setUint32(4, type, true);
    out.set(content, 8);
    return out;
  }

  function glb(parts: Uint8Array[], declaredExtra = 0, trailing = 0): Uint8Array {
    const body = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(12 + body + trailing);
    const view = new DataView(out.buffer);
    view.setUint32(0, 0x46546c67, true);
    view.setUint32(4, 2, true);
    view.setUint32(8, 12 + body + declaredExtra, true);
    let offset = 12;
    for (const part of parts) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  }

  const jsonChunk = (json: unknown): Uint8Array => chunk(JSON_TYPE, new TextEncoder().encode(JSON.stringify(json)), 0x20);
  const binChunk = (): Uint8Array => chunk(BIN_TYPE, new Uint8Array(12));
  const hostile = (): Uint8Array => jsonChunk(triangleJson({ nodes: Array.from({ length: MAX_MESH_NODES + 5 }, () => ({ mesh: 0 })) }));

  it("accepts one JSON chunk then one binary chunk, and a JSON chunk alone", () => {
    expect(modelFileProblem(glb([jsonChunk(triangleJson()), binChunk()]))).toBeNull();
    expect(modelFileProblem(glb([jsonChunk({ asset: { version: "2.0" } })]))).toBeNull();
  });

  it("refuses a second JSON chunk, whichever one a loader would keep", () => {
    expect(modelFileProblem(glb([jsonChunk(triangleJson()), binChunk(), hostile()]))).toMatch(/more chunks/);
    expect(modelFileProblem(glb([jsonChunk(triangleJson()), hostile()]))).toMatch(/only chunk allowed/);
  });

  it("refuses a binary chunk before the JSON chunk", () => {
    expect(modelFileProblem(glb([binChunk(), jsonChunk(triangleJson())]))).toMatch(/first chunk/);
  });

  it("refuses two binary chunks", () => {
    expect(modelFileProblem(glb([jsonChunk(triangleJson()), binChunk(), binChunk()]))).toMatch(/more chunks/);
  });

  it("refuses an unknown chunk type", () => {
    expect(modelFileProblem(glb([jsonChunk(triangleJson()), chunk(0x12345678, new Uint8Array(4))]))).toMatch(/only chunk allowed/);
  });

  it("refuses trailing bytes and a header length that does not match", () => {
    expect(modelFileProblem(glb([jsonChunk(triangleJson()), binChunk()], 0, 4))).toMatch(/header does not match/);
    expect(modelFileProblem(glb([jsonChunk(triangleJson()), binChunk()], 8))).toMatch(/header does not match/);
    expect(modelFileProblem(glb([jsonChunk(triangleJson()), binChunk()], -4))).toMatch(/header does not match/);
  });

  it("refuses a chunk that is not 4-byte aligned and a half chunk header at the end", () => {
    const crooked = binChunk();
    new DataView(crooked.buffer).setUint32(0, 10, true);
    expect(modelFileProblem(glb([jsonChunk(triangleJson()), crooked]))).toMatch(/4-byte aligned/);
    expect(modelFileProblem(glb([jsonChunk(triangleJson()), new Uint8Array(4)]))).toMatch(/middle of a chunk header/);
  });

  it("calls a JSON chunk that is null or a plain value malformed", () => {
    for (const value of [null, 5, "text", true]) {
      expect(modelFileProblem(glb([jsonChunk(value)]))).toBe("The model's JSON is malformed.");
    }
  });
});

describe("real model files still pass", () => {
  it("accepts the example VRMA, the example item and the placeholder VRM", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const examples = join(import.meta.dirname, "..", "examples", "addons");
    for (const file of ["Animations/wave.vrma", "Items/top-hat.glb"]) {
      expect(modelFileProblem(new Uint8Array(readFileSync(join(examples, file))))).toBeNull();
    }
    const placeholderScript = "../scripts/make-placeholder-vrm.mjs";
    const module = (await import(placeholderScript)) as { buildPlaceholderVrm(): Uint8Array };
    expect(modelFileProblem(module.buildPlaceholderVrm())).toBeNull();
  });
});

describe("the standard and larger model limits", () => {
  it("keep the standard limits as the default", () => {
    expect(STANDARD_MODEL_LIMITS).toEqual({ maxMeshNodes: MAX_MESH_NODES, maxZeroFilledBytes: MAX_ZERO_FILLED_BYTES, maxImpliedBytes: MAX_IMPLIED_BYTES, maxGeometryWork: MAX_GEOMETRY_WORK, maxPlacedPrimitives: MAX_PLACED_PRIMITIVES, maxNodes: MAX_NODES, maxNodeDepth: MAX_NODE_DEPTH, maxPlacedJoints: MAX_PLACED_JOINTS, maxTexturePixels: MAX_TEXTURE_PIXELS, maxAnimationChannels: MAX_ANIMATION_CHANNELS, maxAnimationSamplers: MAX_ANIMATION_SAMPLERS, maxSpringJoints: MAX_SPRING_JOINTS, maxSpringColliders: MAX_SPRING_COLLIDERS, maxSpringColliderGroups: MAX_SPRING_COLLIDER_GROUPS, maxSpringCollisions: MAX_SPRING_COLLISIONS, maxExpressions: MAX_EXPRESSIONS, maxExpressionBinds: MAX_EXPRESSION_BINDS, arrayCaps: STANDARD_ARRAY_CAPS, maxJsonBytes: MAX_JSON_BYTES, maxExtrasBytes: MAX_EXTRAS_BYTES, maxTextureSide: MAX_TEXTURE_SIDE });
  });

  it("scale the counts for larger characters and keep the texture side a graphics card can draw", () => {
    expect(LARGE_MODEL_LIMITS.maxMeshNodes).toBe(4 * MAX_MESH_NODES);
    expect(LARGE_MODEL_LIMITS.maxZeroFilledBytes).toBe(4 * MAX_ZERO_FILLED_BYTES);
    expect(LARGE_MODEL_LIMITS.maxImpliedBytes).toBe(4 * MAX_IMPLIED_BYTES);
    expect(LARGE_MODEL_LIMITS.maxGeometryWork).toBe(4 * MAX_GEOMETRY_WORK);
    expect(LARGE_MODEL_LIMITS.maxPlacedPrimitives).toBe(4 * MAX_PLACED_PRIMITIVES);
    expect(LARGE_MODEL_LIMITS.maxNodes).toBe(4 * MAX_NODES);
    expect(LARGE_MODEL_LIMITS.maxPlacedJoints).toBe(4 * MAX_PLACED_JOINTS);
    expect(LARGE_MODEL_LIMITS.maxNodeDepth).toBe(MAX_NODE_DEPTH);
    expect(LARGE_MODEL_LIMITS.maxTexturePixels).toBe(4 * MAX_TEXTURE_PIXELS);
    expect(LARGE_MODEL_LIMITS.maxAnimationChannels).toBe(4 * MAX_ANIMATION_CHANNELS);
    expect(LARGE_MODEL_LIMITS.arrayCaps.accessors).toBe(4 * STANDARD_ARRAY_CAPS.accessors!);
    expect(LARGE_MODEL_LIMITS.arrayCaps.joints).toBe(STANDARD_ARRAY_CAPS.joints);
    expect(LARGE_MODEL_LIMITS.maxSpringJoints).toBe(MAX_SPRING_JOINTS);
    expect(LARGE_MODEL_LIMITS.maxTextureSide).toBe(MAX_TEXTURE_SIDE);
  });

  it("cannot be changed at run time", () => {
    expect(Object.isFrozen(STANDARD_MODEL_LIMITS)).toBe(true);
    expect(Object.isFrozen(LARGE_MODEL_LIMITS)).toBe(true);
  });

  it("let the larger limits allow more zero filled data", () => {
    const accessors = [{ componentType: 5126, count: MAX_ZERO_FILLED_BYTES / 4 + 1, type: "SCALAR" }];
    expect(problem(triangleJson({ accessors }))).toMatch(/no data behind it/);
    expect(modelFileProblem(new Uint8Array(packTestGlb(triangleJson({ accessors }), TWELVE_BYTES)), LARGE_MODEL_LIMITS)).toBeNull();
  });
});

describe("sparse morph targets, as UniVRM writes them", () => {
  const FLOAT = 5126;
  const UNSIGNED_INT = 5125;
  const VEC3_BYTES = 12;
  const INDEX_BYTES = 4;

  interface SparseShape {
    targetCount?: number;
    sparseCount?: number;
    indexType?: number;
    indicesLength?: number;
    valuesLength?: number;
    indicesView?: number;
    targets?: number;
  }

  function sparseMorphModel(vertices: number, shape: SparseShape = {}): Uint8Array {
    const positionBytes = vertices * VEC3_BYTES;
    const indicesLength = shape.indicesLength ?? INDEX_BYTES;
    const valuesLength = shape.valuesLength ?? VEC3_BYTES;
    const targets = shape.targets ?? 1;
    const morph = {
      componentType: FLOAT,
      count: shape.targetCount ?? vertices,
      type: "VEC3",
      sparse: {
        count: shape.sparseCount ?? 1,
        indices: { bufferView: shape.indicesView ?? 1, componentType: shape.indexType ?? UNSIGNED_INT },
        values: { bufferView: 2 },
      },
    };
    const json = {
      asset: { version: "2.0" },
      accessors: [{ bufferView: 0, componentType: FLOAT, count: vertices, type: "VEC3", min: [0, 0, 0], max: [1, 1, 1] }, ...Array.from({ length: targets }, () => morph)],
      bufferViews: [
        { buffer: 0, byteLength: positionBytes },
        { buffer: 0, byteOffset: positionBytes, byteLength: indicesLength },
        { buffer: 0, byteOffset: positionBytes + indicesLength, byteLength: valuesLength },
      ],
      buffers: [{ byteLength: positionBytes + indicesLength + valuesLength }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, targets: Array.from({ length: targets }, (_, index) => ({ POSITION: index + 1 })) }] }],
      nodes: [{ mesh: 0 }],
      scenes: [{ nodes: [0] }],
      scene: 0,
    };
    return new Uint8Array(packTestGlb(json, new Uint8Array(positionBytes + indicesLength + valuesLength)));
  }

  it("accepts a morph target with no buffer view on meshes of 87,382 and 300,000 vertices", () => {
    expect(modelFileProblem(sparseMorphModel(87_382))).toBeNull();
    expect(modelFileProblem(sparseMorphModel(300_000))).toBeNull();
  });

  it("refuses a forged morph target that claims far more entries than its mesh has vertices", () => {
    expect(modelFileProblem(sparseMorphModel(1000, { targetCount: 50_000_000 }))).toMatch(/accessor 1 .*more than the 1000 vertices/);
    expect(modelFileProblem(sparseMorphModel(1000, { targetCount: 50_000_000 }), LARGE_MODEL_LIMITS)).toMatch(/accessor 1/);
  });

  it("refuses sparse indices or values that reach past their buffer view", () => {
    expect(modelFileProblem(sparseMorphModel(1000, { indicesLength: 2 }))).toMatch(/accessor 1 .*sparse indices/);
    expect(modelFileProblem(sparseMorphModel(1000, { valuesLength: 8 }))).toMatch(/accessor 1 .*sparse values/);
    expect(modelFileProblem(sparseMorphModel(1000, { sparseCount: 3 }))).toMatch(/accessor 1 .*sparse/);
  });

  it("refuses sparse data whose index type, count or buffer view is wrong", () => {
    expect(modelFileProblem(sparseMorphModel(1000, { indexType: FLOAT }))).toMatch(/accessor 1 .*index type/);
    expect(modelFileProblem(sparseMorphModel(1000, { sparseCount: 0 }))).toMatch(/accessor 1 .*sparse count/);
    expect(modelFileProblem(sparseMorphModel(1000, { targetCount: 1, sparseCount: 2, indicesLength: 8, valuesLength: 24 }))).toMatch(/accessor 1 .*sparse count/);
    expect(modelFileProblem(sparseMorphModel(1000, { indicesView: 9 }))).toMatch(/accessor 1 .*sparse indices/);
  });

  it("refuses a small file whose many morph targets would imply far more data than it holds, on desktop too", () => {
    const flood = sparseMorphModel(1000, { targets: 500 });
    expect(modelFileProblem(flood)).toMatch(/no data behind it/);
    expect(modelFileProblem(flood, LARGE_MODEL_LIMITS)).toMatch(/no data behind it/);
  });

  it("still caps an accessor with no buffer view that no mesh uses", () => {
    const json = triangleJson({
      accessors: [
        { bufferView: 0, componentType: 5126, count: 1, type: "VEC3", min: [0, 0, 0], max: [0, 0, 0] },
        { componentType: 5126, count: 87_382, type: "VEC3" },
      ],
    });
    expect(problem(json)).toMatch(/accessor 1 would allocate 1048584 bytes with no data behind it/);
  });
});

describe("data and vertices that many primitives share", () => {
  const MIB = 1024 * 1024;

  function sharedPositionModel(vertices: number, primitives: number, padBytes: number, extraAccessors: object[] = []): Uint8Array {
    const binary = new Uint8Array(Math.max(12, padBytes));
    binary.set(new Uint8Array(new Uint32Array([0, 1, 2]).buffer), 0);
    const accessors: object[] = [{ componentType: 5126, count: vertices, type: "VEC3", min: [0, 0, 0], max: [0, 0, 0] }];
    const shared: object[] = [];
    for (let primitive = 0; primitive < primitives; primitive += 1) {
      accessors.push({ bufferView: 0, componentType: 5125, count: 3, type: "SCALAR" });
      shared.push({ attributes: { POSITION: 0 }, indices: primitive + 1 });
    }
    accessors.push(...extraAccessors);
    const json = {
      asset: { version: "2.0" },
      buffers: [{ byteLength: binary.length }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 12 }],
      accessors,
      meshes: [{ primitives: shared }],
      nodes: [{ mesh: 0 }],
      scenes: [{ nodes: [0] }],
      scene: 0,
    };
    return new Uint8Array(packTestGlb(json, binary));
  }

  it("charges a data-less list once for every primitive that uses it", () => {
    const once = sharedPositionModel(87_381, 1, 12);
    expect(modelFileProblem(once)).toBeNull();
    const shared = sharedPositionModel(87_381, 250, MIB);
    expect(modelFileProblem(shared)).toMatch(/accessor 0 .*no data behind it.*every primitive/);
    expect(modelFileProblem(shared, LARGE_MODEL_LIMITS)).toMatch(/accessor 0 .*no data behind it/);
  });

  it("caps the numbers all primitives make the loader process, even when the data is real", () => {
    const perPrimitive = 100_000;
    const primitives = Math.floor(MAX_GEOMETRY_WORK / (perPrimitive * 3)) + 1;
    const json = triangleJson({
      accessors: [
        { bufferView: 0, componentType: 5126, count: perPrimitive, type: "VEC3", min: [0, 0, 0], max: [0, 0, 0] },
      ],
      bufferViews: [{ buffer: 0, byteLength: perPrimitive * 12 }],
      buffers: [{ byteLength: perPrimitive * 12 }],
      meshes: [{ primitives: Array.from({ length: primitives }, () => ({ attributes: { POSITION: 0 } })) }],
    });
    const bytes = new Uint8Array(packTestGlb(json, new Uint8Array(perPrimitive * 12)));
    expect(modelFileProblem(bytes)).toMatch(/numbers to process/);
    expect(modelFileProblem(bytes, LARGE_MODEL_LIMITS)).toBeNull();
  });

  it("refuses an unused data-less accessor just over 1 MiB even in a file whose budget would allow it", () => {
    const justOver = { componentType: 5126, count: MAX_ZERO_FILLED_BYTES / 4 + 1, type: "SCALAR" };
    expect(modelFileProblem(sharedPositionModel(3, 1, 4 * MIB, [justOver]))).toMatch(/accessor 2 would allocate 1048580 bytes with no data behind it\.$/);
  });

  it("requires sparse byte offsets to be whole, not negative and aligned to the component size", () => {
    const withOffsets = (indicesOffset: unknown, valuesOffset: unknown = 0) => {
      const json = {
        asset: { version: "2.0" },
        buffers: [{ byteLength: 64 }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 64 }],
        accessors: [{ componentType: 5126, count: 3, type: "VEC3", sparse: { count: 1, indices: { bufferView: 0, byteOffset: indicesOffset, componentType: 5125 }, values: { bufferView: 0, byteOffset: valuesOffset } } }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        nodes: [{ mesh: 0 }],
      };
      return modelFileProblem(new Uint8Array(packTestGlb(json, new Uint8Array(64))));
    };
    expect(withOffsets(0, 16)).toBeNull();
    for (const bad of [-1_000_000, 1.5, 2, {}, "4"]) expect(withOffsets(bad)).toMatch(/accessor 0 .*sparse indices.*(byte offset|byteOffset)/);
    expect(withOffsets(0, 6)).toMatch(/accessor 0 .*sparse values.*byte offset/);
  });
});


describe("index values and the work of loading meshes", () => {
  const FLOAT = 5126;
  const UNSIGNED_BYTE = 5121;
  const UNSIGNED_SHORT = 5123;
  const UNSIGNED_INT = 5125;
  const VEC3_BYTES = 12;

  function glbOf(json: Record<string, unknown>, binary: Uint8Array): Uint8Array {
    return new Uint8Array(packTestGlb({ asset: { version: "2.0" }, buffers: [{ byteLength: binary.length }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], scene: 0, ...json }, binary));
  }

  function positionAccessor(vertices: number, bufferView = 0): object {
    return { bufferView, componentType: FLOAT, count: vertices, type: "VEC3", min: [0, 0, 0], max: [1, 1, 1] };
  }

  function indexedTriangle(indices: number[], override: { at: number; value: number } | null = null, vertices = 4): Uint8Array {
    const positionBytes = vertices * VEC3_BYTES;
    const indexBytes = indices.length * 4;
    const binary = new Uint8Array(positionBytes + indexBytes + 8);
    const view = new DataView(binary.buffer);
    indices.forEach((value, position) => view.setUint32(positionBytes + position * 4, value, true));
    if (override) {
      view.setUint32(positionBytes + indexBytes, override.at, true);
      view.setUint32(positionBytes + indexBytes + 4, override.value, true);
    }
    const sparse = override ? { sparse: { count: 1, indices: { bufferView: 2, componentType: UNSIGNED_INT }, values: { bufferView: 3 } } } : {};
    return glbOf(
      {
        bufferViews: [
          { buffer: 0, byteOffset: 0, byteLength: positionBytes },
          { buffer: 0, byteOffset: positionBytes, byteLength: indexBytes },
          { buffer: 0, byteOffset: positionBytes + indexBytes, byteLength: 4 },
          { buffer: 0, byteOffset: positionBytes + indexBytes + 4, byteLength: 4 },
        ],
        accessors: [positionAccessor(vertices), { bufferView: 1, componentType: UNSIGNED_INT, count: indices.length, type: "SCALAR", ...sparse }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
      },
      binary,
    );
  }

  function sharedIndexList(indexCount: number, primitives: number, datalessIndices: boolean): Uint8Array {
    const positionBytes = 4 * VEC3_BYTES;
    const indexBytes = datalessIndices ? 4 : Math.ceil((indexCount * 2) / 4) * 4;
    const binary = new Uint8Array(positionBytes + indexBytes);
    if (!datalessIndices) new Uint16Array(binary.buffer, positionBytes, indexCount).forEach((_, position, list) => (list[position] = position % 3));
    const indexAccessor = datalessIndices ? { componentType: UNSIGNED_BYTE, count: indexCount, type: "SCALAR" } : { bufferView: 1, componentType: UNSIGNED_SHORT, count: indexCount, type: "SCALAR" };
    return glbOf(
      {
        bufferViews: [
          { buffer: 0, byteOffset: 0, byteLength: positionBytes },
          { buffer: 0, byteOffset: positionBytes, byteLength: indexBytes },
        ],
        accessors: [indexAccessor, ...Array.from({ length: primitives }, () => positionAccessor(4))],
        ...spreadOverMeshes(Array.from({ length: primitives }, (_, position) => ({ attributes: { POSITION: position + 1 }, indices: 0 }))),
      },
      binary,
    );
  }

  function sameAccessorManyTimes(vertices: number, extraAttributes: number, morphTargets: number): Uint8Array {
    const positionBytes = vertices * VEC3_BYTES;
    const binary = new Uint8Array(positionBytes);
    const attributes: Record<string, number> = { POSITION: 0 };
    for (let extra = 0; extra < extraAttributes; extra += 1) attributes[`_EXTRA${extra}`] = 0;
    const targets = Array.from({ length: morphTargets }, () => ({ POSITION: 0 }));
    return glbOf(
      {
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positionBytes }],
        accessors: [positionAccessor(vertices)],
        meshes: [{ primitives: [{ attributes, ...(morphTargets > 0 ? { targets } : {}) }] }],
      },
      binary,
    );
  }

  function tinyPrimitives(primitives: number, extra: Record<string, unknown> = {}): Uint8Array {
    const binary = new Uint8Array(3 * VEC3_BYTES);
    return glbOf(
      {
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: binary.length }],
        accessors: [positionAccessor(3)],
        meshes: [{ primitives: Array.from({ length: primitives }, () => ({ attributes: { POSITION: 0 } })) }],
        ...extra,
      },
      binary,
    );
  }

  it("refuses an index value past the vertices of its primitive, which would freeze the trimming step", () => {
    expect(modelFileProblem(indexedTriangle([0, 1, 1e9]))).toMatch(/accessor 1 holds index 1000000000, past the 4 vertices of its primitive/);
    expect(modelFileProblem(indexedTriangle([0, 1, 1e9]), LARGE_MODEL_LIMITS)).toMatch(/accessor 1 holds index/);
    expect(modelFileProblem(indexedTriangle([0, 1, 4]))).toMatch(/accessor 1 holds index 4/);
    expect(modelFileProblem(indexedTriangle([0, 1, 3]))).toBeNull();
  });

  it("stops reading an index list at the first value past the vertices", () => {
    expect(modelFileProblem(indexedTriangle([0, 5, 1000]))).toMatch(/accessor 1 holds index 5, past the 4 vertices/);
  });

  it("checks the work budget before it reads any index list", () => {
    const vertices = 65_536;
    const positionBytes = vertices * VEC3_BYTES;
    const binary = new Uint8Array(positionBytes + 12);
    new DataView(binary.buffer).setUint32(positionBytes + 8, 99_999, true);
    const withTargets = (morphTargets: number) => {
      const targets = Array.from({ length: morphTargets }, () => ({ POSITION: 0 }));
      return glbOf(
        {
          bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positionBytes }, { buffer: 0, byteOffset: positionBytes, byteLength: 12 }],
          accessors: [positionAccessor(vertices), { bufferView: 1, componentType: UNSIGNED_INT, count: 3, type: "SCALAR" }],
          meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, ...(morphTargets > 0 ? { targets } : {}) }] }],
        },
        binary,
      );
    };
    expect(modelFileProblem(withTargets(0))).toMatch(/accessor 1 holds index 99999/);
    expect(modelFileProblem(withTargets(300))).toMatch(/numbers to process/);
  });

  it("refuses a sparse override that puts an index past the vertices", () => {
    expect(modelFileProblem(indexedTriangle([0, 1, 2], { at: 2, value: 1e9 }))).toMatch(/accessor 1 holds index 1000000000/);
    expect(modelFileProblem(indexedTriangle([0, 1, 2], { at: 2, value: 3 }))).toBeNull();
  });

  it("refuses index lists it cannot read", () => {
    const json = (index: object) =>
      glbOf(
        {
          bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 48 }, { buffer: 0, byteOffset: 48, byteLength: 12, byteStride: 8 }],
          accessors: [positionAccessor(4), { bufferView: 1, count: 1, type: "SCALAR", ...index }],
          meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
        },
        new Uint8Array(60),
      );
    expect(modelFileProblem(json({ componentType: UNSIGNED_INT }))).toMatch(/accessor 1 holds indices that cannot be read/);
    expect(modelFileProblem(json({ componentType: FLOAT }))).toMatch(/accessor 1 holds indices that cannot be read/);
  });

  it("refuses one real index list shared by 800 primitives", () => {
    const bytes = sharedIndexList(1_000_000, 800, false);
    expect(modelFileProblem(bytes)).toMatch(/numbers to process/);
    expect(modelFileProblem(bytes, LARGE_MODEL_LIMITS)).toMatch(/numbers to process/);
  });

  it("charges a shared data-less index list once for every primitive that uses it", () => {
    expect(modelFileProblem(sharedIndexList(1_000_000, 200, true))).toMatch(/accessor 0 .*no data behind it.*every primitive/);
    expect(modelFileProblem(sharedIndexList(1_000_000, 2, true))).toMatch(/accessor 0 .*no data behind it.*every primitive/);
    expect(modelFileProblem(sharedIndexList(1_000_000, 1, true))).toBeNull();
  });

  it("refuses one accessor used as 1000 extra attributes of a primitive", () => {
    expect(modelFileProblem(sameAccessorManyTimes(65_536, 1000, 0))).toMatch(/mesh 0 primitive 0 has 1001 attributes in one set, more than the 32 allowed/);
    expect(modelFileProblem(sameAccessorManyTimes(65_536, 1000, 0), LARGE_MODEL_LIMITS)).toMatch(/has 1001 attributes/);
    expect(modelFileProblem(sameAccessorManyTimes(65_536, MAX_PRIMITIVE_ATTRIBUTES - 1, 0))).toBeNull();
  });

  it("refuses one accessor used as 300 morph targets of a primitive", () => {
    expect(modelFileProblem(sameAccessorManyTimes(65_536, 0, 300))).toMatch(/numbers to process/);
    expect(modelFileProblem(sameAccessorManyTimes(65_536, 0, 57))).toBeNull();
  });

  it("counts a mesh once for every node that places it", () => {
    const nodes = Array.from({ length: 2000 }, () => ({ mesh: 0 }));
    const bytes = tinyPrimitives(200, { nodes, scenes: [{ nodes: nodes.map((_, position) => position) }] });
    expect(modelFileProblem(bytes)).toMatch(/places 400000 primitives in its scenes, more than the 4096 allowed/);
    expect(modelFileProblem(bytes, LARGE_MODEL_LIMITS)).toMatch(/places 400000 primitives/);
  });

  it("counts a node once for every scene that lists it", () => {
    const scenes = Array.from({ length: 16 }, () => ({ nodes: [0, 0, 0] }));
    expect(modelFileProblem(tinyPrimitives(100, { nodes: [{ mesh: 0 }], scenes }))).toMatch(/places 4800 primitives/);
    expect(modelFileProblem(tinyPrimitives(100, { nodes: [{ mesh: 0 }], scenes: scenes.slice(0, 2) }))).toBeNull();
  });

  it("refuses a node that is the child of more than one node", () => {
    const nodes = [{ children: [2] }, { children: [2] }, { mesh: 0 }];
    expect(modelFileProblem(tinyPrimitives(1, { nodes, scenes: [{ nodes: [0, 1] }] }))).toMatch(/node 2 is listed as a child more than once/);
  });

  it("refuses 300,000 tiny primitives, placed or not", () => {
    expect(modelFileProblem(tinyPrimitives(300_000))).toMatch(/JSON is \d+ bytes, more than the 4194304 allowed/);
    expect(modelFileProblem(tinyPrimitives(100_000), LARGE_MODEL_LIMITS)).toMatch(/primitives list holds 100000 entries/);
    const unplaced = (meshes: number) => tinyPrimitives(0, { meshes: Array.from({ length: meshes }, () => ({ primitives: Array.from({ length: 200 }, () => ({ attributes: { POSITION: 0 } })) })), nodes: [{}] });
    expect(modelFileProblem(unplaced(1500), LARGE_MODEL_LIMITS)).toMatch(/places 300000 primitives/);
    expect(modelFileProblem(unplaced(30))).toMatch(/places 6000 primitives/);
  }, 60_000);

  it("charges a data-less morph target once for every target that uses it, the only rule that refuses this file", () => {
    const vertices = 20_000;
    const withTargets = (targets: number) =>
      glbOf(
        {
          bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: vertices * VEC3_BYTES }],
          accessors: [positionAccessor(vertices), { componentType: FLOAT, count: vertices, type: "VEC3" }],
          meshes: [{ primitives: [{ attributes: { POSITION: 0 }, targets: Array.from({ length: targets }, () => ({ POSITION: 1 })) }] }],
        },
        new Uint8Array(vertices * VEC3_BYTES),
      );
    expect(modelFileProblem(withTargets(10))).toBeNull();
    expect(modelFileProblem(withTargets(20))).toMatch(/accessor 1 would allocate 240000 bytes with no data behind it, \d+ in all/);
  });
});

describe("loader paths the second recheck found uncounted", () => {
  const FLOAT = 5126;
  const UNSIGNED_SHORT = 5123;
  const UNSIGNED_INT = 5125;
  const QUAD = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]);
  const QUAD_BYTES = QUAD.byteLength;
  const QUAD_POSITION = { bufferView: 0, componentType: FLOAT, count: 4, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] };

  function glbOf(json: Record<string, unknown>, binary: Uint8Array): Uint8Array {
    return new Uint8Array(packTestGlb({ asset: { version: "2.0" }, buffers: [{ byteLength: binary.length }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], scene: 0, ...json }, binary));
  }

  function quadBinary(extra = 0): Uint8Array {
    const binary = new Uint8Array(QUAD_BYTES + extra);
    binary.set(new Uint8Array(QUAD.buffer), 0);
    return binary;
  }

  function quadModel(json: Record<string, unknown>, primitives = 1, binary = quadBinary()): Uint8Array {
    return glbOf(
      {
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: QUAD_BYTES }],
        accessors: [QUAD_POSITION],
        meshes: [{ primitives: Array.from({ length: primitives }, () => ({ attributes: { POSITION: 0 } })) }],
        ...json,
      },
      binary,
    );
  }

  function manyIndexReads(indexCount: number, primitives: number): Uint8Array {
    const binary = quadBinary(indexCount * 4);
    const accessors: object[] = [QUAD_POSITION];
    const primitivesList: object[] = [];
    for (let primitive = 0; primitive < primitives; primitive += 1) {
      accessors.push({ bufferView: 1, componentType: UNSIGNED_INT, count: indexCount, type: "SCALAR" });
      primitivesList.push({ attributes: { POSITION: 0 }, indices: primitive + 1 });
    }
    return glbOf(
      {
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: QUAD_BYTES }, { buffer: 0, byteOffset: QUAD_BYTES, byteLength: indexCount * 4 }],
        accessors,
        ...spreadOverMeshes(primitivesList),
      },
      binary,
    );
  }

  function timedProblem(bytes: Uint8Array, limits = STANDARD_MODEL_LIMITS): { problem: string | null; ms: number } {
    const started = performance.now();
    const problem = modelFileProblem(bytes, limits);
    return { problem, ms: performance.now() - started };
  }

  it("refuses 1000 primitives that each read one large index list in well under a second", () => {
    const { problem, ms } = timedProblem(manyIndexReads(2_000_000, 1000));
    expect(problem).toMatch(/numbers to process/);
    expect(ms).toBeLessThan(1000);
  }, 120_000);

  it("reads an index list shared by many accessors once", () => {
    const { problem, ms } = timedProblem(manyIndexReads(2_000_000, 20));
    expect(problem).toBeNull();
    expect(ms).toBeLessThan(1000);
  }, 120_000);

  it("refuses buffer views that claim more bytes than the file holds, by overlapping", () => {
    const viewBytes = 1024 * 1024;
    const binary = quadBinary(viewBytes - QUAD_BYTES);
    const bufferViews: object[] = [{ buffer: 0, byteOffset: 0, byteLength: QUAD_BYTES }];
    const accessors: object[] = [QUAD_POSITION];
    const attributes: Record<string, number> = { POSITION: 0 };
    for (let extra = 1; extra <= 50; extra += 1) {
      bufferViews.push({ buffer: 0, byteOffset: 0, byteLength: viewBytes });
      accessors.push({ bufferView: extra, componentType: FLOAT, count: 4, type: "SCALAR" });
      if (extra < MAX_PRIMITIVE_ATTRIBUTES) attributes[`_EXTRA${extra}`] = extra;
    }
    const bytes = glbOf({ bufferViews, accessors, meshes: [{ primitives: [{ attributes }] }] }, binary);
    expect(modelFileProblem(bytes)).toMatch(/buffer views claim \d+ bytes in all, more than the \d+ bytes of buffer 0, so they overlap/);
    expect(modelFileProblem(bytes, LARGE_MODEL_LIMITS)).toMatch(/buffer views claim/);
  });

  function stridedModel(vertices: number, stride: number, attributeCount: number): Uint8Array {
    const viewBytes = vertices * stride;
    const binary = new Uint8Array(viewBytes);
    const accessors: object[] = [];
    const attributes: Record<string, number> = {};
    for (let attribute = 0; attribute < attributeCount; attribute += 1) {
      accessors.push({ bufferView: 0, byteOffset: attribute * 12, componentType: FLOAT, count: vertices, type: "VEC3", min: [0, 0, 0], max: [0, 0, 0] });
      attributes[attribute === 0 ? "POSITION" : `_EXTRA${attribute}`] = attribute;
    }
    return glbOf({ bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: viewBytes, byteStride: stride }], accessors, meshes: [{ primitives: [{ attributes }] }] }, binary);
  }

  it("refuses a byte stride over the glTF limit", () => {
    expect(modelFileProblem(stridedModel(64, 65_536, 1))).toMatch(/byte stride over the 252 bytes/);
    expect(modelFileProblem(stridedModel(4, GLTF_MAX_BYTE_STRIDE + 4, 1))).toMatch(/byte stride/);
    expect(modelFileProblem(stridedModel(4, GLTF_MAX_BYTE_STRIDE, 1))).toBeNull();
  });

  it("charges the whole stride of an interleaved view for every attribute on it", () => {
    const interleaved = stridedModel(40_000, GLTF_MAX_BYTE_STRIDE, 21);
    expect(modelFileProblem(interleaved)).toMatch(/numbers to process/);
    expect(modelFileProblem(stridedModel(40_000, GLTF_MAX_BYTE_STRIDE, 2))).toBeNull();
  });

  it("refuses GPU instancing whether a node uses it or the file only declares it", () => {
    const instanced = quadModel({ nodes: [{ mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { _ID: 0 } } } }] });
    expect(modelFileProblem(instanced)).toMatch(/EXT_mesh_gpu_instancing/);
    expect(modelFileProblem(quadModel({ extensionsUsed: ["EXT_mesh_gpu_instancing"] }))).toMatch(/EXT_mesh_gpu_instancing/);
    expect(modelFileProblem(quadModel({ extensionsRequired: ["EXT_mesh_gpu_instancing"] }), LARGE_MODEL_LIMITS)).toMatch(/EXT_mesh_gpu_instancing/);
  });

  function wideTree(children: number): Uint8Array {
    return quadModel({ nodes: [{ mesh: 0, children: Array.from({ length: children }, (_, child) => child + 1) }, ...Array.from({ length: children }, () => ({}))] });
  }

  it("caps all nodes, not only those that hold a mesh", () => {
    expect(modelFileProblem(wideTree(200_000))).toMatch(/nodes list holds 200001 entries, more than the 4096 allowed/);
    expect(modelFileProblem(wideTree(200_000), LARGE_MODEL_LIMITS)).toMatch(/list holds 20000[01] entries, more than the 16384 allowed/);
    expect(modelFileProblem(wideTree(MAX_NODES - 1))).toBeNull();
  });

  it("counts every copy of a node that the scene lists again", () => {
    const children = 1000;
    const nodes: object[] = [{ children: Array.from({ length: children }, (_, child) => child + 2) }, { mesh: 0 }, ...Array.from({ length: children }, () => ({}))];
    const bytes = quadModel({ nodes, scenes: [{ nodes: [1, ...new Array(50).fill(0)] }] });
    expect(modelFileProblem(bytes)).toMatch(/places 50051 nodes in its scenes, more than the 4096 allowed/);
    const bomb = quadModel({ nodes: [{ children: Array.from({ length: 20_000 }, (_, child) => child + 2) }, { mesh: 0 }, ...Array.from({ length: 20_000 }, () => ({}))], scenes: [{ nodes: [1, ...new Array(50).fill(0)] }] });
    expect(modelFileProblem(bomb, LARGE_MODEL_LIMITS)).toMatch(/nodes/);
  });

  it("passes the copies of a parent node down to the child that holds the mesh", () => {
    const bytes = quadModel({ nodes: [{ children: [1] }, { mesh: 0 }], scenes: [{ nodes: new Array(5000).fill(0) }] }, 4);
    expect(modelFileProblem(bytes, LARGE_MODEL_LIMITS)).toMatch(/places 20000 primitives in its scenes, more than the 16384 allowed/);
  });

  it("refuses node loops and chains nested too deep", () => {
    expect(modelFileProblem(quadModel({ nodes: [{ mesh: 0, children: [1] }, { children: [0] }] }))).toMatch(/node \d+ is part of a loop of child nodes/);
    expect(modelFileProblem(quadModel({ nodes: [{ mesh: 0, children: [0] }] }))).toMatch(/node 0 is part of a loop of child nodes/);
    const chain = (depth: number) => quadModel({ nodes: Array.from({ length: depth }, (_, level) => (level + 1 < depth ? { children: [level + 1] } : { mesh: 0 })) });
    expect(modelFileProblem(chain(MAX_NODE_DEPTH + 1))).toMatch(/nest more than 256 deep/);
    expect(modelFileProblem(chain(MAX_NODE_DEPTH + 1), LARGE_MODEL_LIMITS)).toMatch(/nest more than 256 deep/);
    expect(modelFileProblem(chain(MAX_NODE_DEPTH))).toBeNull();
    expect(modelFileProblem(chain(20_000), LARGE_MODEL_LIMITS)).toMatch(/nodes/);
  });

  function skinned(joints: number, primitives: number): Uint8Array {
    const binary = quadBinary(16 + 64);
    return glbOf(
      {
        bufferViews: [
          { buffer: 0, byteOffset: 0, byteLength: QUAD_BYTES },
          { buffer: 0, byteOffset: QUAD_BYTES, byteLength: 16 },
          { buffer: 0, byteOffset: QUAD_BYTES + 16, byteLength: 64 },
        ],
        accessors: [QUAD_POSITION, { bufferView: 1, componentType: 5121, count: 4, type: "VEC4" }, { bufferView: 2, componentType: FLOAT, count: 4, type: "VEC4" }],
        meshes: [{ primitives: Array.from({ length: primitives }, () => ({ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 } })) }],
        skins: [{ joints: new Array(joints).fill(1) }],
        nodes: [{ mesh: 0, skin: 0 }, {}],
        scenes: [{ nodes: [0, 1] }],
      },
      binary,
    );
  }

  it("caps the joints of one skin", () => {
    const jointCap = STANDARD_ARRAY_CAPS.joints!;
    expect(modelFileProblem(skinned(1_000_000, 1))).toMatch(/joints list holds 1000000 entries, more than the 1024 allowed/);
    expect(modelFileProblem(skinned(jointCap + 1, 1), LARGE_MODEL_LIMITS)).toMatch(/joints list holds 1025 entries/);
    expect(modelFileProblem(skinned(jointCap, 1))).toBeNull();
  });

  it("caps the joints all placed skinned primitives bind together", () => {
    const bytes = skinned(1000, 70);
    expect(modelFileProblem(bytes)).toMatch(/skinned primitives bind 70000 joints in all, more than the 65536 allowed/);
    expect(modelFileProblem(bytes, LARGE_MODEL_LIMITS)).toBeNull();
  });

  function indexReaderCase(kind: string): Uint8Array {
    const binary = quadBinary(16);
    const view = new DataView(binary.buffer);
    [0, 1, 2, 9000].forEach((value, position) => view.setUint16(QUAD_BYTES + position * 2, value, true));
    const index: Record<string, unknown> = { bufferView: 1, componentType: UNSIGNED_SHORT, count: 3, type: "SCALAR" };
    if (kind === "unaligned") index.byteOffset = 1;
    if (kind === "uint8-high") {
      index.componentType = 5121;
      binary[QUAD_BYTES + 2] = 200;
    }
    if (kind === "sparse-dataless") {
      delete index.bufferView;
      index.sparse = { count: 1, indices: { bufferView: 1, componentType: UNSIGNED_SHORT }, values: { bufferView: 1, byteOffset: 6 } };
    }
    return glbOf(
      {
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: QUAD_BYTES }, { buffer: 0, byteOffset: QUAD_BYTES, byteLength: 16 }],
        accessors: [QUAD_POSITION, index],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
      },
      binary,
    );
  }

  it("refuses index lists that are unaligned or reach past the vertices in any stored form", () => {
    expect(modelFileProblem(indexReaderCase("unaligned"))).toMatch(/accessor 1 holds indices that cannot be read/);
    expect(modelFileProblem(indexReaderCase("uint8-high"))).toMatch(/accessor 1 holds index 200/);
    expect(modelFileProblem(indexReaderCase("sparse-dataless"))).toMatch(/accessor 1 holds index 9000/);
  });
});
