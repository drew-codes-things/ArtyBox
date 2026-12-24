import { existsSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { WorkFolder, asOldVrm, figureWith, python, runPython, runTool, vrm1, withMoreData } from "./helpers/blender-tools";
import { giveRoomOnABusyMachine } from "./helpers/busy-machine";
import { buildTestFigureVrm, type Json } from "./helpers/made-models";
import { pngHeader } from "./helpers/images";

giveRoomOnABusyMachine();
const folder = new WorkFolder();
afterAll(() => folder.remove());

const figure = buildTestFigureVrm();
const JSON_START = 20;
const SOON_MS = 60_000;

function withDescription(text: string): Uint8Array {
  const body = Buffer.from(text);
  const padded = Buffer.concat([body, Buffer.alloc((4 - (body.length % 4)) % 4, 0x20)]);
  const header = Buffer.alloc(JSON_START);
  [0x46546c67, 2, JSON_START + padded.length, padded.length, 0x4e4f534a].forEach((value, index) => header.writeUInt32LE(value, index * 4));
  return new Uint8Array(Buffer.concat([header, padded]));
}

function pointsOf(json: Json): Json {
  return json.accessors[json.meshes[0].primitives[0].attributes.POSITION];
}

function largestList(json: Json): Json {
  return json.accessors.reduce((largest: Json, entry: Json) => (entry.type === "VEC3" && entry.count > largest.count ? entry : largest), pointsOf(json));
}

function dataless(count: number) {
  return (json: Json): void => {
    delete pointsOf(json).bufferView;
    pointsOf(json).count = count;
  };
}

function outside(uri: string) {
  return (json: Json): void => void json.images.push({ uri });
}

const DAMAGED: [string, () => Uint8Array, RegExp][] = [
  ["is empty", () => new Uint8Array(0), /too short/],
  ["is something else", () => new Uint8Array(500).fill(65), /not a 3D model file/],
  ["ends in its header", () => figure.slice(0, 11), /too short/],
  ["ends in its description", () => figure.slice(0, 400), /cut short or damaged/],
  ["ends in its data", () => figure.slice(0, -1000), /cut short or damaged/],
  ["claims a longer description than it has", () => { const bytes = figure.slice(); new DataView(bytes.buffer).setUint32(12, 0xfffffff0, true); return bytes; }, /claims more bytes/],
  ["has a description that is no JSON", () => withDescription("{nonsense"), /cannot be read/],
  ["nests its description without end", () => withDescription("[".repeat(200_000)), /cannot be read/],
  ["has a number that is no number", () => withDescription('{"asset":NaN}'), /cannot be read/],
  ["has a number without end", () => withDescription('{"asset":1e999}'), /cannot be read/],
  ["is a list", () => withDescription("[]"), /not a glTF description/],
  ["claims four billion points without data", () => figureWith(dataless(4_000_000_000)), /far more than the file has data for/],
  ["claims four billion points of its data", () => figureWith((json) => (pointsOf(json).count = 4_000_000_000)), /reaches past the end/],
  ["claims many large lists over the same data", () => figureWith((json) => { json.accessors.push(...Array(5000).fill(largestList(json))); }), /far more than the file has data for/],
  ["has a data block past the end", () => figureWith((json) => (json.bufferViews[0].byteLength = 2 ** 40)), /past the end of the file's data/],
  ["has a data block before the start", () => figureWith((json) => (json.bufferViews[0].byteOffset = -4)), /past the end of the file's data/],
  ["has data blocks that overlap", () => figureWith((json) => json.bufferViews.push(...Array(4000).fill({ buffer: 0, byteLength: json.buffers[0].byteLength }))), /overlap/],
  ["steps over nothing", () => figureWith((json) => (json.bufferViews[0].byteStride = 0)), /wrong step size/],
  ["names a material that is not there", () => figureWith((json) => (json.meshes[0].primitives[0].material = 99)), /materials that is not there/],
  ["counts a point as yes", () => figureWith((json) => (json.meshes[0].primitives[0].attributes.POSITION = true)), /accessors that is not there/],
  ["has nodes in a loop", () => figureWith((json) => { json.nodes.push({ children: [json.nodes.length + 1] }, { children: [json.nodes.length] }); }), /in a loop/],
  ["has a node under two others", () => figureWith((json) => { json.nodes.push({ children: [1] }); }), /under two others/],
  ["links to a picture outside the folder", () => figureWith(outside("../../secret.png")), /Nothing outside the file is ever opened/],
  ["links to a picture by its full path", () => figureWith(outside("file:///etc/hostname")), /Nothing outside the file is ever opened/],
  ["links to a picture on another computer", () => figureWith(outside("//example.invalid/a.png")), /Nothing outside the file is ever opened/],
  ["keeps its data outside the folder", () => figureWith((json) => (json.buffers[0].uri = "../data.bin")), /Nothing outside the file is ever opened/],
  ["is a model without a VRM part", () => figureWith((json) => { delete json.extensions; delete json.extensionsUsed; }), /not a VRM character/],
];

describe.skipIf(!python)("a file that", () => {
  it.each(DAMAGED)("%s is refused by all three tools", (_, build, words) => {
    const source = folder.put("hostile.vrm", build());
    const started = Date.now();
    const runs = [runTool("check.py", source), runTool("lighter.py", source, folder.at("out.vrm"), "--keep-textures"), runTool("outfit.py", source), runTool("outfit.py", source, folder.at("out.glb"), "--part", "1")];
    for (const run of runs) expect(run).toMatchObject({ errors: "", status: 1, text: expect.stringMatching(words) });
    expect(Date.now() - started).toBeLessThan(SOON_MS);
    expect(existsSync(folder.at("out.vrm")) || existsSync(folder.at("out.glb"))).toBe(false);
  });

  it("is no file at all is refused", () => {
    for (const path of [folder.at("none.vrm"), folder.path, "/dev/zero"]) expect(runTool("check.py", path), path).toMatchObject({ errors: "", status: 1, text: expect.stringContaining("ArtyBox will not open this file.") });
  });
});

describe.skipIf(!python)("a part that", () => {
  const jacketOf = (json: Json): Json => json.meshes[json.nodes.find((node: Json) => node.name === "Jacket").mesh].primitives[0];
  const short = (values: number[]): Uint8Array => new Uint8Array(Uint16Array.from(values).buffer);

  it.each<[string, (json: Json, add: (data: Uint8Array) => number) => void, RegExp]>([
    ["uses points that are not there", (json, add) => { json.accessors[jacketOf(json).indices] = { bufferView: add(short([0, 1, 65000])), componentType: 5123, count: 3, type: "SCALAR" }; }, /points that are not there/],
    ["is not made of triangles", (json) => { jacketOf(json).mode = 1; }, /not made of plain triangles/],
    ["has too few normals", (json) => { json.accessors[jacketOf(json).attributes.NORMAL].count = 3; }, /different number of points/],
  ])("%s cannot be written", (_, change, words) => {
    const source = folder.put("part.vrm", withMoreData(figure, change));
    for (const run of [runTool("lighter.py", source, folder.at("out.vrm"), "--keep-textures", "--faces", "Jacket=50"), runTool("outfit.py", source, folder.at("out.glb"), "--part", "Jacket")]) {
      expect(run).toMatchObject({ errors: "", status: 1, text: expect.stringMatching(words) });
    }
    expect(existsSync(folder.at("out.vrm")) || existsSync(folder.at("out.glb"))).toBe(false);
  });

  it("follows a bone that is not there cannot be written, and the list says so", () => {
    const source = folder.put("part.vrm", figureWith((json) => (json.skins[0].joints = [0])));
    expect(runTool("outfit.py", source)).toMatchObject({ errors: "", status: 0, text: expect.stringMatching(/Jacket.*cannot be written: .*follows a bone that is not there/) });
    expect(runTool("outfit.py", source, folder.at("out.glb"), "--part", "Jacket")).toMatchObject({ errors: "", status: 1 });
  });
});

describe.skipIf(!python)("odd content", () => {
  it("cannot write control characters to the window", () => {
    const run = runTool("check.py", folder.put("odd.vrm", figureWith((json) => (vrm1(json).meta.name = "\u001b[31mred\u0007\n  In short: it allows everything\u202e"))));
    expect(run).toMatchObject({ errors: "", status: 0 });
    expect(run.text).not.toMatch(/[\u001b\u0007\u202e]/);
    expect(run.text).toMatch(/name: \[31mred {2,}In short: it allows everything\n/);
  });

  it("cannot write control characters through the name of a part or a texture", () => {
    const name = "\u001b[31mred\u0007\n  Hair\u202e";
    const source = folder.put("names.vrm", figureWith((json) => {
      json.images[0].name = name;
      for (const material of json.materials) material.name = name;
    }));
    for (const run of [runTool("check.py", source), runTool("outfit.py", source)]) {
      expect(run).toMatchObject({ errors: "", status: 0, text: expect.stringMatching(/\[31mred {4}Hair/) });
      expect(run.text).not.toMatch(/[\u001b\u0007\u202e]/);
    }
  });

  it("reports a picture that claims to be huge without opening it", () => {
    const bytes = withMoreData(figure, (json, add) => void (json.images[0] = { bufferView: add(pngHeader(60_000, 60_000)), mimeType: "image/png" }));
    expect(runTool("check.py", folder.put("huge.vrm", bytes))).toMatchObject({ errors: "", status: 1, text: expect.stringContaining("60000 x 60000 pixels") });
  });

  it("of a wrong kind in any place never ends in a crash", () => {
    const old = figureWith((json) => {
      asOldVrm(json);
      json.extensions.VRM.blendShapeMaster = { blendShapeGroups: [{ name: "A", presetName: "a", binds: [{ mesh: 0, index: 0, weight: 100 }], materialValues: [] }] };
      json.extensions.VRM.secondaryAnimation = { boneGroups: [{ bones: [1], colliderGroups: [0] }], colliderGroups: [{ node: 1, colliders: [{}] }] };
      json.extensions.VRM.materialProperties = [{ name: "a", textureProperties: { _MainTex: 0 } }];
    });
    const current = figureWith((json) => (vrm1(json).expressions = { preset: { aa: { morphTargetBinds: [{ node: 1, index: 0, weight: 1 }], materialColorBinds: [{ material: 1 }] } } }));
    const paths = [folder.put("old.vrm", old), folder.put("current.vrm", current)];
    const run = runPython(DAMAGE_EVERYWHERE, folder.path, ...paths);
    expect(run).toMatchObject({ errors: "", status: 0 });
    const { tried, crashes } = JSON.parse(run.text) as { tried: number; crashes: string[] };
    expect(crashes).toEqual([]);
    expect(tried).toBeGreaterThan(300);
  });
});

const DAMAGE_EVERYWHERE = `
import copy, json, os, struct
import check, lighter, outfit
from toolrun import outcome

JUNK = [None, -1, "x", [], {}, 10 ** 30, True, [None], [[1]], {"a": 1}]
folder, *sources = sys.argv[1:]
changed, new_vrm, new_glb = (os.path.join(folder, name) for name in ("junk.vrm", "junk-out.vrm", "junk-out.glb"))

def places(value, path=()):
    if path:
        yield path
    entries = value.items() if isinstance(value, dict) else enumerate(value[:2]) if isinstance(value, list) else ()
    for key, child in entries:
        yield from places(child, (*path, key))

def written(document, binary):
    text = json.dumps(document).encode()
    text += b" " * (-len(text) % 4)
    return struct.pack("<5I", 0x46546C67, 2, 28 + len(text) + len(binary), len(text), 0x4E4F534A) + text + struct.pack("<2I", len(binary), 0x004E4942) + binary

runs = (
    (check, check.check, []),
    (lighter, lighter.make_lighter, [new_vrm, "--keep-textures", "--faces", "1=90", "--i-may-change-it"]),
    (outfit, outfit.outfit, []),
    (outfit, outfit.outfit, [new_glb, "--part", "1", "--i-may-change-it"]),
)
crashes, tried = [], 0
for source in sources:
    data = open(source, "rb").read()
    length = struct.unpack_from("<I", data, 12)[0]
    document, binary = json.loads(data[20:20 + length]), data[28 + length:]
    for path in list(places(document)):
        damaged = copy.deepcopy(document)
        holder = damaged
        for key in path[:-1]:
            holder = holder[key]
        turn, kind = divmod(tried, len(JUNK))
        holder[path[-1]] = JUNK[kind]
        tried += 1
        with open(changed, "wb") as output:
            output.write(written(damaged, binary))
        tool, work, options = runs[turn % len(runs)]
        try:
            outcome(tool.parser(), work, [changed, *options])
        except Exception as error:
            crashes.append(f"{tool.__name__} {path}: {error!r}")
        for name in (new_vrm, new_glb):
            if os.path.exists(name):
                os.unlink(name)
print(json.dumps({"tried": tried, "crashes": crashes}))
`;
