import { describe, expect, it, vi } from "vitest";
import { LARGE_MODEL_LIMITS, STANDARD_MODEL_LIMITS, modelFileProblem, type ModelLimits } from "../src/addons/modelguard";
import { ALLOWED_EXTENSIONS, STANDARD_ARRAY_CAPS, scaledArrayCaps, schemaProblem } from "../src/addons/modelschema";
import { packTestGlb, triangleJson } from "./helpers/glb";
import { base64Of, jpegHeader, pngHeader } from "./helpers/images";

const TRIANGLE_BYTES = 12;
const FLOAT = 5126;
const UNSIGNED_BYTE = 5121;
const MIB = 1024 * 1024;

function check(extra: Record<string, unknown>, binary: Uint8Array = new Uint8Array(TRIANGLE_BYTES), limits: Readonly<ModelLimits> = STANDARD_MODEL_LIMITS): string | null {
  return modelFileProblem(new Uint8Array(packTestGlb(triangleJson({ buffers: [{ byteLength: binary.length }], ...extra }), binary)), limits);
}

function repeated<T>(count: number, make: (position: number) => T): T[] {
  return Array.from({ length: count }, (_, position) => make(position));
}

function padded(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(TRIANGLE_BYTES + Math.ceil(bytes.length / 4) * 4);
  out.set(bytes, TRIANGLE_BYTES);
  return out;
}

function withImage(image: Uint8Array, imageCount: number, textureSources: number[], limits: Readonly<ModelLimits> = STANDARD_MODEL_LIMITS): string | null {
  return check(
    {
      bufferViews: [{ buffer: 0, byteLength: TRIANGLE_BYTES }, { buffer: 0, byteOffset: TRIANGLE_BYTES, byteLength: image.length }],
      images: repeated(imageCount, () => ({ bufferView: 1, mimeType: "image/png" })),
      textures: textureSources.map((source) => ({ source })),
    },
    padded(image),
    limits,
  );
}

describe("only the extensions a character needs", () => {
  it("refuses an extension that is not on the list wherever it appears", () => {
    expect(check({ extensionsUsed: ["KHR_draco_mesh_compression"] })).toMatch(/extension KHR_draco_mesh_compression/);
    expect(check({ extensionsRequired: ["KHR_draco_mesh_compression"] })).toMatch(/extension KHR_draco_mesh_compression/);
    expect(check({ materials: [{ extensions: { KHR_materials_volume: {} } }] })).toMatch(/extension KHR_materials_volume/);
    expect(check({ extensions: { VRMC_vrm: { extensions: { HIDDEN_extension: {} } } } })).toMatch(/extension HIDDEN_extension/);
    expect(check({ nodes: [{ mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: {} } } }] }, undefined, LARGE_MODEL_LIMITS)).toMatch(/EXT_mesh_gpu_instancing/);
  });

  it("refuses an extensions field or list of the wrong shape", () => {
    expect(check({ nodes: [{ mesh: 0, extensions: "VRMC_vrm" }] })).toMatch(/extensions field .* not an object/);
    expect(check({ extensionsUsed: "VRMC_vrm" })).toMatch(/extensionsUsed is not a list/);
    expect(check({ extensionsUsed: [7] })).toMatch(/extension 7/);
  });

  it("accepts every extension on the list, and checks extensions inside extras too", () => {
    expect(check({ extensionsUsed: [...ALLOWED_EXTENSIONS] })).toBeNull();
    expect(check({ extras: { extensions: { VRMC_vrm: {} } } })).toBeNull();
    expect(check({ extras: { extensions: { EXT_mesh_gpu_instancing: {} } } })).toMatch(/extension EXT_mesh_gpu_instancing/);
    expect(check({ nodes: [{ mesh: 0, extras: { deeper: { extensions: { ANY_extension: {} } } } }] })).toMatch(/extension ANY_extension/);
  });
});

