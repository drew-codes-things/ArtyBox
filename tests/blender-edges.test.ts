import { existsSync, truncateSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { modelFileProblem } from "../src/addons/modelguard";
import { WorkFolder, asOldVrm, figureWith, python, runPython, runTool, vrm1, withMoreData } from "./helpers/blender-tools";
import { giveRoomOnABusyMachine } from "./helpers/busy-machine";
import { pngHeader } from "./helpers/images";
import { buildTestFigureVrm, imageBytes, readAccessor, readGlb, type Json } from "./helpers/made-models";

giveRoomOnABusyMachine();
const folder = new WorkFolder();
afterAll(() => folder.remove());

type Model = ReturnType<typeof readGlb>;
type Add = (data: Uint8Array) => number;

const figure = buildTestFigureVrm();
const MB = 1024 * 1024;
const FLOAT = 5126;
const UNSIGNED_SHORT = 5123;
const floats = (values: number[]): Uint8Array => new Uint8Array(Float32Array.from(values).buffer);
const shorts = (values: number[]): Uint8Array => new Uint8Array(Uint16Array.from(values).buffer);
const valuesOf = (model: Model, index: number): number[] => Array.from(readAccessor(model, index).values);
const surfaceOf = (json: Json, name: string): Json => json.meshes[json.nodes.find((node: Json) => node.name === name).mesh].primitives[0];
const FAKE_BLENDER = `
import types
class Opened(Exception): pass
def opened(*_): raise Opened
sys.modules["bpy"] = types.SimpleNamespace(data=types.SimpleNamespace(images=types.SimpleNamespace(new=opened)))
`;

let copies = 0;

function lightened(bytes: Uint8Array, ...options: string[]): Model {
  copies += 1;
  const name = `copy-${copies}.vrm`;
  const run = runTool("lighter.py", folder.put("source.vrm", bytes), folder.at(name), "--keep-textures", ...options);
  expect(run).toMatchObject({ errors: "", status: 0 });
  expect(modelFileProblem(folder.bytes(name))).toBeNull();
  return folder.model(name);
}

function withSpareLooks(change: (json: Json) => void): Uint8Array {
  return figureWith((json) => {
    json.textures.push({ source: 0 }, { source: 0, name: "Wanted" });
    json.materials.push({ name: "Spare" }, { name: "Wanted" }, { name: "Wanted too" });
    change(json);
  });
}

describe.skipIf(!python)("what a lighter copy renumbers", () => {
  const withThreeShapes = (change: (json: Json) => void): Uint8Array =>
    figureWith((json) => {
      const [mesh] = json.meshes;
      mesh.primitives[0].targets = Array(3).fill({ POSITION: mesh.primitives[0].attributes.POSITION });
      mesh.extras = { targetNames: ["first", "second", "third"] };
      change(json);
    });

  it("takes the weights of shapes along, on the mesh and on its node", () => {
    const { json } = lightened(withThreeShapes((source) => {
      source.meshes[0].weights = [0, 0.5, 0];
      source.nodes.find((node: Json) => node.mesh === 0).weights = [0, 0, 0.25];
    }));
    expect(json.meshes[0].extras.targetNames).toEqual(["second", "third"]);
    expect(json.meshes[0].weights).toEqual([0.5, 0]);
    expect(json.nodes.find((node: Json) => node.mesh === 0).weights).toEqual([0, 0.25]);
  });

  it("takes the shapes of the older VRM along", () => {
    const { json } = lightened(withThreeShapes((source) => {
      asOldVrm(source);
      source.extensions.VRM.blendShapeMaster = { blendShapeGroups: [{ name: "A", presetName: "a", binds: [{ mesh: 0, index: 2, weight: 100 }, { mesh: 0, index: 1, weight: 40 }] }] };
    }));
    const [group] = json.extensions.VRM.blendShapeMaster.blendShapeGroups;
    expect(json.meshes[0].extras.targetNames).toEqual(["second", "third"]);
    expect(group.binds).toEqual([{ mesh: 0, index: 1, weight: 100 }, { mesh: 0, index: 0, weight: 40 }]);
  });

  it("takes the thumbnail of the older VRM along", () => {
    const { json } = lightened(withSpareLooks((source) => {
      asOldVrm(source);
      source.extensions.VRM.meta.texture = source.textures.length - 1;
    }));
    expect(json.textures[json.extensions.VRM.meta.texture].name).toBe("Wanted");
  });

  it("takes the materials of expressions along", () => {
    const { json } = lightened(withSpareLooks((source) => {
      const last = source.materials.length - 1;
      vrm1(source).expressions = { preset: { happy: { materialColorBinds: [{ material: last - 1, type: "color", targetValue: [1, 0, 0, 1] }], textureTransformBinds: [{ material: last }] } } };
    }));
    const { happy } = vrm1(json).expressions.preset;
    expect(json.materials.map((material: Json) => material.name)).not.toContain("Spare");
    expect(json.materials[happy.materialColorBinds[0].material].name).toBe("Wanted");
    expect(json.materials[happy.textureTransformBinds[0].material].name).toBe("Wanted too");
  });

  it("takes the numbers of animations along", () => {
    const [times, turns] = [[0, 1, 2], [0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 1]];
    const model = lightened(withMoreData(figure, (json, add) => {
      const first = json.accessors.length;
      json.accessors.push({ bufferView: add(floats([9, 9])), componentType: FLOAT, count: 2, type: "SCALAR" });
      json.accessors.push({ bufferView: add(floats(times)), componentType: FLOAT, count: 3, type: "SCALAR", min: [0], max: [2] });
      json.accessors.push({ bufferView: add(floats(turns)), componentType: FLOAT, count: 3, type: "VEC4" });
      json.animations = [{ samplers: [{ input: first + 1, output: first + 2 }], channels: [{ sampler: 0, target: { node: 0, path: "rotation" } }] }];
    }));
    const [sampler] = model.json.animations[0].samplers;
    expect(valuesOf(model, sampler.input)).toEqual(times);
    expect(valuesOf(model, sampler.output)).toEqual(turns);
  });
});

describe.skipIf(!python)("a list that names only its changes", () => {
  const count = figureCount();
  const CHANGED = [3, 7];
  const MOVES = [0, 5, 0, 0, -4, 1];

  function figureCount(): number {
    const { json } = readGlb(figure);
    return json.accessors[surfaceOf(json, "Face").attributes.POSITION].count;
  }

  function sparseFace(places: number[], moves: number[], changes = places.length, listed = count): Uint8Array {
    return withMoreData(figure, (json, add: Add) => {
      const sparse = { count: changes, indices: { bufferView: add(shorts(places)), componentType: UNSIGNED_SHORT }, values: { bufferView: add(floats(moves)) } };
      const surface = surfaceOf(json, "Face");
      surface.targets = [{ POSITION: json.accessors.length }];
      json.accessors.push({ componentType: FLOAT, count: listed, type: "VEC3", min: [-9, -9, -9], max: [9, 9, 9], sparse });
      const node = json.nodes.findIndex((entry: Json) => entry.name === "Face");
      vrm1(json).expressions = { preset: { happy: { morphTargetBinds: [{ node, index: 0, weight: 1 }] } } };
    });
  }

  it("gets the least and most of what is left when faces go", () => {
    const model = lightened(sparseFace(CHANGED, MOVES), "--faces", "Face=60");
    const target = model.json.accessors[surfaceOf(model.json, "Face").targets[0].POSITION];
    expect(target.count).toBeLessThan(count);
    expect({ min: target.min, max: target.max }).toEqual({ min: [0, -4, 0], max: [0, 5, 1] });
    expect(target.sparse.count).toBe(CHANGED.length);
  });

  it.each<[string, Uint8Array, RegExp]>([
    ["has too few places", sparseFace([3], MOVES, 2), /reaches past the end of its data block/],
    ["has too few values", sparseFace(CHANGED, MOVES.slice(0, 3), 2), /reaches past the end of its data block/],
    ["has more changes than entries", sparseFace(CHANGED, MOVES, 2, 1), /changed entries of list \d+ are malformed/],
    ["changes an entry that is not there", sparseFace([3, count], MOVES), /changes entries that are not there/],
  ])("is refused when it %s", (_, bytes, words) => {
    const run = runTool("lighter.py", folder.put("sparse.vrm", bytes), folder.at("sparse-copy.vrm"), "--keep-textures", "--faces", "Face=60");
    expect(run).toMatchObject({ errors: "", status: 1, text: expect.stringMatching(words) });
    expect(existsSync(folder.at("sparse-copy.vrm"))).toBe(false);
  });
});

describe.skipIf(!python)("an item", () => {
  it("is in the same place when the weights of its points do not add up to one", () => {
    const halved = withMoreData(figure, (json, add) => {
      const { attributes } = surfaceOf(json, "Jacket");
      const weights = valuesOf(readGlb(figure), attributes.WEIGHTS_0);
      attributes.WEIGHTS_0 = json.accessors.length;
      json.accessors.push({ bufferView: add(floats(weights.map((weight) => weight / 2))), componentType: FLOAT, count: weights.length / 4, type: "VEC4" });
    });
    const [usual, other] = [figure, halved].map((bytes, index) => {
      expect(runTool("outfit.py", folder.put("weights.vrm", bytes), folder.at(`weights-${index}.glb`), "--part", "Jacket").status).toBe(0);
      const model = folder.model(`weights-${index}.glb`);
      return valuesOf(model, model.json.meshes[0].primitives[0].attributes.POSITION);
    });
    expect(other).toHaveLength(usual!.length);
    expect(Math.max(...other!.map((value, index) => Math.abs(value - usual![index]!)))).toBeLessThan(1e-6);
  });

  it("that is too large for ArtyBox is not written", () => {
    const heavy = (megabytes: number): Uint8Array =>
      withMoreData(figure, (json, add) => {
        json.images.push({ bufferView: add(new Uint8Array(megabytes * MB)), mimeType: "image/png" });
        json.textures.push({ source: json.images.length - 1 });
        json.materials[surfaceOf(json, "Jacket").material].emissiveTexture = { index: json.textures.length - 1 };
      });
    expect(runTool("outfit.py", folder.put("heavy.vrm", heavy(31)), folder.at("fits.glb"), "--part", "Jacket").status).toBe(0);
    const run = runTool("outfit.py", folder.put("heavy.vrm", heavy(32)), folder.at("heavy.glb"), "--part", "Jacket");
    expect(run).toMatchObject({ errors: "", status: 1, text: expect.stringContaining("ArtyBox takes items up to 32.0 MB") });
    expect(existsSync(folder.at("heavy.glb"))).toBe(false);
  });

  it.each<[string, (material: Json) => void]>([
    ["itself", (material) => (material.extensions = { ...material.extensions, KHR_materials_clearcoat: {} })],
    ["for a texture", (material) => (material.emissiveTexture = { index: 0, extensions: { KHR_materials_clearcoat: {} } })],
  ])("is not written when its material uses something unknown %s", (_, change) => {
    const source = folder.put("coat.vrm", figureWith((json) => change(json.materials[surfaceOf(json, "Jacket").material])));
    const run = runTool("outfit.py", source, folder.at("coat.glb"), "--part", "Jacket");
    expect(run).toMatchObject({ errors: "", status: 1, text: expect.stringContaining("Its materials use KHR_materials_clearcoat, which ArtyBox does not read.") });
    expect(existsSync(folder.at("coat.glb"))).toBe(false);
  });
});

describe.skipIf(!python)("a picture", () => {
  it("with more pixels than are safe is not opened", () => {
    const outcomeFor = (width: number, height: number): string =>
      runPython(`${FAKE_BLENDER}\nimport picturefile\ntry:\n    picturefile.scaled_picture(bytes.fromhex(sys.argv[1]), (16, 16))\nexcept (Opened, picturefile.PictureError) as error:\n    print(repr(error))`, Buffer.from(pngHeader(width, height)).toString("hex")).text;
    expect(outcomeFor(16384, 8192)).toBe("Opened()\n");
    expect(outcomeFor(16384, 8193)).toBe("PictureError('it is too large to open safely')\n");
  });

  it("whose data is something else too stays as it is", () => {
    const picture = pngHeader(512, 512);
    const source = folder.put("shared.vrm", withMoreData(figure, (json, add) => {
      const view = add(picture);
      json.images[0] = { name: "Shared", bufferView: view, mimeType: "image/png" };
      json.accessors.push({ bufferView: view, componentType: 5121, count: picture.length, type: "SCALAR" });
    }));
    const run = runPython(`${FAKE_BLENDER}\nimport lighter, toolrun\nlines, code = toolrun.outcome(lighter.parser(), lighter.make_lighter, sys.argv[1:])\nprint(*lines, code, sep="\\n")`, source, folder.at("shared-copy.vrm"), "--largest-texture", "256", "--keep-unused");
    expect(run.errors).toBe("");
    expect(run.text).toContain("Texture Shared was left as it is: its data is shared with something else.");
    expect(Array.from(imageBytes(folder.model("shared-copy.vrm"), 0))).toEqual(Array.from(picture));
  });

  it("counts once for each way it is drawn, as in ArtyBox", () => {
    const drawn = (samplers: (number | undefined)[]): Uint8Array =>
      withMoreData(figure, (json, add) => {
        json.samplers = [{}, {}, {}];
        json.images.push({ bufferView: add(pngHeader(8192, 3000)), mimeType: "image/png" });
        for (const sampler of samplers) json.textures.push({ source: json.images.length - 1, ...(sampler === undefined ? {} : { sampler }) });
      });
    for (const [samplers, fits] of [[[0, 0, 0, 0], true], [[0, 1], true], [[0, 1, undefined], false]] as const) {
      const bytes = drawn([...samplers]);
      expect(modelFileProblem(bytes) === null, `${samplers}`).toBe(fits);
      expect(runTool("check.py", folder.put("drawn.vrm", bytes)).text.includes("texture pixels, and ArtyBox takes 67,108,864 (in the browser)"), `${samplers}`).toBe(!fits);
    }
  });
});

describe.skipIf(!python)("a file over 1 GB", () => {
  it("is not read", () => {
    const source = folder.put("large.vrm", figure);
    truncateSync(source, 1024 * MB + 1);
    expect(runTool("check.py", source)).toMatchObject({ errors: "", status: 1, text: expect.stringContaining("It is larger than 1024 MB, so it was not read.") });
    folder.removeFile("large.vrm");
  });
});
