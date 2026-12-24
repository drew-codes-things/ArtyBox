import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { modelFileProblem } from "../src/addons/modelguard";
import { DEFAULT_CHARACTER, TOOLS, TOOL_NAMES, WorkFolder, canMountSmallDisk, figureWith, hasBlender, runBlender, runBlenderAfter, runBlenderWithSmallDisk, vrm1, withMoreData } from "./helpers/blender-tools";
import { giveRoomOnABusyMachine } from "./helpers/busy-machine";
import { pngHeader } from "./helpers/images";
import { buildTestFigureVrm, checkModel, decodePng, encodePng, imageBytes, readGlb, type Json } from "./helpers/made-models";

giveRoomOnABusyMachine();
const folder = new WorkFolder();
afterAll(() => folder.remove());

const SIDE = 64;
const CLEAR_RED = [200, 40, 20, 0];
const SOLID_BLUE = [10, 60, 220, 255];
const HALF_OF_EACH = [105, 50, 120, 127];
const CLEAR_COLUMNS = 30;
const HALF_CLEAR_RED = [200, 40, 20, 128];
const THIN_BLUE = [10, 60, 220, 6];
const RGBA_CHANNELS = 4;
const TWICE_IN_16_BITS = 257;

function pngChunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type), data]);
  const ends = [Buffer.alloc(4), Buffer.alloc(4)] as const;
  ends[0].writeUInt32BE(data.length);
  ends[1].writeUInt32BE(crc32(body));
  return Buffer.concat([ends[0], body, ends[1]]);
}

function sixteenBitColumns(colours: number[][]): Uint8Array {
  const channels = colours[0]!.length;
  const header = Buffer.from(pngHeader(SIDE, SIDE)).subarray(16, 29);
  header[8] = 16;
  header[9] = channels === RGBA_CHANNELS ? 6 : 2;
  const row = Buffer.alloc(1 + SIDE * channels * 2);
  for (let x = 0; x < SIDE; x += 1) colours[Math.floor((x * colours.length) / SIDE)]!.forEach((value, channel) => row.writeUInt16BE(value * TWICE_IN_16_BITS, 1 + (x * channels + channel) * 2));
  const rows = deflateSync(Buffer.concat(Array<Buffer>(SIDE).fill(row)));
  return new Uint8Array(Buffer.concat([Buffer.from(pngHeader(1, 1)).subarray(0, 8), pngChunk("IHDR", header), pngChunk("IDAT", rows), pngChunk("IEND", Buffer.alloc(0))]));
}

function sixteenBitRow(bytes: Uint8Array, width: number, channels: number): number[][] {
  const reader = `import bpy, json, sys
data = open(sys.argv[-1], "rb").read()
picture = bpy.data.images.new("read", 1, 1)
picture.pack(data=data, data_len=len(data))
picture.source = "FILE"
picture.colorspace_settings.is_data = True
print("ROW", json.dumps([picture.is_float, picture.size[0], picture.channels, list(picture.pixels[:picture.size[0] * picture.channels])]))
`;
  folder.put("written.png", bytes);
  const run = runBlender(folder.put("reader.py", reader), folder.at("written.png"));
  const [isFloat, readWidth, readChannels, numbers] = JSON.parse(run.text.split("ROW ")[1]!.split("\n")[0]!) as [boolean, number, number, number[]];
  expect([isFloat, readWidth, bytes[24], bytes[25]]).toEqual([true, width, 16, channels === RGBA_CHANNELS ? 6 : 2]);
  return Array.from({ length: width }, (_, x) => numbers.slice(x * readChannels, x * readChannels + channels).map((value) => Math.round(value * 255)));
}

function halves(): Uint8Array {
  const pixels = Uint8Array.from({ length: SIDE * SIDE * 4 }, (_, index) => (Math.floor(index / 4) % SIDE < CLEAR_COLUMNS ? CLEAR_RED : SOLID_BLUE)[index % 4]!);
  return encodePng({ width: SIDE, height: SIDE, channels: 4, colorSpace: "srgb", pixels });
}