describe("buffers, views and the numbers the guard reads", () => {
  it("refuses any buffer stored at a uri", () => {
    const data = `data:application/octet-stream;base64,${base64Of(new Uint8Array(TRIANGLE_BYTES))}`;
    expect(check({ buffers: [{ byteLength: TRIANGLE_BYTES, uri: data }] })).toMatch(/buffer 0 points at a uri/);
  });

  it("refuses a 2 GiB data uri buffer behind 200 overlapping views", () => {
    const views = [{ buffer: 0, byteLength: TRIANGLE_BYTES }, ...repeated(200, () => ({ buffer: 1, byteLength: 1024 * MIB }))];
    const buffers = [{ byteLength: TRIANGLE_BYTES }, { byteLength: 2048 * MIB, uri: "data:application/octet-stream;base64,AAAA" }];
    expect(check({ buffers, bufferViews: views })).toMatch(/buffers list holds 2 entries/);
    expect(check({ buffers: [{ byteLength: 2048 * MIB, uri: "data:application/octet-stream;base64,AAAA" }], bufferViews: views.slice(0, 1) }, undefined, LARGE_MODEL_LIMITS)).toMatch(/points at a uri/);
  });

  it("refuses a 64 KiB data uri at once instead of parsing it", () => {
    const data = `data:application/octet-stream;base64,${base64Of(new Uint8Array(64 * 1024))}`;
    const started = performance.now();
    expect(check({ buffers: [{ byteLength: 64 * 1024, uri: data }] })).toMatch(/points at a uri/);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("refuses an unused view with a negative length that would shrink the overlap sum", () => {
    const views = [{ buffer: 0, byteLength: TRIANGLE_BYTES }, { buffer: 0, byteLength: TRIANGLE_BYTES }, { buffer: 0, byteLength: -1_000_000 }];
    expect(check({ bufferViews: views })).toMatch(/buffer view 2 byteLength must be a whole number/);
  });

  it("refuses every number and reference that is not a whole number in range", () => {
    const cases: [Record<string, unknown>, RegExp][] = [
      [{ bufferViews: [{ buffer: "0", byteLength: TRIANGLE_BYTES }] }, /buffer view 0 buffer must be a whole number/],
      [{ bufferViews: [{ buffer: 1, byteLength: TRIANGLE_BYTES }] }, /buffer view 0 buffer/],
      [{ bufferViews: [{ buffer: 0, byteOffset: -4, byteLength: TRIANGLE_BYTES }] }, /buffer view 0 byteOffset/],
      [{ bufferViews: [{ buffer: 0, byteLength: "12" }] }, /buffer view 0 byteLength/],
      [{ bufferViews: [{ buffer: 0 }] }, /buffer view 0 byteLength/],
      [{ bufferViews: [{ buffer: 0, byteLength: TRIANGLE_BYTES, byteStride: 4.5 }] }, /buffer view 0 byteStride/],
      [{ buffers: [{ byteLength: -1 }] }, /buffer 0 byteLength/],
      [{ accessors: [{ bufferView: 9, componentType: FLOAT, count: 1, type: "VEC3" }] }, /accessor 0 bufferView/],
      [{ accessors: [{ bufferView: 0, byteOffset: -12, componentType: FLOAT, count: 1, type: "VEC3" }] }, /accessor 0 byteOffset/],
      [{ accessors: [{ bufferView: 0, componentType: FLOAT, count: "1", type: "VEC3" }] }, /accessor 0 count/],
      [{ meshes: [{ primitives: [{ attributes: { POSITION: 4 } }] }] }, /mesh 0 primitive 0 attribute POSITION/],
      [{ meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: "0" }] }] }, /mesh 0 primitive 0 indices/],
      [{ meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 3 }] }] }, /mesh 0 primitive 0 material/],
      [{ meshes: [{ primitives: [{ attributes: { POSITION: 0 }, targets: [{ POSITION: -1 }] }] }] }, /mesh 0 primitive 0 attribute POSITION/],
      [{ nodes: [{ mesh: 2 }] }, /node 0 mesh/],
      [{ nodes: [{ mesh: 0, skin: 0 }] }, /node 0 skin/],
      [{ nodes: [{ mesh: 0, children: ["1"] }, {}] }, /a child of node 0/],
      [{ scenes: [{ nodes: [5] }] }, /a node of scene 0/],
      [{ scene: 1 }, /scene/],
      [{ skins: [{ joints: [3] }] }, /a joint of skin 0/],
      [{ images: [{ mimeType: "image/png" }] }, /image 0 bufferView/],
      [{ textures: [{ source: 0 }] }, /texture 0 source/],
      [{ animations: [{ channels: [{ sampler: 1, target: { node: 0, path: "rotation" } }], samplers: [{ input: 0, output: 0 }] }] }, /animation 0 channel 0 sampler/],
      [{ animations: [{ channels: [{ sampler: 0, target: { node: 0, path: "rotation" } }], samplers: [{ input: 7, output: 0 }] }] }, /animation 0 sampler 0 input/],
      [{ animations: [{ channels: [{ sampler: 0, target: { node: 4, path: "rotation" } }], samplers: [{ input: 0, output: 0 }] }] }, /animation 0 channel 0 node/],
    ];
    for (const [extra, expected] of cases) expect(check(extra)).toMatch(expected);
  });
});

describe("a named length cap on every list", () => {
  it("refuses each named list one entry over its cap and accepts it at the cap", () => {
    for (const [key, cap] of Object.entries(STANDARD_ARRAY_CAPS)) {
      expect(schemaProblem({ holder: { [key]: new Array(cap + 1).fill(0) } }, STANDARD_ARRAY_CAPS)).toMatch(new RegExp(`${key} list holds ${cap + 1} entries`));
      expect(schemaProblem({ holder: { [key]: new Array(cap).fill(0) } }, STANDARD_ARRAY_CAPS)).toBeNull();
    }
  });

  it("caps unnamed and nested lists at a short vector length", () => {
    expect(schemaProblem({ holder: { translation: new Array(17).fill(0) } }, STANDARD_ARRAY_CAPS)).toMatch(/translation list holds 17 entries, more than the 16 allowed/);
    expect(schemaProblem({ holder: { matrix: new Array(16).fill(0) } }, STANDARD_ARRAY_CAPS)).toBeNull();
    expect(schemaProblem({ holder: [[...new Array(17).fill(0)]] }, STANDARD_ARRAY_CAPS)).toMatch(/unnamed list holds 17/);
  });

  it("gives the desktop four times the lists that grow with a model, and the same caps for the rest", () => {
    const desktop = scaledArrayCaps(4);
    expect(LARGE_MODEL_LIMITS.arrayCaps).toEqual(desktop);
    expect(desktop.accessors).toBe(4 * STANDARD_ARRAY_CAPS.accessors!);
    expect(desktop.channels).toBe(4 * STANDARD_ARRAY_CAPS.channels!);
    expect(desktop.buffers).toBe(1);
    expect(desktop.springs).toBe(STANDARD_ARRAY_CAPS.springs);
  });

  it("refuses 200,000 animation channels by the list cap and 600,000 by the JSON cap", () => {
    const animations = (count: number) => [{ channels: repeated(count, () => ({ sampler: 0, target: { node: 0, path: "rotation" } })), samplers: [{ input: 0, output: 0 }] }];
    expect(check({ animations: animations(200_000) }, undefined, LARGE_MODEL_LIMITS)).toMatch(/channels list holds 200000 entries/);
    expect(check({ animations: animations(600_000) }, undefined, LARGE_MODEL_LIMITS)).toMatch(/JSON is \d+ bytes, more than the 16777216 allowed/);
  });
});

