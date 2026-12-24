import { crc32, deflateSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { MAX_TEXTURE_SIDE } from "../src/addons/modelguard";

const PNG_SCRIPT = "../scripts/png.mjs";
interface PixelImage {
  width: number;
  height: number;
  channels: number;
  colorSpace: "srgb" | "linear";
  pixels: Uint8Array;
}
const { decodePng, encodePng, MAX_PNG_SIDE } = (await import(PNG_SCRIPT)) as { decodePng(bytes: Uint8Array): PixelImage; encodePng(image: PixelImage): Uint8Array; MAX_PNG_SIDE: number };

const TEXTURES_SCRIPT = "../scripts/textures.mjs";
interface TextureOptions {
  kind?: string;
  color?: string;
  accent?: string;
  seed?: number;
  size?: number;
}
type Maker = (options?: TextureOptions) => PixelImage;
const { skinTexture, weaveTexture, weaveNormalTexture, patternTexture, faceTexture, linearColor, WEAVES, PATTERNS } = (await import(TEXTURES_SCRIPT)) as {
  skinTexture: Maker;
  weaveTexture: Maker;
  weaveNormalTexture: Maker;
  patternTexture: Maker;
  faceTexture: Maker;
  linearColor(hex: string): number[];
  WEAVES: string[];
  PATTERNS: string[];
};

const SEEDED: [string, (seed: number) => PixelImage][] = [
  ["skin", (seed) => skinTexture({ seed })],
  ...WEAVES.map((kind): [string, (seed: number) => PixelImage] => [`${kind} weave`, (seed) => weaveTexture({ kind, seed })]),
  ...PATTERNS.map((kind): [string, (seed: number) => PixelImage] => [kind, (seed) => patternTexture({ kind, seed })]),
  ["face", (seed) => faceTexture({ seed })],
];

function chunkTypes(png: Uint8Array): string[] {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const types: string[] = [];
  for (let offset = 8; offset < png.length; offset += 12 + view.getUint32(offset)) types.push(new TextDecoder().decode(png.subarray(offset + 4, offset + 8)));
  return types;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, check]);
}

function greyHeader(width: number, height: number): Buffer {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0);
  data.writeUInt32BE(height, 4);
  data[8] = 8;
  return pngChunk("IHDR", data);
}

function pngOf(...chunks: Buffer[]): Uint8Array {
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ...chunks, pngChunk("IEND", new Uint8Array(0))]));
}

function pixelAt(image: PixelImage, x: number, y: number): number[] {
  const at = (y * image.width + x) * image.channels;
  return [...image.pixels.subarray(at, at + image.channels)];
}

function linearAverage(image: PixelImage): number[] {
  const totals = [0, 0, 0];
  for (let at = 0; at < image.pixels.length; at += image.channels) {
    for (let channel = 0; channel < 3; channel += 1) {
      const value = image.pixels[at + channel]! / 255;
      totals[channel]! += value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    }
  }
  return totals.map((total) => total / (image.width * image.height));
}

