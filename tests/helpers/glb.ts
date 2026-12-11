const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const GLB_VERSION = 2;
const HEADER_BYTES = 12;
const CHUNK_HEADER_BYTES = 8;
const ALIGNMENT = 4;

function padded(bytes: Uint8Array, fill: number): Uint8Array {
  const extra = (ALIGNMENT - (bytes.length % ALIGNMENT)) % ALIGNMENT;
  const out = new Uint8Array(bytes.length + extra).fill(fill);
  out.set(bytes);
  return out;
}

export function packTestGlb(json: unknown, binary?: Uint8Array): ArrayBuffer {
  const jsonBytes = padded(new TextEncoder().encode(JSON.stringify(json)), 0x20);
  const binBytes = binary ? padded(binary, 0) : null;
  const total = HEADER_BYTES + CHUNK_HEADER_BYTES + jsonBytes.length + (binBytes ? CHUNK_HEADER_BYTES + binBytes.length : 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, GLB_VERSION, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonBytes.length, true);
  view.setUint32(16, JSON_CHUNK, true);
  out.set(jsonBytes, 20);
  if (binBytes) {
    const offset = 20 + jsonBytes.length;
    view.setUint32(offset, binBytes.length, true);
    view.setUint32(offset + 4, BIN_CHUNK, true);
    out.set(binBytes, offset + CHUNK_HEADER_BYTES);
  }
  return out.buffer;
}

export function triangleJson(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    asset: { version: "2.0" },
    accessors: [{ bufferView: 0, componentType: 5126, count: 1, type: "VEC3", min: [0, 0, 0], max: [0, 0, 0] }],
    bufferViews: [{ buffer: 0, byteLength: 12 }],
    buffers: [{ byteLength: 12 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
    scene: 0,
    ...extra,
  };
}