describe("spring bones", () => {
  const SPHERE = { node: 0, shape: { sphere: { radius: 0.1 } } };

  function springBone(springBoneJson: Record<string, unknown>, limits: Readonly<ModelLimits> = STANDARD_MODEL_LIMITS): string | null {
    return check({ extensionsUsed: ["VRMC_springBone"], extensions: { VRMC_springBone: { specVersion: "1.0", ...springBoneJson } } }, undefined, limits);
  }

  const joints = (count: number) => repeated(count, () => ({ node: 0 }));

  it("caps the spring joints of all springs together", () => {
    expect(springBone({ springs: repeated(5, () => ({ joints: joints(300) })) }, LARGE_MODEL_LIMITS)).toMatch(/moves 1500 spring joints, more than the 1024 allowed/);
    expect(springBone({ springs: repeated(4, () => ({ joints: joints(256) })) })).toBeNull();
  });

  it("caps colliders, counting every collider group that lists them", () => {
    const colliders = repeated(10, () => SPHERE);
    const colliderGroups = repeated(30, () => ({ colliders: repeated(10, (position) => position) }));
    expect(springBone({ colliders, colliderGroups })).toMatch(/has 300 colliders, more than the 256 allowed/);
    expect(springBone({ colliders: repeated(300, () => SPHERE) })).toMatch(/colliders list holds 300 entries/);
  });

  it("caps the collider groups one spring lists", () => {
    const base = { colliders: [SPHERE], colliderGroups: [{ colliders: [0] }] };
    expect(springBone({ ...base, springs: [{ joints: joints(1), colliderGroups: new Array(65).fill(0) }] }, LARGE_MODEL_LIMITS)).toMatch(/spring 0 lists 65 collider groups, more than the 64 allowed/);
    expect(springBone({ ...base, springs: [{ joints: joints(1), colliderGroups: new Array(64).fill(0) }] })).toBeNull();
  });

  it("caps joint and collider pairs, counting a group as often as a spring lists it", () => {
    const base = { colliders: repeated(10, () => SPHERE), colliderGroups: [{ colliders: repeated(10, (position) => position) }] };
    expect(springBone({ ...base, springs: [{ joints: joints(1000), colliderGroups: new Array(10).fill(0) }] }, LARGE_MODEL_LIMITS)).toMatch(/tests 100000 joint and collider pairs each frame, more than the 65536 allowed/);
    expect(springBone({ ...base, springs: [{ joints: joints(1000), colliderGroups: new Array(6).fill(0) }] })).toBeNull();
  });

  it("refuses the spring of 2000 joints against a 2000 collider group", () => {
    const hostile = { colliders: repeated(2000, () => SPHERE), colliderGroups: [{ colliders: repeated(2000, (position) => position) }], springs: [{ joints: joints(2000), colliderGroups: [0] }] };
    expect(springBone(hostile, LARGE_MODEL_LIMITS)).not.toBeNull();
  });

  it("refuses spring references that name nothing", () => {
    expect(springBone({ springs: [{ joints: [{ node: 4 }] }] })).toMatch(/a joint of spring 0/);
    expect(springBone({ colliders: [{ node: "0" }] })).toMatch(/spring collider 0 node/);
    expect(springBone({ colliders: [SPHERE], colliderGroups: [{ colliders: [3] }] })).toMatch(/a collider of spring collider group 0/);
    expect(springBone({ colliders: [SPHERE], colliderGroups: [{ colliders: [0] }], springs: [{ joints: joints(1), colliderGroups: [2] }] })).toMatch(/a collider group of spring 0/);
  });

  function vrm0(secondaryAnimation: Record<string, unknown>, childCount: number, limits: Readonly<ModelLimits> = STANDARD_MODEL_LIMITS): string | null {
    const nodes = [{ mesh: 0, children: repeated(childCount, (position) => position + 1) }, ...repeated(childCount, () => ({}))];
    return check({ extensionsUsed: ["VRM"], nodes, extensions: { VRM: { secondaryAnimation } } }, undefined, limits);
  }

  it("counts every node under a VRM 0.x spring bone as a joint", () => {
    expect(vrm0({ boneGroups: [{ bones: [0] }], colliderGroups: [] }, 2000)).toMatch(/VRM secondaryAnimation moves 2001 spring joints/);
    expect(vrm0({ boneGroups: [{ bones: [0] }], colliderGroups: [] }, 1000)).toBeNull();
  });

  it("caps VRM 0.x joint and collider pairs", () => {
    const colliderGroups = [{ node: 0, colliders: repeated(10, () => ({ offset: { x: 0, y: 0, z: 0 }, radius: 0.1 })) }];
    expect(vrm0({ boneGroups: [{ bones: [0], colliderGroups: new Array(10).fill(0) }], colliderGroups }, 999)).toMatch(/tests 101000 joint and collider pairs/);
    expect(vrm0({ boneGroups: [{ bones: [0], colliderGroups: [0] }], colliderGroups }, 999)).toBeNull();
    expect(vrm0({ boneGroups: [{ bones: [5000] }] }, 2)).toMatch(/a bone of spring bone group 0/);
  });
});

