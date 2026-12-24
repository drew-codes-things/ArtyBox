const HEADER_BYTES = 12;
const CHUNK_HEADER_BYTES = 8;
const COMPONENT_READERS = {
  5120: [1, (view, at) => view.getInt8(at), 127],
  5121: [1, (view, at) => view.getUint8(at), 255],
  5122: [2, (view, at) => view.getInt16(at, true), 32767],
  5123: [2, (view, at) => view.getUint16(at, true), 65535],
  5125: [4, (view, at) => view.getUint32(at, true), 4294967295],
  5126: [4, (view, at) => view.getFloat32(at, true), 1],
};
const TYPE_SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

export function readGlb(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jsonStart = HEADER_BYTES + CHUNK_HEADER_BYTES;
  const jsonEnd = jsonStart + view.getUint32(HEADER_BYTES, true);
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(jsonStart, jsonEnd)));
  const binary = bytes.subarray(jsonEnd + CHUNK_HEADER_BYTES);
  return { json, binary };
}

function viewData({ json, binary }, index) {
  const { byteOffset = 0, byteLength } = json.bufferViews[index];
  return binary.subarray(byteOffset, byteOffset + byteLength);
}

function readValues(model, { bufferView, byteOffset = 0, componentType, normalized }, count, size) {
  const [componentBytes, read, largest] = COMPONENT_READERS[componentType];
  const data = viewData(model, bufferView);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const stride = model.json.bufferViews[bufferView].byteStride ?? componentBytes * size;
  const out = new Float64Array(count * size);
  for (let entry = 0; entry < count; entry += 1) {
    for (let part = 0; part < size; part += 1) {
      const value = read(view, byteOffset + entry * stride + part * componentBytes);
      out[entry * size + part] = normalized ? Math.max(-1, value / largest) : value;
    }
  }
  return out;
}

export function readAccessor(model, index) {
  const accessor = model.json.accessors[index];
  const size = TYPE_SIZES[accessor.type];
  if (!size) throw new Error(`accessor ${index} has a shape that cannot be read`);
  const values = accessor.bufferView === undefined ? new Float64Array(accessor.count * size) : readValues(model, accessor, accessor.count, size);
  if (!accessor.sparse) return { size, values };
  const { count, indices, values: replaced } = accessor.sparse;
  const at = readValues(model, indices, count, 1);
  const entries = readValues(model, { ...replaced, componentType: accessor.componentType, normalized: accessor.normalized }, count, size);
  at.forEach((target, entry) => values.set(entries.subarray(entry * size, (entry + 1) * size), target * size));
  return { size, values };
}

export function imageBytes(model, imageIndex) {
  return viewData(model, model.json.images[imageIndex].bufferView);
}
