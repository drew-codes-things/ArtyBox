import { linkSync, readFileSync, symlinkSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { modelFileProblem } from "../src/addons/modelguard";
import { DEFAULT_CHARACTER, WorkFolder, asOldVrm, figureWith, python, runPython, runTool, vrm1, withMoreData, type ToolRun } from "./helpers/blender-tools";
import { giveRoomOnABusyMachine } from "./helpers/busy-machine";
import { buildTestFigureVrm, checkModel, encodePng, imageBytes, readAccessor, readGlb, type Json } from "./helpers/made-models";

giveRoomOnABusyMachine();
const folder = new WorkFolder();
afterAll(() => folder.remove());

type Model = ReturnType<typeof readGlb>;

const KEEP = "--keep-textures";
const original = readGlb(new Uint8Array(readFileSync(DEFAULT_CHARACTER)));

function valuesOf(model: Model, index: number): number[] {
  return Array.from(readAccessor(model, index).values);
}

function rowsOf(model: Model, index: number): string[] {
  const { size, values } = readAccessor(model, index);
  return Array.from({ length: values.length / size }, (_, row) => values.slice(row * size, (row + 1) * size).join(" "));
}

function shapeNamesByExpression({ json }: Model): Record<string, string[]> {
  const { preset = {}, custom = {} } = vrm1(json).expressions as Json;
  const namesOf = (expression: Json): string[] => (expression.morphTargetBinds ?? []).map((bind: Json) => json.meshes[json.nodes[bind.node].mesh].extras.targetNames[bind.index]);
  return Object.fromEntries(Object.entries({ ...preset, ...custom }).map(([name, expression]) => [name, namesOf(expression as Json)]));
}

function pictureOf(width: number, height: number): Uint8Array {
  return encodePng({ width, height, channels: 3, colorSpace: "srgb", pixels: new Uint8Array(width * height * 3).fill(120) });
}

let copies = 0;

function lighten(source: string, ...options: string[]): ToolRun & { target: string } {
  copies += 1;
  const target = folder.at(`copy-${copies}.vrm`);
  const run = runTool("lighter.py", source, target, ...options);
  expect(run.errors).toBe("");
  return { ...run, target };
}

function lightened(source: string, ...options: string[]): { model: Model; text: string; bytes: Uint8Array } {
  const { target, status, text } = lighten(source, ...options);
  expect(text).toContain("was not changed.");
  expect(status).toBe(0);
  const bytes = new Uint8Array(readFileSync(target));
  return { model: readGlb(bytes), text, bytes };
}

describe.skipIf(!python)("a lighter copy of the default character", () => {
  let copy: ReturnType<typeof lightened>;

  beforeAll(() => {
    copy = lightened(DEFAULT_CHARACTER, KEEP);
  });

  it("opens in ArtyBox and passes its check", () => {
    expect(modelFileProblem(copy.bytes)).toBeNull();
    expect(checkModel("copy.vrm", copy.bytes).findings).toEqual([]);
  });

  it("leaves out only the shapes no expression uses", () => {
    expect(copy.text).toContain("Left out 43 shapes no expression uses.");
    expect(copy.model.json.meshes[1].primitives.map((surface: Json) => surface.targets.length)).toEqual(Array(7).fill(14));
    expect(shapeNamesByExpression(copy.model)).toEqual(shapeNamesByExpression(original));
    expect(Object.values(shapeNamesByExpression(original)).flat().length).toBeGreaterThan(10);
  });

  it("keeps the numbers of every shape that stays", () => {
    const [before, after] = [original, copy.model].map(({ json }) => json.meshes[1]);
    after.extras.targetNames.forEach((name: string, position: number) => {
      const old = before.primitives[2].targets[before.extras.targetNames.indexOf(name)];
      expect(valuesOf(copy.model, after.primitives[2].targets[position].POSITION), name).toEqual(valuesOf(original, old.POSITION));
    });
  });

  it("keeps faces, weights and textures as they were", () => {
    const surfaces = [original, copy.model].map(({ json }) => json.meshes.flatMap((mesh: Json) => mesh.primitives));
    surfaces[0].forEach((surface: Json, position: number) => {
      const other = surfaces[1][position];
      expect(valuesOf(copy.model, other.indices)).toEqual(valuesOf(original, surface.indices));
      for (const name of Object.keys(surface.attributes)) expect(valuesOf(copy.model, other.attributes[name])).toEqual(valuesOf(original, surface.attributes[name]));
    });
    expect(copy.model.json.images).toHaveLength(19);
    for (const index of original.json.images.keys()) expect(Buffer.from(imageBytes(copy.model, index)).equals(imageBytes(original, index))).toBe(true);
  });

  it("keeps springs, constraints, licence and materials", () => {
    const { VRMC_vrm: before, ...springs } = original.json.extensions;
    const { VRMC_vrm: after, ...keptSprings } = copy.model.json.extensions;
    expect(keptSprings).toEqual(springs);
    for (const key of ["meta", "humanoid", "lookAt", "firstPerson", "specVersion"]) expect(after[key]).toEqual(before[key]);
    expect(copy.model.json.nodes).toEqual(original.json.nodes);
    expect(copy.model.json.materials).toEqual(original.json.materials);
  });

  it("asks for Blender when textures have to be made smaller", () => {
    expect(lighten(DEFAULT_CHARACTER)).toMatchObject({ status: 1, text: expect.stringContaining("Making textures smaller needs Blender.") });
    expect(lighten(DEFAULT_CHARACTER, "--largest-texture", "2048").status).toBe(0);
  });
});

describe.skipIf(!python)("what a lighter copy leaves out", () => {
  function withSpares(change: (json: Json) => void = () => {}): Uint8Array {
    return withMoreData(buildTestFigureVrm(), (json, add) => {
      json.images.unshift({ name: "Spare picture", mimeType: "image/png", bufferView: add(pictureOf(8, 8)) });
      for (const texture of json.textures) texture.source += 1;
      json.textures.unshift({ source: 0 });
      const shift = (value: Json): void => {
        for (const [key, child] of Object.entries(value)) {
          if (key.endsWith("Texture")) (child as Json).index += 1;
          if (typeof child === "object" && child !== null) shift(child as Json);
        }
      };
      json.materials.forEach(shift);
      json.materials.unshift({ name: "Spare", pbrMetallicRoughness: { baseColorTexture: { index: 0 } } });
      for (const mesh of json.meshes) for (const surface of mesh.primitives) if (surface.material !== undefined) surface.material += 1;
      change(json);
    });
  }

  function looks(model: Model): unknown[] {
    const { json } = model;
    return json.meshes.flatMap((mesh: Json) =>
      mesh.primitives.map((surface: Json) => {
        const material = json.materials[surface.material];
        const texture = material.pbrMetallicRoughness.baseColorTexture;
        const old = json.extensions.VRM?.materialProperties?.[surface.material];
        return [mesh.name, material.name, texture && Buffer.from(imageBytes(model, json.textures[texture.index].source)).toString("base64"), old?.name, old && json.textures[old.textureProperties._MainTex].source === json.textures[texture?.index ?? 1].source];
      }),
    );
  }

  it("is a material and a texture no part uses, and every part keeps its look", () => {
    const bytes = withSpares();
    const { model, text } = lightened(folder.put("spares.vrm", bytes), KEEP);
    expect(text).toContain("Left out 1 material nothing uses.");
    expect(text).toContain("Left out 1 texture nothing uses.");
    expect(model.json.materials.map((material: Json) => material.name)).not.toContain("Spare");
    expect(model.json.images.map((image: Json) => image.name)).not.toContain("Spare picture");
    expect(looks(model)).toEqual(looks(readGlb(bytes)));
  });

  it("keeps the older material settings beside their materials", () => {
    const bytes = withSpares((json) => {
      asOldVrm(json);
      json.extensions.VRM.materialProperties = json.materials.map((material: Json) => ({ name: material.name, textureProperties: { _MainTex: material.pbrMetallicRoughness.baseColorTexture?.index ?? 1 } }));
    });
    const { model } = lightened(folder.put("old-spares.vrm", bytes), KEEP);
    expect(model.json.extensions.VRM.materialProperties).toHaveLength(model.json.materials.length);
    expect(looks(model)).toEqual(looks(readGlb(bytes)));
  });

  it("is nothing when that is asked", () => {
    const { model } = lightened(folder.put("keep.vrm", withSpares()), KEEP, "--keep-unused");
    expect(model.json.materials[0].name).toBe("Spare");
    expect(model.json.images[0].name).toBe("Spare picture");
  });

  it("is nothing when the file holds something the tool does not know", () => {
    const strange = { version: 3, material: 0, picks: [{ accessor: 1 }], note: "\u00e9\u4e16" };
    const bytes = withSpares((json) => {
      json.extensionsUsed.push("EXT_made_up");
      json.extensions.EXT_made_up = strange;
    });
    const source = folder.put("strange.vrm", bytes);
    const { model, text } = lightened(source, KEEP);
    expect(text).toContain("It uses EXT_made_up, which this tool does not know, so nothing was left out.");
    const { buffers: _, bufferViews: __, ...rest } = model.json;
    const { buffers: ___, bufferViews: ____, ...before } = readGlb(bytes).json;
    expect(rest).toEqual(before);
    expect(lighten(source, KEEP, "--faces", "Jacket=50")).toMatchObject({ status: 1, text: expect.stringContaining("faces cannot be reduced safely") });
  });

  it("is not a shape that is on from the start or that an animation moves", () => {
    const withShapes = (change: (json: Json) => void): Uint8Array =>
      figureWith((json) => {
        const [mesh] = json.meshes;
        mesh.primitives[0].targets = Array(3).fill({ POSITION: mesh.primitives[0].attributes.POSITION });
        change(json);
      });
    const targetsIn = (bytes: Uint8Array): number | undefined => lightened(folder.put("shapes.vrm", bytes), KEEP).model.json.meshes[0].primitives[0].targets?.length;
    const node = readGlb(buildTestFigureVrm()).json.nodes.findIndex((entry: Json) => entry.mesh === 0);
    expect(targetsIn(withShapes(() => {}))).toBeUndefined();
    expect(targetsIn(withShapes((json) => (json.meshes[0].weights = [0, 0.5, 0])))).toBe(1);
    expect(targetsIn(withShapes((json) => (json.animations = [{ samplers: [], channels: [{ target: { node, path: "weights" } }] }])))).toBe(3);
  });
});

describe.skipIf(!python)("fewer faces", () => {
  const faces = (model: Model): number[] => model.json.meshes.flatMap((mesh: Json) => mesh.primitives.map((surface: Json) => model.json.accessors[surface.indices].count / 3));

  it("come only where they are asked for", () => {
    const { model, text, bytes } = lightened(DEFAULT_CHARACTER, KEEP, "--faces", "HairBack_00_HAIR=60", "--faces", "4=70");
    const [before, after] = [faces(original), faces(model)];
    expect(after[4]).toBeLessThanOrEqual(before[4]! * 0.6);
    expect(after[3]).toBeLessThanOrEqual(before[3]! * 0.7);
    expect(after[3]).toBeGreaterThan(before[3]! * 0.6);
    expect(after.filter((_, index) => index !== 3 && index !== 4)).toEqual(before.filter((_, index) => index !== 3 && index !== 4));
    expect(text).toMatch(/HairBack_00_HAIR in Body: 1,420 to \d+ faces\./);
    expect(modelFileProblem(bytes)).toBeNull();
    expect(checkModel("copy.vrm", bytes).findings).toEqual([]);
  });

  it("leave points where they were, with their own weights and places on the texture", () => {
    const { model } = lightened(DEFAULT_CHARACTER, KEEP, "--faces", "HairBack_00_HAIR=60");
    const pointsOf = (source: Model): string[] => {
      const { attributes } = source.json.meshes[0].primitives[4];
      const lists = ["POSITION", "NORMAL", "TEXCOORD_0", "JOINTS_0", "WEIGHTS_0"].map((name) => rowsOf(source, attributes[name]));
      return lists[0]!.map((_, row) => lists.map((list) => list[row]).join("|"));
    };
    const before = new Set(pointsOf(original));
    const after = pointsOf(model);
    expect(after.length).toBeLessThan(before.size);
    expect(after.every((point) => before.has(point))).toBe(true);
  });

  it("leave every point on an open edge or a seam", () => {
    const { model } = lightened(DEFAULT_CHARACTER, KEEP, "--faces", "HairBack_00_HAIR=20");
    const edgePoints = (source: Model): string[] => {
      const surface = source.json.meshes[0].primitives[4];
      const corners = valuesOf(source, surface.indices);
      const uses = new Map<string, number>();
      corners.forEach((corner, index) => {
        const next = corners[index % 3 === 2 ? index - 2 : index + 1]!;
        const side = [corner, next].sort((a, b) => a - b).join(" ");
        uses.set(side, (uses.get(side) ?? 0) + 1);
      });
      const open = new Set([...uses].filter(([, count]) => count === 1).flatMap(([side]) => side.split(" ").map(Number)));
      const points = rowsOf(source, surface.attributes.POSITION);
      return [...open].map((point) => points[point]!).sort();
    };
    expect(edgePoints(original).length).toBeGreaterThan(50);
    expect(edgePoints(model)).toEqual(edgePoints(original));
  });

  it("leave every point that a face shape moves", () => {
    const { model, text } = lightened(DEFAULT_CHARACTER, KEEP, "--faces", "Face_00_SKIN=10");
    expect(text).toMatch(/Face_00_SKIN in Face: 4,232 to \d,?\d* faces\. Fewer is not possible/);
    const smileOf = (source: Model): string[] => {
      const mesh = source.json.meshes[1];
      const { attributes, targets } = mesh.primitives[2];
      const target = targets[mesh.extras.targetNames.indexOf(shapeNamesByExpression(original).happy![0]!)];
      const [points, moves] = [attributes.POSITION, target.POSITION].map((index) => rowsOf(source, index));
      return points!.map((point, row) => `${point}|${moves![row]}`).filter((row) => !row.endsWith("|0 0 0")).sort();
    };
    expect(smileOf(original).length).toBeGreaterThan(50);
    expect(smileOf(model)).toEqual(smileOf(original));
  });

  it("need a part that is there and a share that makes sense", () => {
    expect(lighten(DEFAULT_CHARACTER, KEEP, "--faces", "Cape=50")).toMatchObject({ status: 1, text: expect.stringContaining("There is no part called Cape.") });
    for (const wish of ["Hair", "Hair=0", "Hair=100", "=50", "Hair=-5"]) expect(lighten(DEFAULT_CHARACTER, KEEP, "--faces", wish).status, wish).toBe(2);
    for (const pixels of ["0", "15", "9000", "x", "-4"]) expect(lighten(DEFAULT_CHARACTER, `--largest-texture=${pixels}`).status, pixels).toBe(2);
  });
});

describe.skipIf(!python)("the original", () => {
  const source = folder.put("mine.vrm", buildTestFigureVrm());
  const before = readFileSync(source);

  it("is never written over, whatever name leads to it", () => {
    symlinkSync(source, folder.at("link.vrm"));
    linkSync(source, folder.at("hard.vrm"));
    for (const target of [source, folder.at("link.vrm"), folder.at("hard.vrm"), `${folder.path}/./mine.vrm`]) {
      const run = runTool("lighter.py", source, target, KEEP);
      expect(run, target).toMatchObject({ errors: "", status: 1, text: expect.stringContaining("The new file is the original.") });
      expect(readFileSync(source).equals(before)).toBe(true);
    }
  });

  it("is not the only file that is safe: no other file is written over", () => {
    const other = folder.put("other.vrm", "something else");
    symlinkSync(folder.at("not-there.vrm"), folder.at("dangling.vrm"));
    for (const target of [other, folder.at("dangling.vrm")]) expect(runTool("lighter.py", source, target, KEEP), target).toMatchObject({ errors: "", status: 1, text: expect.stringContaining("Nothing is ever written over") });
    expect(readFileSync(other, "utf8")).toBe("something else");
    expect(() => readFileSync(folder.at("not-there.vrm"))).toThrow();
  });

  it("and other files are safe even when one appears at the last moment", () => {
    const late = folder.put("late.vrm", "just arrived");
    const run = runPython("import glbfile\ntry:\n    glbfile.write_new_file(sys.argv[1], b'new')\nexcept glbfile.ModelFileError as error:\n    print(error)", late);
    expect(run).toMatchObject({ errors: "", text: expect.stringContaining("The new file could not be written: File exists.") });
    expect(readFileSync(late, "utf8")).toBe("just arrived");
  });

  it("needs a new name that ends in .vrm, in a folder that is there", () => {
    expect(runTool("lighter.py", source, folder.at("copy.png"), KEEP)).toMatchObject({ status: 1, text: expect.stringContaining("must end in .vrm") });
    expect(runTool("lighter.py", source, folder.at("none/copy.vrm"), KEEP)).toMatchObject({ status: 1, text: expect.stringContaining("folder for the new file is not there") });
    expect(runTool("lighter.py", source)).toMatchObject({ errors: "", status: 2 });
  });
});

describe.skipIf(!python)("the licence", () => {
  const withMeta = (field: string, value: unknown) => (json: Json) => void (vrm1(json).meta[field] = value);
  const withOldLicence = (licenseName: unknown) => (json: Json) => asOldVrm(json, { title: "Old", author: "Robin", licenseName });
  const bothParts = (json: Json): void => {
    const part = vrm1(json);
    asOldVrm(json, { licenseName: "CC_BY_ND" });
    json.extensions.VRMC_vrm = part;
    json.extensionsUsed.push("VRMC_vrm");
  };

  it.each([
    ["prohibits changes", withMeta("modification", "prohibited")],
    ["does not mention changes, which VRM 1.0 counts as no", (json: Json) => void delete vrm1(json).meta.modification],
    ["gives an answer that does not exist", withMeta("modification", "sure")],
    ["gives an answer that is not text", withMeta("modification", ["allowModification"])],
    ["is a no derivatives licence", withOldLicence("CC_BY_ND")],
    ["is a non-commercial no derivatives licence", withOldLicence("CC_BY_NC_ND")],
    ["differs between the two VRM parts", bothParts],
  ])("stops every changed copy when it %s", (_, change) => {
    const source = folder.put("licence.vrm", figureWith(change));
    const refused = { errors: "", status: 1, text: expect.stringContaining("The licence in the file forbids changed copies") };
    expect(runTool("lighter.py", source, folder.at("no.vrm"), KEEP, "--i-may-change-it")).toMatchObject(refused);
    expect(runTool("outfit.py", source, folder.at("no.glb"), "--part", "Jacket", "--i-may-change-it")).toMatchObject(refused);
    for (const name of ["no.vrm", "no.glb"]) expect(() => readFileSync(folder.at(name))).toThrow();
  });

  it.each(["Other", "Redistribution_Prohibited", undefined])("needs a word from the person when it is %s", (name) => {
    const source = folder.put("unclear.vrm", figureWith(withOldLicence(name)));
    expect(lighten(source, KEEP)).toMatchObject({ status: 1, text: expect.stringContaining("does not clearly allow changed copies") });
    expect(lighten(source, KEEP, "--i-may-change-it").status).toBe(0);
  });

  it.each(["CC0", "CC_BY", "CC_BY_NC_SA"])("allows a copy when it is %s", (name) => {
    expect(lighten(folder.put("free.vrm", figureWith(withOldLicence(name))), KEEP).status).toBe(0);
  });
});