describe("expressions", () => {
  function vrm1Expressions(custom: Record<string, unknown>): string | null {
    return check({ extensionsUsed: ["VRMC_vrm"], extensions: { VRMC_vrm: { specVersion: "1.0", expressions: { preset: { happy: {} }, custom } } } });
  }

  const binds = (count: number) => repeated(count, () => ({ node: 0, index: 0, weight: 1 }));

  it("caps the number of expressions, 50,000 custom ones included", () => {
    expect(vrm1Expressions(Object.fromEntries(repeated(300, (position) => [`e${position}`, {}])))).toMatch(/has 301 expressions, more than the 256 allowed/);
    expect(vrm1Expressions(Object.fromEntries(repeated(50_000, (position) => [`e${position}`, {}])))).toMatch(/custom has 50000 keys, more than the 1024 allowed/);
    expect(vrm1Expressions(Object.fromEntries(repeated(1000, (position) => [`e${position}`, {}])))).toMatch(/has 1001 expressions/);
    expect(vrm1Expressions(Object.fromEntries(repeated(255, (position) => [`e${position}`, {}])))).toBeNull();
  });

  it("caps the binds of all expressions together", () => {
    expect(vrm1Expressions(Object.fromEntries(repeated(10, (position) => [`e${position}`, { morphTargetBinds: binds(500) }])))).toMatch(/hold 5000 binds, more than the 4096 allowed/);
    expect(vrm1Expressions(Object.fromEntries(repeated(4, (position) => [`e${position}`, { morphTargetBinds: binds(1000) }])))).toBeNull();
  });

  it("caps VRM 0.x blend shape groups and their binds", () => {
    const master = (blendShapeGroups: unknown[]) => check({ extensionsUsed: ["VRM"], extensions: { VRM: { blendShapeMaster: { blendShapeGroups } } } });
    expect(master(repeated(300, () => ({ binds: [] })))).toMatch(/blendShapeGroups list holds 300 entries/);
    expect(master(repeated(5, () => ({ binds: binds(1000), materialValues: [] })))).toMatch(/hold 5000 binds/);
    expect(master(repeated(5, () => ({ binds: binds(400), materialValues: repeated(10, () => ({ materialName: "m", propertyName: "_Color", targetValue: [1, 1, 1, 1] })) })))).toBeNull();
  });
});