describe("textures made by code", () => {
  for (const [name, make] of SEEDED) {
    it(`gives the same ${name} PNG for the same seed and another one for another seed`, () => {
      const first = Buffer.from(encodePng(make(7)));
      expect(first.equals(Buffer.from(encodePng(make(7))))).toBe(true);
      expect(first.equals(Buffer.from(encodePng(make(8))))).toBe(false);
    });
  }

  it("gives each weave and each pattern its own look", () => {
    const all = [...WEAVES.map((kind) => weaveTexture({ kind })), ...PATTERNS.map((kind) => patternTexture({ kind }))];
    expect(new Set(all.map((image) => Buffer.from(image.pixels).toString("base64"))).size).toBe(WEAVES.length + PATTERNS.length);
  });

  it("keeps the asked colour as the average light, so it was mixed as light and stored as sRGB", () => {
    for (const image of [weaveTexture({ kind: "twill", color: "#808080" }), skinTexture({ color: "#808080" })]) {
      linearAverage(image).forEach((channel, index) => expect(Math.abs(channel / linearColor("#808080")[index]! - 1)).toBeLessThan(0.05));
    }
  });

  it("marks colour pictures as sRGB and leaves surface pictures unmarked", () => {
    for (const [, make] of SEEDED) expect(chunkTypes(encodePng(make(1)))).toContain("sRGB");
    for (const kind of WEAVES) expect(chunkTypes(encodePng(weaveNormalTexture({ kind })))).not.toContain("sRGB");
  });

  it("stores surface directions of length one that point out of the cloth", () => {
    for (const kind of WEAVES) {
      const image = weaveNormalTexture({ kind });
      for (let at = 0; at < image.pixels.length; at += 3) {
        const [x, y, z] = [0, 1, 2].map((part) => (image.pixels[at + part]! / 255) * 2 - 1) as [number, number, number];
        expect(Math.hypot(x, y, z)).toBeCloseTo(1, 1);
        expect(z).toBeGreaterThan(0);
      }
    }
  });

  it("repeats skin without a seam: its edges meet as softly as neighbouring rows and columns", () => {
    const image = skinTexture({ seed: 3 });
    const along = Array.from({ length: image.width }, (_, index) => index);
    const blockStep = (at: (index: number, line: number) => number[], from: number, to: number) => {
      const blocks = Array.from({ length: 8 }, (_, block) => along.slice(block * 16, block * 16 + 16));
      return Math.max(...blocks.map((block) => Math.abs(block.reduce((total, index) => total + at(index, from)[2]! - at(index, to)[2]!, 0) / block.length)));
    };
    const readers = [(index: number, line: number) => pixelAt(image, index, line), (index: number, line: number) => pixelAt(image, line, index)];
    for (const at of readers) {
      const inside = along.slice(1).map((line) => blockStep(at, line - 1, line));
      expect(blockStep(at, image.width - 1, 0)).toBeLessThanOrEqual(Math.max(...inside));
    }
  });

  it("draws the face on a see-through ground with two matching eyes", () => {
    const face = faceTexture();
    expect(face.channels).toBe(4);
    expect(pixelAt(face, 0, 0)[3]).toBe(0);
    const row = Math.round(face.height * 0.48);
    const left = pixelAt(face, Math.round(face.width * 0.31), row);
    const right = pixelAt(face, Math.round(face.width * 0.69), row);
    expect(left[3]).toBe(255);
    expect(left).toEqual(right);
  });

  it("refuses a weave, a pattern or a colour it does not know", () => {
    expect(() => weaveTexture({ kind: "lace" })).toThrow(/lace is not a weave: choose plain/);
    expect(() => patternTexture({ kind: "lace" })).toThrow(/lace is not a pattern/);
    expect(() => skinTexture({ color: "pink" })).toThrow(/not a colour/);
    expect(() => weaveTexture({ size: 50 })).toThrow(/multiple of 32/);
  });
});

describe("the PNG writer", () => {
  const image: PixelImage = { width: 3, height: 2, channels: 4, colorSpace: "srgb", pixels: Uint8Array.from({ length: 24 }, (_, index) => (index * 37) % 256) };

  it("writes a file whose pixels read back unchanged", () => {
    const back = decodePng(encodePng(image));
    expect([back.width, back.height, back.channels, back.colorSpace]).toEqual([3, 2, 4, "srgb"]);
    expect([...back.pixels]).toEqual([...image.pixels]);
  });

  it("stores rows any PNG reader can undo", () => {
    const png = encodePng({ width: 1, height: 2, channels: 1, colorSpace: "linear", pixels: Uint8Array.of(10, 14) });
    const view = new DataView(png.buffer);
    const dataStart = 33;
    expect([...inflateSync(png.subarray(dataStart + 8, dataStart + 8 + view.getUint32(dataStart)))]).toEqual([2, 10, 2, 4]);
  });

  it("refuses pixels that do not match the size", () => {
    expect(() => encodePng({ ...image, width: 4 })).toThrow(/need 32 bytes, not 24/);
  });

  it("notices a damaged file", () => {
    const png = encodePng(image);
    png[png.length - 20]! ^= 0xff;
    expect(() => decodePng(png)).toThrow(/damaged/);
  });

  it("reads a hand-made file, and refuses one whose header does not come first", () => {
    const rows = pngChunk("IDAT", deflateSync(Uint8Array.of(0, 77)));
    expect([...decodePng(pngOf(greyHeader(1, 1), rows)).pixels]).toEqual([77]);
    const label = pngChunk("tEXt", Buffer.from("Title\0small"));
    expect(() => decodePng(pngOf(label, greyHeader(1, 1), rows))).toThrow(/does not start with its header/);
    expect(() => decodePng(pngOf())).toThrow(/does not start with its header/);
  });

  it("refuses a size the app would refuse before it unpacks anything", () => {
    expect(MAX_PNG_SIDE).toBe(MAX_TEXTURE_SIDE);
    const notPacked = pngChunk("IDAT", Uint8Array.of(1, 2, 3));
    expect(() => decodePng(pngOf(greyHeader(MAX_PNG_SIDE + 1, 1), notPacked))).toThrow(/8193 by 1 pixels, larger than 8192/);
    expect(() => decodePng(pngOf(greyHeader(1, MAX_PNG_SIDE + 1), notPacked))).toThrow(/1 by 8193 pixels, larger than 8192/);
    expect(() => decodePng(pngOf(greyHeader(0, 1), notPacked))).toThrow(/no pixels/);
  });

  it("stops unpacking once it has more bytes than the size asks for", () => {
    const tooMuch = pngChunk("IDAT", deflateSync(new Uint8Array(1024 * 1024)));
    expect(() => decodePng(pngOf(greyHeader(1, 1), tooMuch))).toThrow(/larger than 2 bytes/);
  });
});
