const GLB_MAGIC = 0x46546c67;
const GLB_VERSION = 2;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
export const FLOAT = 5126;
export const UNSIGNED_SHORT = 5123;
export const ARRAY_BUFFER = 34962;
export const ELEMENT_ARRAY_BUFFER = 34963;

export function padded(bytes, fill) {
  const remainder = bytes.length % 4;
  if (remainder === 0) return bytes;
  const out = new Uint8Array(bytes.length + 4 - remainder).fill(fill);
  out.set(bytes);
  return out;
}

export function packGlb(json, binary) {
  const jsonBytes = padded(new TextEncoder().encode(JSON.stringify(json)), 0x20);
  const binBytes = padded(binary, 0);
  const total = 12 + 8 + jsonBytes.length + 8 + binBytes.length;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, GLB_VERSION, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonBytes.length, true);
  view.setUint32(16, JSON_CHUNK, true);
  out.set(jsonBytes, 20);
  const binStart = 20 + jsonBytes.length;
  view.setUint32(binStart, binBytes.length, true);
  view.setUint32(binStart + 4, BIN_CHUNK, true);
  out.set(binBytes, binStart + 8);
  return out;
}

export class BufferBuilder {
  constructor() {
    this.chunks = [];
    this.length = 0;
    this.views = [];
    this.accessors = [];
  }

  add(typedArray, target) {
    const bytes = new Uint8Array(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const offset = this.length;
    const aligned = padded(bytes, 0);
    this.chunks.push(aligned);
    this.length += aligned.length;
    const view = { buffer: 0, byteOffset: offset, byteLength: bytes.length };
    if (target) view.target = target;
    this.views.push(view);
    return this.views.length - 1;
  }

  accessor(bufferView, componentType, count, type, extra = {}) {
    this.accessors.push({ bufferView, componentType, count, type, ...extra });
    return this.accessors.length - 1;
  }

  binary() {
    const out = new Uint8Array(this.length);
    let offset = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }
}

export function boundsOf(positions) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index < positions.length; index += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      min[axis] = Math.min(min[axis], positions[index + axis]);
      max[axis] = Math.max(max[axis], positions[index + axis]);
    }
  }
  return { min, max };
}