describe("images and their decoded size", () => {
  const SIDE = 8192;

  it("caps the decoded pixels of every image a texture uses, counting each image once", () => {
    const big = pngHeader(SIDE, SIDE);
    expect(withImage(big, 1, [0])).toBeNull();
    expect(withImage(big, 2, [0, 1])).toMatch(/textures decode to 134217728 pixels in all, more than the 67108864 allowed/);
    expect(withImage(big, 2, [0, 1], LARGE_MODEL_LIMITS)).toBeNull();
    expect(withImage(big, 5, [0, 1, 2, 3, 4], LARGE_MODEL_LIMITS)).toMatch(/decode to 335544320 pixels/);
    expect(withImage(big, 5, [0, 0, 0])).toBeNull();
    expect(withImage(big, 64, repeated(64, (position) => position), LARGE_MODEL_LIMITS)).toMatch(/textures decode to/);
  });

  it("stops looking for a JPEG frame after 64 segments", () => {
    const emptySegment = [0xff, 0xe0, 0x00, 0x02];
    const leading = (count: number) => repeated(count, () => emptySegment).flat();
    expect(withImage(jpegHeader(64, 64, leading(63)), 1, [0])).toBeNull();
    expect(withImage(jpegHeader(64, 64, leading(64)), 1, [0])).toMatch(/image 0 is not a PNG or JPEG whose size can be read within its first 64 segments/);
  });

  it("refuses 1000 images over one JPEG of two million segments quickly", () => {
    const segments = new Uint8Array(2 + 2_000_000 * 4);
    segments.set([0xff, 0xd8]);
    for (let offset = 2; offset < segments.length; offset += 4) segments.set([0xff, 0xe0, 0x00, 0x02], offset);
    const started = performance.now();
    expect(withImage(segments, 1000, [0], LARGE_MODEL_LIMITS)).toMatch(/within its first 64 segments/);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("skins on nodes without a mesh", () => {
  function meshlessSkins(skinnedNodes: number, joints: number, limits: Readonly<ModelLimits>): string | null {
    const nodes = [{ mesh: 0 }, ...repeated(skinnedNodes, () => ({ skin: 0 }))];
    return check({ nodes, scenes: [{ nodes: repeated(nodes.length, (position) => position) }], skins: [{ joints: new Array(joints).fill(0) }] }, undefined, limits);
  }

  it("charges every node that holds a skin, with a mesh or without", () => {
    expect(meshlessSkins(100, 1000, STANDARD_MODEL_LIMITS)).toMatch(/bind 100000 joints in all, more than the 65536 allowed/);
    expect(meshlessSkins(100, 1000, LARGE_MODEL_LIMITS)).toBeNull();
    expect(meshlessSkins(4000, 1024, LARGE_MODEL_LIMITS)).toMatch(/bind 4096000 joints/);
  });
});

describe("animation channels and samplers", () => {
  const OUTPUT_COUNT = MIB / 4;

  function normalizedAnimation(channels: number, normalized: boolean, limits: Readonly<ModelLimits> = STANDARD_MODEL_LIMITS): string | null {
    return check(
      {
        bufferViews: [{ buffer: 0, byteLength: TRIANGLE_BYTES }, { buffer: 0, byteOffset: TRIANGLE_BYTES, byteLength: MIB }],
        accessors: [
          { bufferView: 0, componentType: FLOAT, count: 1, type: "VEC3", min: [0, 0, 0], max: [0, 0, 0] },
          { bufferView: 1, componentType: UNSIGNED_BYTE, normalized, count: OUTPUT_COUNT, type: "VEC4" },
          { bufferView: 0, componentType: FLOAT, count: 1, type: "SCALAR" },
        ],
        animations: [{ channels: repeated(channels, () => ({ sampler: 0, target: { node: 0, path: "rotation" } })), samplers: [{ input: 2, output: 1 }] }],
      },
      new Uint8Array(TRIANGLE_BYTES + MIB),
      limits,
    );
  }

  it("charges a normalized output once for every channel that uses it", () => {
    expect(normalizedAnimation(500, true)).toMatch(/meshes and animations give the loader \d+ numbers to process/);
    expect(normalizedAnimation(500, true, LARGE_MODEL_LIMITS)).toMatch(/numbers to process/);
    expect(normalizedAnimation(40, true)).toBeNull();
    expect(normalizedAnimation(500, false)).toMatch(/animation 0 sampler 0 output must be stored as 32-bit floats/);
  });

  it("caps channels and samplers over all animations", () => {
    const channels = (count: number) => repeated(count, () => ({ sampler: 0, target: { node: 0, path: "rotation" } }));
    const samplers = (count: number) => repeated(count, () => ({ input: 0, output: 0 }));
    expect(check({ animations: repeated(2, () => ({ channels: channels(3000), samplers: samplers(1) })) })).toMatch(/animations have 6000 channels, more than the 4096 allowed/);
    expect(check({ animations: repeated(2, () => ({ channels: channels(1), samplers: samplers(3000) })) })).toMatch(/animations have 6000 samplers/);
    expect(check({ animations: repeated(2, () => ({ channels: channels(3000), samplers: samplers(3000) })) }, undefined, LARGE_MODEL_LIMITS)).toBeNull();
  });
});

describe("a VRM 0.x character", () => {
  it("passes with the lists and extension a VRM 0.x export carries", () => {
    const vrm = {
      exporterVersion: "UniVRM-0.99",
      specVersion: "0.0",
      meta: { title: "test", version: "1" },
      humanoid: { humanBones: [{ bone: "hips", node: 0, useDefaultValues: true }] },
      firstPerson: { firstPersonBone: 0, meshAnnotations: [{ mesh: 0, firstPersonFlag: "Auto" }] },
      blendShapeMaster: { blendShapeGroups: [{ name: "A", presetName: "a", binds: [{ mesh: 0, index: 0, weight: 100 }], materialValues: [] }] },
      secondaryAnimation: { boneGroups: [{ bones: [0], colliderGroups: [0], stiffiness: 1 }], colliderGroups: [{ node: 0, colliders: [{ offset: { x: 0, y: 0, z: 0 }, radius: 0.1 }] }] },
      materialProperties: [{ name: "m", shader: "VRM/MToon", floatProperties: {}, vectorProperties: { _Color: [1, 1, 1, 1] }, keywordMap: {}, tagMap: {} }],
    };
    expect(check({ extensionsUsed: ["VRM", "KHR_materials_unlit"], extensions: { VRM: vrm } })).toBeNull();
  });
});

describe("the JSON chunk and the objects in it", () => {
  const bigAsset = (bytes: number) => ({ asset: { version: "2.0", generator: "x".repeat(bytes) } });

  it("refuses a JSON chunk over 4 MiB, 16 MiB on the desktop, before parsing it", () => {
    const parse = vi.spyOn(JSON, "parse");
    try {
      expect(check(bigAsset(5 * MIB))).toMatch(/JSON is \d+ bytes, more than the 4194304 allowed/);
      expect(parse).not.toHaveBeenCalled();
    } finally {
      parse.mockRestore();
    }
    expect(check(bigAsset(5 * MIB), undefined, LARGE_MODEL_LIMITS)).toBeNull();
    expect(check(bigAsset(17 * MIB), undefined, LARGE_MODEL_LIMITS)).toMatch(/more than the 16777216 allowed/);
  });

  it("caps the keys of every object, extras included", () => {
    const keys = (count: number) => Object.fromEntries(repeated(count, (position) => [`k${position}`, 0]));
    expect(check({ asset: { version: "2.0", ...keys(200_000) } })).toMatch(/asset has 200001 keys, more than the 1024 allowed/);
    expect(check({ extras: keys(1025) })).toMatch(/extras has 1025 keys/);
    expect(check({ extras: keys(1024) })).toBeNull();
  });

  it("caps the attributes of a primitive and of each morph target at 32", () => {
    const names = (count: number) => Object.fromEntries(repeated(count, (position) => [position === 0 ? "POSITION" : `_A${position}`, 0]));
    expect(check({ meshes: [{ primitives: [{ attributes: names(33) }] }] })).toMatch(/mesh 0 primitive 0 has 33 attributes in one set, more than the 32 allowed/);
    expect(check({ meshes: [{ primitives: [{ attributes: { POSITION: 0 }, targets: [names(40)] }] }] })).toMatch(/has 40 attributes in one set/);
    expect(check({ meshes: [{ primitives: [{ attributes: names(32), targets: [names(32)] }] }] })).toBeNull();
  });
});

describe("extras, which the loader copies with every copy of a node", () => {
  function placedExtras(extras: unknown, nodes: number, limits: Readonly<ModelLimits> = STANDARD_MODEL_LIMITS, primitives = 1, primitiveExtras?: unknown): string | null {
    const primitive = { attributes: { POSITION: 0 }, ...(primitiveExtras === undefined ? {} : { extras: primitiveExtras }) };
    return check({ meshes: [{ primitives: repeated(primitives, () => primitive), extras }], nodes: repeated(nodes, () => ({ mesh: 0 })), scenes: [{ nodes: repeated(nodes, (position) => position) }] }, undefined, limits);
  }

  it("refuses a 2 million number mesh extras placed on 50 nodes", () => {
    expect(placedExtras({ a: new Array(2_000_000).fill(0) }, 50)).toMatch(/extras come to \d+ bytes once every copy the loader makes is counted, more than the 131072 allowed/);
    expect(placedExtras({ a: new Array(2_000_000).fill(0) }, 50, LARGE_MODEL_LIMITS)).toMatch(/more than the 524288 allowed/);
  });

  it("charges mesh extras once per node that places the mesh, and leaves list lengths inside extras to that budget", () => {
    const extras = { targetNames: repeated(57, (position) => `shape${position}`), note: "x".repeat(20_000) };
    expect(placedExtras(extras, 1)).toBeNull();
    expect(placedExtras(extras, 7)).toMatch(/extras come to/);
    expect(placedExtras(extras, 7, LARGE_MODEL_LIMITS)).toBeNull();
    expect(placedExtras(extras, 30, LARGE_MODEL_LIMITS)).toMatch(/extras come to/);
  });

  it("charges mesh and primitive extras once for every primitive of the mesh", () => {
    const extras = { note: "x".repeat(300) };
    expect(placedExtras(extras, 1, STANDARD_MODEL_LIMITS, 100)).toBeNull();
    expect(placedExtras(extras, 2, STANDARD_MODEL_LIMITS, 256)).toMatch(/extras come to \d+ bytes/);
    expect(placedExtras(undefined, 2, STANDARD_MODEL_LIMITS, 256, extras)).toMatch(/extras come to \d+ bytes/);
    expect(placedExtras(undefined, 1, STANDARD_MODEL_LIMITS, 5, extras)).toBeNull();
  });

  it("refuses the recheck's mesh of 256 primitives with 160k-number extras on 2 nodes, and 1024 with 640k on the desktop", () => {
    expect(placedExtras({ a: new Array(160_000).fill(0) }, 2, STANDARD_MODEL_LIMITS, 256)).toMatch(/extras come to/);
    expect(placedExtras({ a: new Array(640_000).fill(0) }, 2, LARGE_MODEL_LIMITS, 1024)).toMatch(/extras come to/);
  });
});

describe("extras on things the loader shares between textures and materials", () => {
  const png = pngHeader(8, 8);

  function textured(extra: Record<string, unknown>): string | null {
    return check(
      {
        bufferViews: [{ buffer: 0, byteLength: TRIANGLE_BYTES }, { buffer: 0, byteOffset: TRIANGLE_BYTES, byteLength: png.length }],
        images: [{ bufferView: 1, mimeType: "image/png" }],
        samplers: [{}],
        textures: [{ source: 0, sampler: 0 }],
        materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
        ...extra,
      },
      padded(png),
    );
  }

  it("refuses extras on images, textures, samplers and anywhere in a material", () => {
    expect(textured({})).toBeNull();
    expect(textured({ images: [{ bufferView: 1, mimeType: "image/png", extras: {} }] })).toMatch(/images entry 0 carries extras/);
    expect(textured({ textures: [{ source: 0, sampler: 0, extras: { a: 1 } }] })).toMatch(/textures entry 0 carries extras/);
    expect(textured({ samplers: [{ extras: { a: 1 } }] })).toMatch(/samplers entry 0 carries extras/);
    expect(textured({ materials: [{ extras: { a: 1 } }] })).toMatch(/materials entry 0 carries extras/);
    expect(textured({ materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0, extras: { a: 1 } } } }] })).toMatch(/materials entry 0 carries extras/);
    expect(textured({ materials: [{ extensions: { VRMC_materials_mtoon: { shadeMultiplyTexture: { index: 0, extensions: { KHR_texture_transform: { extras: {} } } } } } }] })).toMatch(/materials entry 0 carries extras/);
  });

  it("refuses extras on cameras, which the loader copies into every node that uses one, and on other shared lists", () => {
    const camera = { type: "perspective", perspective: { yfov: 1, znear: 0.1 } };
    const cameraNodes = (extras: unknown, nodes: number) => check({ cameras: [{ ...camera, extras }], nodes: repeated(nodes, () => ({ camera: 0 })), scenes: [{ nodes: repeated(nodes, (position) => position) }] });
    expect(cameraNodes(undefined, 4096)).toBeNull();
    expect(cameraNodes({ a: new Array(16_000).fill(0) }, 4096)).toMatch(/cameras entry 0 carries extras/);
    expect(cameraNodes({}, 1)).toMatch(/cameras entry 0 carries extras/);
    expect(check({ accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", extras: {} }] })).toMatch(/accessors entry 0 carries extras/);
    expect(check({ bufferViews: [{ buffer: 0, byteLength: TRIANGLE_BYTES, extras: {} }] })).toMatch(/bufferViews entry 0 carries extras/);
  });

  it("refuses the recheck's image extras under 256 textures with five transformed slots each, large, small or empty", () => {
    const slot = (index: number) => ({ index, extensions: { KHR_texture_transform: { offset: [0, 0] } } });
    for (const elements of [250_000, 50_000, 0]) {
      const json = {
        extensionsUsed: ["KHR_texture_transform"],
        images: [{ bufferView: 1, mimeType: "image/png", extras: { a: new Array(elements).fill(0) } }],
        samplers: repeated(256, () => ({})),
        textures: repeated(256, (sampler) => ({ source: 0, sampler })),
        materials: repeated(256, (index) => ({ pbrMetallicRoughness: { baseColorTexture: slot(index), metallicRoughnessTexture: slot(index) }, normalTexture: slot(index), occlusionTexture: slot(index), emissiveTexture: slot(index) })),
      };
      expect(textured(json)).toMatch(/images entry 0 carries extras/);
    }
  });
});

describe("spring bones counted the way the loader counts them", () => {
  const SPHERE = { node: 0, shape: { sphere: { radius: 0.1 } } };

  function springBone(springBoneJson: Record<string, unknown>): string | null {
    return check({ extensionsUsed: ["VRMC_springBone"], extensions: { VRMC_springBone: { specVersion: "1.0", ...springBoneJson } } });
  }

  function vrm0(secondaryAnimation: Record<string, unknown>, nodes: object[], meshes?: object[]): string | null {
    return check({ extensionsUsed: ["VRM"], nodes, ...(meshes ? { meshes } : {}), extensions: { VRM: { secondaryAnimation } } });
  }

  it("refuses VRM 1.0 spring entries that are not objects, which would shift the loader's indices", () => {
    const groups = [7, { colliders: repeated(256, (position) => position) }];
    expect(springBone({ colliders: repeated(256, () => SPHERE), colliderGroups: groups, springs: [{ joints: repeated(256, () => ({ node: 0 })), colliderGroups: [1] }] })).toMatch(/Every entry of the spring collider groups must be an object/);
    expect(springBone({ springs: [1] })).toMatch(/Every entry of the springs must be an object/);
    expect(springBone({ springs: [{ joints: [null] }] })).toMatch(/Every entry of the joints of spring 0 must be an object/);
    expect(springBone({ colliders: ["x"] })).toMatch(/Every entry of the spring colliders must be an object/);
  });

  it("refuses VRM 0.x spring entries that are not objects", () => {
    const nodes = [{ mesh: 0 }];
    expect(vrm0({ boneGroups: [1] }, nodes)).toMatch(/Every entry of the VRM spring bone groups must be an object/);
    expect(vrm0({ colliderGroups: [1] }, nodes)).toMatch(/Every entry of the VRM collider groups must be an object/);
    expect(vrm0({ colliderGroups: [{ node: 0, colliders: [1] }] }, nodes)).toMatch(/Every entry of the colliders of VRM collider group 0 must be an object/);
  });

  it("refuses a VRM 0.x bone listed more than once, in one group or across groups", () => {
    const mesh = [{ primitives: repeated(256, () => ({ attributes: { POSITION: 0 } })) }];
    expect(vrm0({ boneGroups: [{ bones: new Array(64).fill(0) }] }, [{ mesh: 0 }], mesh)).toMatch(/node 0 is listed as a VRM spring bone more than once/);
    expect(vrm0({ boneGroups: [{ bones: [0] }, { bones: [0] }] }, [{ mesh: 0 }])).toMatch(/node 0 is listed as a VRM spring bone more than once/);
  });

  it("counts the primitives of a multi-primitive mesh and the colliders in a VRM 0.x subtree as joints", () => {
    const tree = (mesh: number) => [{ mesh, children: repeated(900, (position) => position + 1) }, ...repeated(900, () => ({}))];
    const meshes = [{ primitives: [{ attributes: { POSITION: 0 } }] }, { primitives: repeated(200, () => ({ attributes: { POSITION: 0 } })) }];
    expect(vrm0({ boneGroups: [{ bones: [0] }] }, tree(0), meshes)).toBeNull();
    expect(vrm0({ boneGroups: [{ bones: [0] }] }, tree(1), meshes)).toMatch(/moves 1101 spring joints/);
    const colliderGroups = [{ node: 5, colliders: repeated(200, () => ({ offset: { x: 0, y: 0, z: 0 }, radius: 0.1 })) }];
    expect(vrm0({ boneGroups: [{ bones: [0] }], colliderGroups }, tree(0), meshes)).toMatch(/moves 1101 spring joints/);
    expect(vrm0({ boneGroups: [{ bones: [0] }], colliderGroups: [{ node: 99_999, colliders: [] }] }, tree(0), meshes)).toMatch(/VRM collider group 0 node/);
  });
});

describe("animation data types", () => {
  function animated(input: Record<string, unknown>, output: Record<string, unknown>, channels = 1): string | null {
    return check(
      {
        bufferViews: [{ buffer: 0, byteLength: TRIANGLE_BYTES }],
        accessors: [{ bufferView: 0, componentType: FLOAT, count: 1, type: "VEC3", min: [0, 0, 0], max: [0, 0, 0] }, input, output],
        animations: [{ channels: repeated(channels, () => ({ sampler: 0, target: { node: 0, path: "rotation" } })), samplers: [{ input: 1, output: 2 }] }],
      },
      undefined,
    );
  }

  const floatTimes = { componentType: FLOAT, count: 1, type: "SCALAR" };
  const floatRotations = { componentType: FLOAT, count: 1, type: "VEC4" };

  it("requires float times and float or normalized values", () => {
    expect(animated(floatTimes, floatRotations)).toBeNull();
    expect(animated({ componentType: UNSIGNED_BYTE, count: 1, type: "SCALAR" }, floatRotations)).toMatch(/animation 0 sampler 0 input must be stored as 32-bit floats/);
    expect(animated(floatTimes, { componentType: 5123, count: 1, type: "VEC4" })).toMatch(/animation 0 sampler 0 output must be stored as 32-bit floats/);
    expect(animated(floatTimes, { componentType: 5123, normalized: true, count: 1, type: "VEC4" })).toBeNull();
  });

  it("refuses 300 channels sharing a data-less byte input of a million times", () => {
    expect(animated({ componentType: UNSIGNED_BYTE, count: 1_000_000, type: "SCALAR" }, floatRotations, 300)).toMatch(/input must be stored as 32-bit floats/);
  });
});

describe("texture uploads and texture references", () => {
  const SIDE = 8192;

  function sampled(textures: object[], samplers: number, limits: Readonly<ModelLimits> = STANDARD_MODEL_LIMITS): string | null {
    const image = pngHeader(SIDE, SIDE);
    return check(
      {
        bufferViews: [{ buffer: 0, byteLength: TRIANGLE_BYTES }, { buffer: 0, byteOffset: TRIANGLE_BYTES, byteLength: image.length }],
        images: [{ bufferView: 1, mimeType: "image/png" }],
        samplers: repeated(samplers, () => ({ magFilter: 9729 })),
        textures,
      },
      padded(image),
      limits,
    );
  }

  it("charges pixels once for every distinct image and sampler pair", () => {
    expect(sampled([{ source: 0, sampler: 0 }, { source: 0, sampler: 0 }], 1)).toBeNull();
    expect(sampled([{ source: 0, sampler: 0 }, { source: 0, sampler: 1 }], 2)).toMatch(/textures decode to 134217728 pixels/);
    expect(sampled([{ source: 0 }, { source: 0, sampler: 0 }], 1)).toMatch(/textures decode to 134217728 pixels/);
    expect(sampled(repeated(108, (sampler) => ({ source: 0, sampler })), 108, LARGE_MODEL_LIMITS)).toMatch(/textures decode to 7247757312 pixels/);
  });

  it("refuses material texture references that name no texture", () => {
    const material = (extra: Record<string, unknown>) => check({ materials: [extra], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }] });
    expect(material({ pbrMetallicRoughness: { baseColorTexture: { index: 99 } } })).toMatch(/material 0 baseColorTexture index must be a whole number that names an existing texture/);
    expect(material({ pbrMetallicRoughness: { baseColorTexture: { index: -1 } } })).toMatch(/baseColorTexture index/);
    expect(material({ normalTexture: { index: 0 } })).toMatch(/normalTexture index/);
    expect(material({ emissiveTexture: { index: 0, texCoord: -1 } })).toMatch(/emissiveTexture/);
    expect(material({ extensions: { VRMC_materials_mtoon: { shadeMultiplyTexture: { index: 3 } } } })).toMatch(/material 0 shadeMultiplyTexture index/);
    expect(material({ pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1] } })).toBeNull();
  });

  it("refuses VRM texture and thumbnail references that name nothing", () => {
    expect(check({ extensionsUsed: ["VRM"], extensions: { VRM: { materialProperties: [{ name: "m", textureProperties: { _MainTex: 5 } }] } } })).toMatch(/VRM material 0 texture _MainTex/);
    expect(check({ extensionsUsed: ["VRM"], extensions: { VRM: { meta: { texture: 9 } } } })).toMatch(/VRM thumbnail texture/);
    expect(check({ extensionsUsed: ["VRMC_vrm"], extensions: { VRMC_vrm: { specVersion: "1.0", meta: { thumbnailImage: 3 } } } })).toMatch(/VRM thumbnail image/);
  });

  it("accepts a material whose textures all exist", () => {
    const image = pngHeader(64, 64);
    const json = {
      bufferViews: [{ buffer: 0, byteLength: TRIANGLE_BYTES }, { buffer: 0, byteOffset: TRIANGLE_BYTES, byteLength: image.length }],
      images: [{ bufferView: 1, mimeType: "image/png" }],
      textures: [{ source: 0 }],
      materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } }, extensions: { VRMC_materials_mtoon: { shadeMultiplyTexture: { index: 0 } } } }],
    };
    expect(check(json, padded(image))).toBeNull();
  });
});
