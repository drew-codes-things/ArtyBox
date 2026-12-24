import { crc32, deflateSync, inflateSync } from "node:zlib";

const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const COLOR_TYPE_BY_CHANNELS = { 1: 0, 2: 4, 3: 2, 4: 6 };
const CHANNELS_BY_COLOR_TYPE = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const PALETTE_COLOR_TYPE = 3;
const BIT_DEPTH = 8;
const CHUNK_OVERHEAD = 12;
const FILTER_UP = 2;
const PERCEPTUAL_INTENT = 0;
const DEFLATE_LEVEL = 9;
const OPAQUE = 255;
const HEADER_LENGTH = 13;
export const MAX_PNG_SIDE = 8192;

export class UnsupportedPngError extends Error {}

function chunk(type, data) {
  const out = new Uint8Array(CHUNK_OVERHEAD + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function headerData(width, height, channels) {
  const data = new Uint8Array(13);
  const view = new DataView(data.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  data[8] = BIT_DEPTH;
  data[9] = COLOR_TYPE_BY_CHANNELS[channels];
  return data;
}

function filteredRows({ width, height, channels, pixels }) {
  const stride = width * channels;
  const rows = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const target = y * (stride + 1);
    rows[target] = FILTER_UP;
    for (let x = 0; x < stride; x += 1) {
      const above = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      rows[target + 1 + x] = pixels[y * stride + x] - above;
    }
  }
  return rows;
}

export function encodePng(image) {
  const { width, height, channels, pixels, colorSpace } = image;
  if (COLOR_TYPE_BY_CHANNELS[channels] === undefined) throw new Error(`a PNG cannot hold ${channels} channels`);
  if (pixels.length !== width * height * channels) throw new Error(`${width} by ${height} pixels with ${channels} channels need ${width * height * channels} bytes, not ${pixels.length}`);
  const parts = [SIGNATURE, chunk("IHDR", headerData(width, height, channels))];
  if (colorSpace === "srgb") parts.push(chunk("sRGB", Uint8Array.of(PERCEPTUAL_INTENT)));
  parts.push(chunk("IDAT", deflateSync(filteredRows(image), { level: DEFLATE_LEVEL })), chunk("IEND", new Uint8Array(0)));
  return new Uint8Array(Buffer.concat(parts));
}

function readChunks(bytes) {
  if (!SIGNATURE.every((value, index) => bytes[index] === value)) throw new Error("not a PNG");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks = [];
  let offset = SIGNATURE.length;
  while (offset + CHUNK_OVERHEAD <= bytes.length) {
    const length = view.getUint32(offset);
    if (offset + CHUNK_OVERHEAD + length > bytes.length) throw new Error("the PNG ends in the middle of a chunk");
    const type = new TextDecoder().decode(bytes.subarray(offset + 4, offset + 8));
    if (view.getUint32(offset + 8 + length) !== crc32(bytes.subarray(offset + 4, offset + 8 + length))) throw new Error(`the PNG's ${type} chunk is damaged`);
    chunks.push({ type, data: bytes.subarray(offset + 8, offset + 8 + length) });
    offset += CHUNK_OVERHEAD + length;
  }
  return chunks;
}

function paeth(left, above, corner) {
  const estimate = left + above - corner;
  const toLeft = Math.abs(estimate - left);
  const toAbove = Math.abs(estimate - above);
  const toCorner = Math.abs(estimate - corner);
  if (toLeft <= toAbove && toLeft <= toCorner) return left;
  return toAbove <= toCorner ? above : corner;
}

const PREDICTORS = [
  () => 0,
  (left) => left,
  (_left, above) => above,
  (left, above) => (left + above) >> 1,
  paeth,
];

function unfilter(rows, width, height, channels) {
  const stride = width * channels;
  if (rows.length < (stride + 1) * height) throw new Error("the PNG holds fewer pixels than its size says");
  const pixels = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    const source = y * (stride + 1);
    const predict = PREDICTORS[rows[source]];
    if (!predict) throw new Error("the PNG uses an unknown row filter");
    for (let x = 0; x < stride; x += 1) {
      const at = y * stride + x;
      const left = x >= channels ? pixels[at - channels] : 0;
      const above = y > 0 ? pixels[at - stride] : 0;
      const corner = x >= channels && y > 0 ? pixels[at - stride - channels] : 0;
      pixels[at] = rows[source + 1 + x] + predict(left, above, corner);
    }
  }
  return pixels;
}

function fromPalette(indices, palette, alpha) {
  if (!palette) throw new Error("the PNG has no palette");
  const pixels = new Uint8Array(indices.length * 4);
  indices.forEach((entry, index) => {
    pixels.set(palette.subarray(entry * 3, entry * 3 + 3), index * 4);
    pixels[index * 4 + 3] = alpha?.[entry] ?? OPAQUE;
  });
  return pixels;
}

function headerOf([first]) {
  if (first?.type !== "IHDR" || first.data.length !== HEADER_LENGTH) throw new Error("the PNG does not start with its header");
  return first.data;
}

function sizeOf(header) {
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const width = view.getUint32(0);
  const height = view.getUint32(4);
  if (Math.min(width, height) === 0) throw new Error("the PNG has no pixels");
  if (Math.max(width, height) > MAX_PNG_SIDE) throw new Error(`the PNG is ${width} by ${height} pixels, larger than ${MAX_PNG_SIDE}`);
  return { width, height };
}

export function decodePng(bytes) {
  const chunks = readChunks(bytes);
  const dataOf = (type) => chunks.find((entry) => entry.type === type)?.data;
  const header = headerOf(chunks);
  const { width, height } = sizeOf(header);
  const colorType = header[9];
  const stored = CHANNELS_BY_COLOR_TYPE[colorType];
  if (header[8] !== BIT_DEPTH || !stored || header[12] !== 0) throw new UnsupportedPngError("only plain 8-bit PNG files can be drawn");
  const expanded = (width * stored + 1) * height;
  const packed = Buffer.concat(chunks.filter((entry) => entry.type === "IDAT").map((entry) => entry.data));
  const pixels = unfilter(inflateSync(packed, { maxOutputLength: expanded }), width, height, stored);
  const colorSpace = dataOf("sRGB") ? "srgb" : "linear";
  if (colorType === PALETTE_COLOR_TYPE) return { width, height, channels: 4, colorSpace, pixels: fromPalette(pixels, dataOf("PLTE"), dataOf("tRNS")) };
  return { width, height, channels: stored, colorSpace, pixels };
}