describe.skipIf(!hasBlender)("inside Blender without a window", () => {
  let copy: ReturnType<typeof readGlb>;
  let bytes: Uint8Array;
  let text: string;

  beforeAll(() => {
    const run = runBlender(join(TOOLS, "lighter.py"), DEFAULT_CHARACTER, folder.at("copy.vrm"), "--largest-texture", "512");
    expect(run.status, run.text + run.errors).toBe(0);
    text = run.text;
    bytes = new Uint8Array(readFileSync(folder.at("copy.vrm")));
    copy = readGlb(bytes);
  });

  it("a lighter copy has smaller textures of the same shape, and ArtyBox takes it", () => {
    const original = readGlb(new Uint8Array(readFileSync(DEFAULT_CHARACTER)));
    for (const index of original.json.images.keys()) {
      const [before, after] = [original, copy].map((model) => decodePng(imageBytes(model, index)));
      const share = Math.min(1, 512 / Math.max(before!.width, before!.height));
      expect([after!.width, after!.height]).toEqual([before!.width * share, before!.height * share]);
    }
    expect(text).toContain("Texture Body_00: 2048 x 2048 to 512 x 512 pixels.");
    expect(bytes.length).toBeLessThan(readFileSync(DEFAULT_CHARACTER).length / 2);
    expect(modelFileProblem(bytes)).toBeNull();
    expect(checkModel("copy.vrm", bytes).findings).toEqual([]);
  });

  it("a smaller texture keeps its colours, also where it is see-through, and a broken one stays as it is", () => {
    const broken = pngHeader(64, 64);
    const source = withMoreData(buildTestFigureVrm(), (json, add) => {
      json.images[0] = { name: "Halves", bufferView: add(halves()), mimeType: "image/png" };
      json.images[1] = { name: "Broken", bufferView: add(broken), mimeType: "image/png" };
    });
    const run = runBlender(join(TOOLS, "lighter.py"), folder.put("halves.vrm", source), folder.at("halves-copy.vrm"), "--largest-texture", "16", "--keep-unused");
    expect(run.status, run.text + run.errors).toBe(0);
    const model = folder.model("halves-copy.vrm");
    const { width, height, channels, pixels } = decodePng(imageBytes(model, 0));
    expect([width, height, channels]).toEqual([16, 16, 4]);
    expect(Array.from(pixels.slice(0, 4))).toEqual(CLEAR_RED);
    expect(Array.from(pixels.slice(7 * 4, 8 * 4))).toEqual(HALF_OF_EACH);
    expect(Array.from(pixels.slice(15 * 4, 16 * 4))).toEqual(SOLID_BLUE);
    expect(Array.from(imageBytes(model, 1))).toEqual(Array.from(broken));
    expect(run.text).toContain("Texture Broken was left as it is: it is damaged.");
  });

  it("a texture with 16 bits a colour keeps its colours too, where it is see-through and where it is not", () => {
    const colours = [CLEAR_RED, HALF_CLEAR_RED, SOLID_BLUE, THIN_BLUE];
    const source = withMoreData(buildTestFigureVrm(), (json, add) => {
      json.images[0] = { name: "Deep", bufferView: add(sixteenBitColumns(colours)), mimeType: "image/png" };
      json.images[1] = { name: "Deep without alpha", bufferView: add(sixteenBitColumns(colours.map((colour) => colour.slice(0, 3)))), mimeType: "image/png" };
    });
    const run = runBlender(join(TOOLS, "lighter.py"), folder.put("deep.vrm", source), folder.at("deep-copy.vrm"), "--largest-texture", "16", "--keep-unused");
    expect(run.status, run.text + run.errors).toBe(0);
    const model = folder.model("deep-copy.vrm");
    for (const [index, channels] of [4, 3].entries()) {
      const rows = sixteenBitRow(imageBytes(model, index), 16, channels);
      for (const [column, colour] of colours.entries()) for (const [channel, value] of rows[column * 4 + 1]!.entries()) expect(Math.abs(value - colour[channel]!), `${column} ${channel}`).toBeLessThanOrEqual(1);
    }
  });

  it("a JPEG stays a JPEG", () => {
    const maker = folder.put("maker.py", `import sys, bpy
picture = bpy.data.images.new("made", 64, 32)
picture.file_format = "JPEG"
picture.save(filepath=sys.argv[-1])
`);
    expect(runBlender(maker, folder.at("made.jpg")).status).toBe(0);
    const source = withMoreData(buildTestFigureVrm(), (json, add) => void (json.images[0] = { name: "Photo", bufferView: add(new Uint8Array(readFileSync(folder.at("made.jpg")))), mimeType: "image/jpeg" }));
    const run = runBlender(join(TOOLS, "lighter.py"), folder.put("photo.vrm", source), folder.at("photo-copy.vrm"), "--largest-texture", "32", "--keep-unused");
    expect(run.text).toContain("Texture Photo: 64 x 32 to 32 x 16 pixels.");
    expect(Array.from(imageBytes(folder.model("photo-copy.vrm"), 0).slice(0, 2))).toEqual([0xff, 0xd8]);
    expect(modelFileProblem(new Uint8Array(readFileSync(folder.at("photo-copy.vrm"))))).toBeNull();
    expect(runBlender(join(TOOLS, "check.py"), folder.at("photo-copy.vrm")).text).toContain("Photo: 32 x 16 pixels");
  });

  it("the check and the outfit tool run too, and a refusal is not a success", () => {
    const checked = runBlender(join(TOOLS, "check.py"), DEFAULT_CHARACTER);
    expect(checked).toMatchObject({ status: 0, text: expect.stringContaining("default.vrm: VRM 1.0") });
    const wrote = runBlender(join(TOOLS, "outfit.py"), DEFAULT_CHARACTER, folder.at("hair.glb"), "--part", "Hair");
    expect(wrote).toMatchObject({ status: 0, text: expect.stringContaining("Wrote hair.glb") });
    const locked = folder.put("locked.vrm", figureWith((json: Json) => (vrm1(json).meta.modification = "prohibited")));
    expect(runBlender(join(TOOLS, "lighter.py"), locked, folder.at("no.vrm"))).toMatchObject({ status: 1, text: expect.stringContaining("forbids changed copies") });
  });
});

describe.skipIf(!hasBlender)("a temporary folder in Blender", () => {
  const refused = { status: 1, text: expect.stringContaining("A smaller texture could not be saved whole in the temporary folder, which is full or cannot be used.\nNothing was written.\n") };

  it.skipIf(!canMountSmallDisk)("that is full ends the work, and no new file is left", () => {
    mkdirSync(folder.at("small"));
    const run = runBlenderWithSmallDisk(folder.at("small"), 20, join(TOOLS, "lighter.py"), DEFAULT_CHARACTER, folder.at("cut.vrm"), "--largest-texture", "512");
    expect(run).toMatchObject(refused);
    expect(run.text).not.toContain("Wrote");
    expect(existsSync(folder.at("cut.vrm"))).toBe(false);
  });

  it("that cannot be used ends the work in plain words", () => {
    const run = runBlenderAfter(`import tempfile; tempfile.tempdir = ${JSON.stringify(folder.at("none"))}`, join(TOOLS, "lighter.py"), DEFAULT_CHARACTER, folder.at("unsaved.vrm"), "--largest-texture", "512");
    expect(run).toMatchObject(refused);
    expect(run.errors).not.toContain("Traceback");
    expect(existsSync(folder.at("unsaved.vrm"))).toBe(false);
  });

  it("is not blamed for a mistake in the tool, which is no success either", () => {
    const run = runBlenderAfter("import json; json.loads = None", join(TOOLS, "check.py"), DEFAULT_CHARACTER);
    expect(run).toMatchObject({ status: 1, errors: expect.stringContaining("Traceback"), text: expect.stringContaining("The tool stopped because of a mistake in it.") });
  });
});

describe.skipIf(!hasBlender)("in Blender's text editor", () => {
  it("each tool runs with the names typed at its top, shows its report and leaves Blender open", () => {
    const typed = folder.put(
      "typed.py",
      `import sys, bpy
folder, source, character, *tools = sys.argv[sys.argv.index("--") + 1:]
new_files = {"lighter.py": "typed.vrm", "outfit.py": ""}
for tool in tools:
    text = bpy.data.texts.load(folder + "/" + tool)
    code = text.as_string().replace('FILE = ""', f"FILE = {character!r}", 1)
    if new_files.get(tool):
        code = code.replace('NEW_FILE = ""', f"NEW_FILE = {source + '/' + new_files[tool]!r}", 1).replace("OPTIONS = []", 'OPTIONS = ["--keep-textures"]', 1)
    text.from_string(code)
    with bpy.context.temp_override(edit_text=text):
        print(tool, bpy.ops.text.run_script())
    print("REPORT", bpy.data.texts["ArtyBox report"].as_string())
print("STILL OPEN")
`,
    );
    const run = runBlender(typed, TOOLS, folder.path, DEFAULT_CHARACTER, ...TOOL_NAMES);
    expect(run.errors).not.toContain("Traceback");
    expect(run.text).toContain("REPORT default.vrm: VRM 1.0");
    expect(run.text).toContain("REPORT Wrote typed.vrm. default.vrm was not changed.");
    expect(run.text).toContain("REPORT default.vrm: parts to wear");
    expect(run.text).toContain("STILL OPEN");
    expect(modelFileProblem(new Uint8Array(readFileSync(folder.at("typed.vrm"))))).toBeNull();
  });
});
