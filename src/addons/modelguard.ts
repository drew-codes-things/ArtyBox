import { STANDARD_ARRAY_CAPS, extrasBytes, fieldProblem, outerExtrasBytes, scaledArrayCaps, schemaProblem, type ArrayCaps } from "./modelschema";
import { vrmCostProblem } from "./vrmcost";

export const BLOCKED_URL = "data:,";
export const MAX_TEXTURE_SIDE = 8192;
export const MAX_ZERO_FILLED_BYTES = 1024 * 1024;
export const MAX_MESH_NODES = 2000;
export const MAX_IMPLIED_BYTES = 512 * 1024 * 1024;
export const IMPLIED_BYTES_PER_FILE_BYTE = 16;
export const MAX_GEOMETRY_WORK = 48_000_000;
export const MAX_PLACED_PRIMITIVES = 4096;
export const MAX_NODES = 4096;
export const MAX_NODE_DEPTH = 256;
export const MAX_PLACED_JOINTS = 65_536;
export const GLTF_MAX_BYTE_STRIDE = 252;
export const MAX_TEXTURE_PIXELS = 64 * 1024 * 1024;
export const MAX_ANIMATION_CHANNELS = 4096;
export const MAX_ANIMATION_SAMPLERS = 4096;
export const MAX_SPRING_JOINTS = 1024;
export const MAX_SPRING_COLLIDERS = 256;
export const MAX_SPRING_COLLIDER_GROUPS = 64;
export const MAX_SPRING_COLLISIONS = 65_536;
export const MAX_EXPRESSIONS = 256;
export const MAX_EXPRESSION_BINDS = 4096;
export const MAX_JPEG_SEGMENTS = 64;
export const MAX_JSON_BYTES = 4 * 1024 * 1024;
export const MAX_EXTRAS_BYTES = 128 * 1024;
const LARGE_MODEL_SCALE = 4;

export interface ModelLimits {
  maxMeshNodes: number;
  maxZeroFilledBytes: number;
  maxImpliedBytes: number;
  maxGeometryWork: number;
  maxPlacedPrimitives: number;
  maxNodes: number;
  maxNodeDepth: number;
  maxPlacedJoints: number;
  maxTexturePixels: number;
  maxAnimationChannels: number;
  maxAnimationSamplers: number;
  maxSpringJoints: number;
  maxSpringColliders: number;
  maxSpringColliderGroups: number;
  maxSpringCollisions: number;
  maxExpressions: number;
  maxExpressionBinds: number;
  arrayCaps: ArrayCaps;
  maxJsonBytes: number;
  maxExtrasBytes: number;
  maxTextureSide: number;
}

export const STANDARD_MODEL_LIMITS: Readonly<ModelLimits> = Object.freeze({
  maxMeshNodes: MAX_MESH_NODES,
  maxZeroFilledBytes: MAX_ZERO_FILLED_BYTES,
  maxImpliedBytes: MAX_IMPLIED_BYTES,
  maxGeometryWork: MAX_GEOMETRY_WORK,
  maxPlacedPrimitives: MAX_PLACED_PRIMITIVES,
  maxNodes: MAX_NODES,
  maxNodeDepth: MAX_NODE_DEPTH,
  maxPlacedJoints: MAX_PLACED_JOINTS,
  maxTexturePixels: MAX_TEXTURE_PIXELS,
  maxAnimationChannels: MAX_ANIMATION_CHANNELS,
  maxAnimationSamplers: MAX_ANIMATION_SAMPLERS,
  maxSpringJoints: MAX_SPRING_JOINTS,
  maxSpringColliders: MAX_SPRING_COLLIDERS,
  maxSpringColliderGroups: MAX_SPRING_COLLIDER_GROUPS,
  maxSpringCollisions: MAX_SPRING_COLLISIONS,
  maxExpressions: MAX_EXPRESSIONS,
  maxExpressionBinds: MAX_EXPRESSION_BINDS,
  arrayCaps: STANDARD_ARRAY_CAPS,
  maxJsonBytes: MAX_JSON_BYTES,
  maxExtrasBytes: MAX_EXTRAS_BYTES,
  maxTextureSide: MAX_TEXTURE_SIDE,
});

export const LARGE_MODEL_LIMITS: Readonly<ModelLimits> = Object.freeze({
  maxMeshNodes: MAX_MESH_NODES * LARGE_MODEL_SCALE,
  maxZeroFilledBytes: MAX_ZERO_FILLED_BYTES * LARGE_MODEL_SCALE,
  maxImpliedBytes: MAX_IMPLIED_BYTES * LARGE_MODEL_SCALE,
  maxGeometryWork: MAX_GEOMETRY_WORK * LARGE_MODEL_SCALE,
  maxPlacedPrimitives: MAX_PLACED_PRIMITIVES * LARGE_MODEL_SCALE,
  maxNodes: MAX_NODES * LARGE_MODEL_SCALE,
  maxNodeDepth: MAX_NODE_DEPTH,
  maxPlacedJoints: MAX_PLACED_JOINTS * LARGE_MODEL_SCALE,
  maxTexturePixels: MAX_TEXTURE_PIXELS * LARGE_MODEL_SCALE,
  maxAnimationChannels: MAX_ANIMATION_CHANNELS * LARGE_MODEL_SCALE,
  maxAnimationSamplers: MAX_ANIMATION_SAMPLERS * LARGE_MODEL_SCALE,
  maxSpringJoints: MAX_SPRING_JOINTS,
  maxSpringColliders: MAX_SPRING_COLLIDERS,
  maxSpringColliderGroups: MAX_SPRING_COLLIDER_GROUPS,
  maxSpringCollisions: MAX_SPRING_COLLISIONS,
  maxExpressions: MAX_EXPRESSIONS,
  maxExpressionBinds: MAX_EXPRESSION_BINDS,
  arrayCaps: scaledArrayCaps(LARGE_MODEL_SCALE),
  maxJsonBytes: MAX_JSON_BYTES * LARGE_MODEL_SCALE,
  maxExtrasBytes: MAX_EXTRAS_BYTES * LARGE_MODEL_SCALE,
  maxTextureSide: MAX_TEXTURE_SIDE,
});

const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const HEADER_BYTES = 12;
const CHUNK_HEADER_BYTES = 8;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_DIMENSIONS_OFFSET = 16;
const PNG_MIN_BYTES = 24;
const JPEG_FILL_BYTE = 0xff;
const JPEG_START_OF_SCAN = 0xda;
const JPEG_END_OF_IMAGE = 0xd9;
const JPEG_TEM = 0x01;
const JPEG_FIRST_RESTART = 0xd0;
const JPEG_SEGMENT_HEADER_BYTES = 4;
const JPEG_FRAME_HEADER_BYTES = 9;
const JPEG_START_OF_FRAME = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
const COMPONENT_BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const UNSIGNED_INDEX_TYPES = new Set([5121, 5123, 5125]);
const UNSIGNED_ARRAYS: Record<number, (buffer: ArrayBufferLike, start: number, count: number) => ArrayLike<number>> = {
  5121: (buffer, start, count) => new Uint8Array(buffer, start, count),
  5123: (buffer, start, count) => new Uint16Array(buffer, start, count),
  5125: (buffer, start, count) => new Uint32Array(buffer, start, count),
};

export function isAllowedModelUrl(url: string, ownUrls: ReadonlySet<string>): boolean {
  return ownUrls.has(url) || url.startsWith("blob:") || url.startsWith("data:");
}

interface Chunks {
  json: unknown;
  binaryLength: number | null;
  binaryStart: number;
}

interface SparsePart {
  bufferView?: number;
  byteOffset?: number;
  componentType?: number;
}

interface Accessor {
  bufferView?: number;
  byteOffset?: number;
  componentType?: number;
  count?: number;
  type?: string;
  normalized?: boolean;
  sparse?: { count?: number; indices?: SparsePart; values?: SparsePart };
}

interface Primitive {
  attributes?: Record<string, unknown>;
  targets?: unknown;
  indices?: unknown;
}

interface BufferView {
  buffer?: number;
  byteOffset?: number;
  byteLength?: number;
  byteStride?: number;
}

interface ModelJson {
  accessors?: Accessor[];
  bufferViews?: BufferView[];
  buffers?: { byteLength?: number; uri?: string }[];
  nodes?: { mesh?: number; skin?: number; children?: unknown; extras?: unknown }[];
  scenes?: { nodes?: unknown }[];
  skins?: { joints?: unknown }[];
  images?: { bufferView?: number; uri?: string }[];
  textures?: { source?: number; sampler?: number }[];
  animations?: { channels?: { sampler?: number }[]; samplers?: { output?: number }[] }[];
  meshes?: { primitives?: unknown; extras?: unknown }[];
}

const GLB_TOTAL_LENGTH_OFFSET = 8;
const CHUNK_ALIGNMENT = 4;
const MAX_CHUNKS = 2;

const INVALID_JSON_PROBLEM = "The file's JSON chunk is not valid JSON.";

function readJson(bytes: Uint8Array, start: number, length: number): { value: unknown } | null {
  try {
    return { value: JSON.parse(new TextDecoder().decode(bytes.subarray(start, start + length))) };
  } catch {
    return null;
  }
}

function readChunks(bytes: Uint8Array, maxJsonBytes: number): Chunks | string {
  if (bytes.length < HEADER_BYTES + CHUNK_HEADER_BYTES) return "The file is not a glTF binary: it is too short.";
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC) return "The file is not a glTF binary.";
  if (view.getUint32(GLB_TOTAL_LENGTH_OFFSET, true) !== bytes.length) return "The length in the file's header does not match the size of the file.";
  let offset = HEADER_BYTES;
  let json: unknown = null;
  let binaryLength: number | null = null;
  let binaryStart = 0;
  let count = 0;
  while (offset < bytes.length) {
    if (offset + CHUNK_HEADER_BYTES > bytes.length) return "The file ends in the middle of a chunk header.";
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const start = offset + CHUNK_HEADER_BYTES;
    if (length > bytes.length - start) return "A chunk in the file claims more bytes than the file holds.";
    if (length % CHUNK_ALIGNMENT !== 0) return "A chunk in the file is not 4-byte aligned.";
    if (count >= MAX_CHUNKS) return "The file has more chunks than one JSON chunk and one binary chunk.";
    if (count === 0 && type !== JSON_CHUNK) return "The first chunk in the file must be the JSON chunk.";
    if (count === 1 && type !== BIN_CHUNK) return "The only chunk allowed after the JSON chunk is one binary chunk.";
    if (count === 0) {
      if (length > maxJsonBytes) return `The model's JSON is ${length} bytes, more than the ${maxJsonBytes} allowed.`;
      const parsed = readJson(bytes, start, length);
      if (!parsed) return INVALID_JSON_PROBLEM;
      json = parsed.value;
    } else {
      binaryLength = length;
      binaryStart = start;
    }
    count += 1;
    offset = start + length;
  }
  if (json === null || typeof json !== "object" || Array.isArray(json)) return "The model's JSON is malformed.";
  return { json, binaryLength, binaryStart };
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function primitivesOfMesh(mesh: { primitives?: unknown }): Primitive[] {
  return Array.isArray(mesh.primitives) ? (mesh.primitives.filter(isPlainObject) as Primitive[]) : [];
}

function primitivesOf(model: ModelJson): Primitive[] {
  return (model.meshes ?? []).flatMap(primitivesOfMesh);
}

function verticesOf(model: ModelJson, primitive: Primitive): number {
  const position = isPlainObject(primitive.attributes) ? primitive.attributes?.POSITION : undefined;
  const vertices = typeof position === "number" ? model.accessors?.[position]?.count : undefined;
  return isCount(vertices) ? vertices : 0;
}

function attributeSetsOf(primitive: Primitive): Record<string, unknown>[] {
  const targets = Array.isArray(primitive.targets) ? primitive.targets.filter(isPlainObject) : [];
  return [primitive.attributes ?? {}, ...(targets as Record<string, unknown>[])];
}

function vertexCountsByAccessor(model: ModelJson): Map<number, number> {
  const counts = new Map<number, number>();
  for (const primitive of primitivesOf(model)) {
    if (!isPlainObject(primitive.attributes)) continue;
    const position = primitive.attributes?.POSITION;
    const vertices = typeof position === "number" ? model.accessors?.[position]?.count : undefined;
    if (!isCount(vertices)) continue;
    for (const set of attributeSetsOf(primitive)) {
      for (const used of Object.values(set)) {
        if (typeof used === "number") counts.set(used, Math.min(counts.get(used) ?? Infinity, vertices));
      }
    }
  }
  return counts;
}

function sparsePartProblem(model: ModelJson, part: SparsePart | undefined, bytes: number, alignment: number, label: string): string | null {
  const view = part?.bufferView === undefined ? undefined : model.bufferViews?.[part.bufferView];
  if (!view || typeof view.byteLength !== "number") return `${label} point at a buffer view that does not exist.`;
  const offset = part?.byteOffset ?? 0;
  if (!isCount(offset) || offset % alignment !== 0) return `${label} have a byte offset that is not a whole, aligned number of bytes.`;
  return offset + bytes > view.byteLength ? `${label} reach past the end of their buffer view.` : null;
}

function sparseProblem(model: ModelJson, accessor: Accessor, index: number, componentBytes: number, itemBytes: number): string | null {
  const sparse = accessor.sparse;
  if (sparse === undefined) return null;
  if (!isPlainObject(sparse)) return `accessor ${index} has malformed sparse data.`;
  const count = sparse.count;
  if (!isCount(count) || count < 1 || count > (accessor.count ?? 0)) return `accessor ${index} has a sparse count outside 1 to its own count.`;
  const indexType = sparse.indices?.componentType ?? 0;
  if (!UNSIGNED_INDEX_TYPES.has(indexType)) return `accessor ${index} has a sparse index type that is not an unsigned byte, short or int.`;
  const indexBytes = COMPONENT_BYTES[indexType]!;
  return (
    sparsePartProblem(model, sparse.indices, count * indexBytes, indexBytes, `accessor ${index} has sparse indices that`) ??
    sparsePartProblem(model, sparse.values, count * itemBytes, componentBytes, `accessor ${index} has sparse values that`)
  );
}

function impliedDataProblem(accessor: Accessor, index: number, size: number, vertices: number | undefined, limits: ModelLimits): string | null {
  if (vertices === undefined) return size > limits.maxZeroFilledBytes ? `accessor ${index} would allocate ${size} bytes with no data behind it.` : null;
  return (accessor.count ?? 0) > vertices ? `accessor ${index} holds ${accessor.count} entries, more than the ${vertices} vertices of its mesh.` : null;
}

function impliedBudget(fileBytes: number, limits: ModelLimits): number {
  return Math.max(limits.maxZeroFilledBytes, Math.min(limits.maxImpliedBytes, fileBytes * IMPLIED_BYTES_PER_FILE_BYTE));
}

function datalessUses(model: ModelJson): number[] {
  const accessors = model.accessors ?? [];
  const isDataless = (index: unknown): index is number => typeof index === "number" && accessors[index]?.bufferView === undefined && accessors[index] !== undefined;
  const uses: number[] = [];
  const used = new Set<number>();
  for (const primitive of primitivesOf(model)) {
    const indices = [primitive.indices, ...attributeSetsOf(primitive).flatMap((set) => Object.values(set))];
    for (const index of indices) {
      if (!isDataless(index)) continue;
      uses.push(index);
      used.add(index);
    }
  }
  accessors.forEach((accessor, index) => {
    if (accessor.bufferView === undefined && !used.has(index)) uses.push(index);
  });
  return uses;
}

function impliedBytesProblem(model: ModelJson, fileBytes: number, limits: ModelLimits): string | null {
  const budget = impliedBudget(fileBytes, limits);
  let implied = 0;
  for (const index of datalessUses(model)) {
    const size = accessorSize(model.accessors![index]!);
    implied += size;
    if (implied > budget) return `accessor ${index} would allocate ${size} bytes with no data behind it, ${implied} in all counting every primitive that uses it, more than the ${budget} this file may imply.`;
  }
  return null;
}

function embeddedDataStart(model: ModelJson, chunks: Chunks, viewIndex: number | undefined, byteOffset: number | undefined, length: number): number | null {
  const view = typeof viewIndex === "number" ? model.bufferViews?.[viewIndex] : undefined;
  const buffer = model.buffers?.[0];
  if (!view || (view.buffer ?? 0) !== 0 || !buffer || buffer.uri !== undefined || chunks.binaryLength === null) return null;
  const offset = (view.byteOffset ?? 0) + (byteOffset ?? 0);
  if (!isCount(offset) || offset + length > chunks.binaryLength || offset + length > (view.byteOffset ?? 0) + (view.byteLength ?? 0)) return null;
  return chunks.binaryStart + offset;
}

interface IndexRead {
  largest: number;
  complete: boolean;
}

function readUnsigned(bytes: Uint8Array, start: number, count: number, componentType: number, stopAt: number): IndexRead | null {
  const absolute = bytes.byteOffset + start;
  if (absolute % COMPONENT_BYTES[componentType]! !== 0) return null;
  const values = UNSIGNED_ARRAYS[componentType]!(bytes.buffer, absolute, count);
  let largest = -1;
  for (let position = 0; position < count; position += 1) {
    const value = values[position]!;
    if (value >= stopAt) return { largest: value, complete: false };
    if (value > largest) largest = value;
  }
  return { largest, complete: true };
}

function readIndexList(bytes: Uint8Array, chunks: Chunks, model: ModelJson, accessor: Accessor, stopAt: number): IndexRead | null {
  const componentType = accessor.componentType ?? 0;
  const count = accessor.count ?? 0;
  if (!UNSIGNED_INDEX_TYPES.has(componentType) || accessor.type !== "SCALAR") return null;
  const componentBytes = COMPONENT_BYTES[componentType]!;
  let read: IndexRead = { largest: count > 0 ? 0 : -1, complete: true };
  if (accessor.bufferView !== undefined) {
    const stride = model.bufferViews?.[accessor.bufferView]?.byteStride;
    const start = embeddedDataStart(model, chunks, accessor.bufferView, accessor.byteOffset, count * componentBytes);
    if (start === null || (stride !== undefined && stride !== componentBytes)) return null;
    const stored = readUnsigned(bytes, start, count, componentType, stopAt);
    if (stored === null || !stored.complete) return stored;
    read = stored;
  }
  const sparse = accessor.sparse;
  if (sparse === undefined) return read;
  const sparseCount = sparse.count ?? 0;
  const valuesStart = embeddedDataStart(model, chunks, sparse.values?.bufferView, sparse.values?.byteOffset, sparseCount * componentBytes);
  const values = valuesStart === null ? null : readUnsigned(bytes, valuesStart, sparseCount, componentType, stopAt);
  return values === null ? null : { largest: Math.max(read.largest, values.largest), complete: values.complete };
}

function indexListKey(accessor: Accessor, index: number): string {
  if (accessor.sparse !== undefined) return `accessor ${index}`;
  return `${accessor.bufferView}:${accessor.byteOffset ?? 0}:${accessor.count}:${accessor.componentType}`;
}

function indexValueProblem(bytes: Uint8Array, chunks: Chunks, model: ModelJson): string | null {
  const largestByList = new Map<string, number>();
  for (const primitive of primitivesOf(model)) {
    const indices = primitive.indices;
    if (indices === undefined) continue;
    const accessor = isCount(indices) ? model.accessors?.[indices] : undefined;
    if (!isCount(indices) || !accessor) return "A primitive's indices point at an accessor that does not exist.";
    const vertices = verticesOf(model, primitive);
    const key = indexListKey(accessor, indices);
    let largest = largestByList.get(key);
    if (largest === undefined) {
      const read = readIndexList(bytes, chunks, model, accessor, vertices);
      if (read === null) return `accessor ${indices} holds indices that cannot be read: they must be unsigned whole numbers stored, aligned and tightly packed, in the file's binary chunk.`;
      largest = read.largest;
      if (read.complete) largestByList.set(key, largest);
    }
    if (largest >= vertices) return `accessor ${indices} holds index ${largest}, past the ${vertices} vertices of its primitive.`;
  }
  return null;
}

function childListProblem(nodes: NonNullable<ModelJson["nodes"]>, parentOf: number[]): string | null {
  for (const [index, node] of nodes.entries()) {
    if (!Array.isArray(node.children)) continue;
    for (const child of node.children) {
      if (!isCount(child) || child >= nodes.length) continue;
      if (parentOf[child] !== -1) return `node ${child} is listed as a child more than once.`;
      parentOf[child] = index;
    }
  }
  return null;
}

function sceneListings(model: ModelJson, nodeCount: number): number[] {
  const listings = new Array<number>(nodeCount).fill(0);
  for (const scene of model.scenes ?? []) {
    if (!Array.isArray(scene.nodes)) continue;
    for (const id of scene.nodes) if (isCount(id) && id < nodeCount) listings[id]! += 1;
  }
  return listings;
}

function childrenOf(nodes: NonNullable<ModelJson["nodes"]>, index: number): number[] {
  const children = nodes[index]!.children;
  return Array.isArray(children) ? children.filter((child): child is number => isCount(child) && child < nodes.length) : [];
}

function nodeCopies(model: ModelJson, limits: ModelLimits): number[] | string {
  const nodes = model.nodes ?? [];
  const parentOf = new Array<number>(nodes.length).fill(-1);
  const problem = childListProblem(nodes, parentOf);
  if (problem) return problem;
  const copies = sceneListings(model, nodes.length);
  const reached = new Array<boolean>(nodes.length).fill(false);
  const pending: [number, number][] = nodes.map((_, index) => index).filter((index) => parentOf[index] === -1).map((index) => [index, 1]);
  while (pending.length > 0) {
    const [index, depth] = pending.pop()!;
    if (depth > limits.maxNodeDepth) return `The model's nodes nest more than ${limits.maxNodeDepth} deep.`;
    reached[index] = true;
    for (const child of childrenOf(nodes, index)) {
      copies[child]! += copies[index]!;
      pending.push([child, depth + 1]);
    }
  }
  const looped = reached.indexOf(false);
  return looped === -1 ? copies : `node ${looped} is part of a loop of child nodes.`;
}

function placedNodeProblem(copies: number[], limits: ModelLimits): string | null {
  const placed = copies.reduce((total, count) => total + Math.max(1, count), 0);
  return placed > limits.maxNodes ? `The model places ${placed} nodes in its scenes, more than the ${limits.maxNodes} allowed.` : null;
}

function meshPlacements(model: ModelJson, copies: number[]): number[] {
  const placements = (model.meshes ?? []).map(() => 0);
  for (const [index, node] of (model.nodes ?? []).entries()) {
    const mesh = node.mesh;
    if (isCount(mesh) && mesh < placements.length) placements[mesh]! += Math.max(1, copies[index]!);
  }
  return placements.map((count) => Math.max(1, count));
}

function jointsOf(model: ModelJson, skin: unknown): number {
  const joints = isCount(skin) ? model.skins?.[skin]?.joints : undefined;
  return Array.isArray(joints) ? joints.length : 0;
}

function jointProblem(model: ModelJson, copies: number[], limits: ModelLimits): string | null {
  for (const [index, skin] of (model.skins ?? []).entries()) {
    if (!Array.isArray(skin.joints) && skin.joints !== undefined) return `skin ${index} has a malformed joint list.`;
  }
  let placed = 0;
  for (const [index, node] of (model.nodes ?? []).entries()) {
    const mesh = isCount(node.mesh) ? model.meshes?.[node.mesh] : undefined;
    const skinnedMeshes = Math.max(1, mesh ? primitivesOfMesh(mesh).length : 0);
    placed += skinnedMeshes * jointsOf(model, node.skin) * Math.max(1, copies[index]!);
  }
  return placed > limits.maxPlacedJoints ? `The model's skinned primitives bind ${placed} joints in all, more than the ${limits.maxPlacedJoints} allowed.` : null;
}

function numbersPerVertex(model: ModelJson, accessorIndex: unknown): number {
  const accessor = typeof accessorIndex === "number" ? model.accessors?.[accessorIndex] : undefined;
  const components = TYPE_COMPONENTS[accessor?.type ?? ""] ?? 0;
  const stride = accessor?.bufferView === undefined ? undefined : model.bufferViews?.[accessor.bufferView]?.byteStride;
  const componentBytes = COMPONENT_BYTES[accessor?.componentType ?? 0];
  if (typeof stride !== "number" || !componentBytes) return components;
  return Math.max(components, Math.ceil(stride / componentBytes));
}

function primitiveWork(model: ModelJson, primitive: Primitive): number {
  const indices = typeof primitive.indices === "number" ? model.accessors?.[primitive.indices]?.count : undefined;
  let numbers = 0;
  for (const set of attributeSetsOf(primitive)) for (const used of Object.values(set)) numbers += numbersPerVertex(model, used);
  return (isCount(indices) ? indices : 0) + verticesOf(model, primitive) * numbers;
}

function geometryLoadProblem(model: ModelJson, limits: ModelLimits): string | null {
  const copies = nodeCopies(model, limits);
  if (typeof copies === "string") return copies;
  const nodes = placedNodeProblem(copies, limits);
  if (nodes) return nodes;
  const placements = meshPlacements(model, copies);
  const meshes = model.meshes ?? [];
  let placed = 0;
  for (const [index, mesh] of meshes.entries()) placed += primitivesOfMesh(mesh).length * placements[index]!;
  if (placed > limits.maxPlacedPrimitives) return `The model places ${placed} primitives in its scenes, more than the ${limits.maxPlacedPrimitives} allowed.`;
  let work = 0;
  for (const [index, mesh] of meshes.entries()) {
    for (const primitive of primitivesOfMesh(mesh)) work += primitiveWork(model, primitive) * placements[index]!;
  }
  const animations = animationCountProblem(model, limits);
  if (animations) return animations;
  work += normalizedAnimationWork(model);
  if (work > limits.maxGeometryWork) return `The model's meshes and animations give the loader ${work} numbers to process, more than the ${limits.maxGeometryWork} allowed.`;
  return jointProblem(model, copies, limits) ?? extrasProblem(model, copies, limits);
}

function meshExtrasCopiedPerNode(mesh: { primitives?: unknown; extras?: unknown }): { once: number; perNode: number } {
  const primitives = primitivesOfMesh(mesh) as { extras?: unknown }[];
  const once = extrasBytes(mesh.extras) + primitives.reduce((total, primitive) => total + extrasBytes(primitive.extras), 0);
  return { once, perNode: once * Math.max(1, primitives.length) };
}

function extrasProblem(model: ModelJson, copies: number[], limits: ModelLimits): string | null {
  const meshes = (model.meshes ?? []).map(meshExtrasCopiedPerNode);
  const nodes = (model.nodes ?? []).map((node) => extrasBytes(node.extras));
  let bytes = outerExtrasBytes(model as Record<string, unknown>);
  for (const mesh of meshes) bytes -= mesh.once;
  for (const [index, node] of (model.nodes ?? []).entries()) {
    const mesh = isCount(node.mesh) ? (meshes[node.mesh]?.perNode ?? 0) : 0;
    bytes += Math.max(0, copies[index]! - 1) * nodes[index]! + mesh * copies[index]!;
  }
  return bytes > limits.maxExtrasBytes ? `The model's extras come to ${bytes} bytes once every copy the loader makes is counted, more than the ${limits.maxExtrasBytes} allowed.` : null;
}

function animationCountProblem(model: ModelJson, limits: ModelLimits): string | null {
  const animations = model.animations ?? [];
  const channels = animations.reduce((total, animation) => total + (animation.channels?.length ?? 0), 0);
  if (channels > limits.maxAnimationChannels) return `The model's animations have ${channels} channels, more than the ${limits.maxAnimationChannels} allowed.`;
  const samplers = animations.reduce((total, animation) => total + (animation.samplers?.length ?? 0), 0);
  return samplers > limits.maxAnimationSamplers ? `The model's animations have ${samplers} samplers, more than the ${limits.maxAnimationSamplers} allowed.` : null;
}

function normalizedAnimationWork(model: ModelJson): number {
  let work = 0;
  for (const animation of model.animations ?? []) {
    for (const channel of animation.channels ?? []) {
      const output = isCount(channel.sampler) ? animation.samplers?.[channel.sampler]?.output : undefined;
      const accessor = isCount(output) ? model.accessors?.[output] : undefined;
      if (accessor?.normalized === true) work += (accessor.count ?? 0) * (TYPE_COMPONENTS[accessor.type ?? ""] ?? 0);
    }
  }
  return work;
}

function accessorSize(accessor: Accessor): number {
  return (accessor.count ?? 0) * (TYPE_COMPONENTS[accessor.type ?? ""] ?? 0) * (COMPONENT_BYTES[accessor.componentType ?? 0] ?? 0);
}

function accessorProblem(model: ModelJson, accessor: Accessor, index: number, limits: ModelLimits, vertexCounts: Map<number, number>): string | null {
  const componentBytes = COMPONENT_BYTES[accessor.componentType ?? 0];
  const components = TYPE_COMPONENTS[accessor.type ?? ""];
  const count = accessor.count;
  if (!componentBytes || !components || !isCount(count)) return `accessor ${index} is malformed.`;
  const size = count * components * componentBytes;
  const sparse = sparseProblem(model, accessor, index, componentBytes, components * componentBytes);
  if (sparse) return sparse;
  if (accessor.bufferView === undefined) return impliedDataProblem(accessor, index, size, vertexCounts.get(index), limits);
  const view = model.bufferViews?.[accessor.bufferView];
  if (!view || typeof view.byteLength !== "number") return `accessor ${index} points at a buffer view that does not exist.`;
  const stride = view.byteStride && count > 0 ? view.byteStride * (count - 1) + components * componentBytes : size;
  return (accessor.byteOffset ?? 0) + stride > view.byteLength ? `accessor ${index} reads past the end of its buffer view.` : null;
}

function isStandaloneJpegMarker(marker: number): boolean {
  return marker === JPEG_TEM || (marker >= JPEG_FIRST_RESTART && marker < JPEG_END_OF_IMAGE);
}

function jpegDimensions(bytes: Uint8Array): [number, number] | null {
  let offset = 2;
  for (let step = 0; step < MAX_JPEG_SEGMENTS && offset + JPEG_SEGMENT_HEADER_BYTES <= bytes.length; step += 1) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1]!;
    if (marker === JPEG_FILL_BYTE) {
      offset += 1;
      continue;
    }
    if (isStandaloneJpegMarker(marker)) {
      offset += 2;
      continue;
    }
    if (marker === JPEG_END_OF_IMAGE || marker === JPEG_START_OF_SCAN) return null;
    const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
    if (JPEG_START_OF_FRAME.has(marker)) {
      if (length + 2 < JPEG_FRAME_HEADER_BYTES || offset + JPEG_FRAME_HEADER_BYTES > bytes.length) return null;
      return [(bytes[offset + 7]! << 8) | bytes[offset + 8]!, (bytes[offset + 5]! << 8) | bytes[offset + 6]!];
    }
    offset += 2 + length;
  }
  return null;
}

function imageDimensions(image: Uint8Array): [number, number] | null {
  if (image.length >= PNG_MIN_BYTES && PNG_SIGNATURE.every((value, position) => image[position] === value)) {
    const view = new DataView(image.buffer, image.byteOffset, image.byteLength);
    return [view.getUint32(PNG_DIMENSIONS_OFFSET), view.getUint32(PNG_DIMENSIONS_OFFSET + 4)];
  }
  if (image[0] === 0xff && image[1] === 0xd8) return jpegDimensions(image);
  return null;
}

function imageSize(bytes: Uint8Array, chunks: Chunks, model: ModelJson, index: number, cache: Map<string, [number, number] | null>): [number, number] | string {
  const label = `image ${index}`;
  const image = model.images![index]!;
  const view = isCount(image.bufferView) ? model.bufferViews?.[image.bufferView] : undefined;
  if (!view || chunks.binaryLength === null) return `${label} is not in the file's binary chunk, so its size cannot be checked.`;
  const offset = view.byteOffset ?? 0;
  const length = view.byteLength ?? 0;
  if (offset + length > chunks.binaryLength) return `${label} reads past the end of the file's data.`;
  const key = `${offset}:${length}`;
  if (!cache.has(key)) cache.set(key, imageDimensions(bytes.subarray(chunks.binaryStart + offset, chunks.binaryStart + offset + length)));
  return cache.get(key) ?? `${label} is not a PNG or JPEG whose size can be read within its first ${MAX_JPEG_SEGMENTS} segments.`;
}

function imagesProblem(bytes: Uint8Array, chunks: Chunks, model: ModelJson, limits: ModelLimits): string | null {
  const cache = new Map<string, [number, number] | null>();
  const sizes: [number, number][] = [];
  for (const index of (model.images ?? []).keys()) {
    const size = imageSize(bytes, chunks, model, index, cache);
    if (typeof size === "string") return size;
    if (Math.max(...size) > limits.maxTextureSide) return `image ${index} is ${size[0]} by ${size[1]} pixels, larger than ${limits.maxTextureSide}.`;
    sizes.push(size);
  }
  const uploads = new Map<string, number>();
  for (const texture of model.textures ?? []) {
    if (isCount(texture.source)) uploads.set(`${texture.source}:${texture.sampler ?? "default"}`, texture.source);
  }
  let pixels = 0;
  for (const index of uploads.values()) pixels += sizes[index]![0] * sizes[index]![1];
  return pixels > limits.maxTexturePixels ? `The model's textures decode to ${pixels} pixels in all, more than the ${limits.maxTexturePixels} allowed.` : null;
}

const LIST_KEYS = ["accessors", "bufferViews", "buffers", "nodes", "images", "meshes", "scenes", "skins", "textures", "animations"] as const;

function isPlainObject(value: unknown): boolean {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function shapeProblem(model: unknown): string | null {
  if (!isPlainObject(model)) return "The model's JSON is malformed.";
  for (const key of LIST_KEYS) {
    const list = (model as Record<string, unknown>)[key];
    if (list === undefined) continue;
    if (!Array.isArray(list) || !list.every(isPlainObject)) return `The model's ${key} list is malformed.`;
  }
  return null;
}

function structureProblem(model: ModelJson, chunks: Chunks): string | null {
  const embedded = chunks.binaryLength ?? 0;
  for (const [index, buffer] of (model.buffers ?? []).entries()) {
    if ((buffer.byteLength ?? 0) > embedded) return `buffer ${index} claims more bytes than the file holds.`;
  }
  let viewBytes = 0;
  for (const [index, view] of (model.bufferViews ?? []).entries()) {
    if ((view.byteOffset ?? 0) + (view.byteLength ?? 0) > embedded) return `buffer view ${index} reads past the end of the file's data.`;
    if ((view.byteStride ?? 0) > GLTF_MAX_BYTE_STRIDE) return `buffer view ${index} has a byte stride over the ${GLTF_MAX_BYTE_STRIDE} bytes glTF allows.`;
    viewBytes += view.byteLength ?? 0;
  }
  return viewBytes > embedded ? `The buffer views claim ${viewBytes} bytes in all, more than the ${embedded} bytes of buffer 0, so they overlap.` : null;
}

function meshNodeProblem(model: ModelJson, limits: ModelLimits): string | null {
  const count = (model.nodes ?? []).filter((node) => node.mesh !== undefined).length;
  return count > limits.maxMeshNodes ? `The model places ${count} mesh nodes, more than the ${limits.maxMeshNodes} allowed.` : null;
}

export function modelFileProblem(bytes: Uint8Array, limits: Readonly<ModelLimits> = STANDARD_MODEL_LIMITS): string | null {
  const chunks = readChunks(bytes, limits.maxJsonBytes);
  if (typeof chunks === "string") return chunks;
  const malformed = shapeProblem(chunks.json);
  if (malformed) return malformed;
  const json = chunks.json as Record<string, unknown>;
  const model = chunks.json as ModelJson;
  const structure = schemaProblem(json, limits.arrayCaps) ?? fieldProblem(json) ?? structureProblem(model, chunks) ?? meshNodeProblem(model, limits);
  if (structure) return structure;
  const vertexCounts = vertexCountsByAccessor(model);
  for (const [index, accessor] of (model.accessors ?? []).entries()) {
    const problem = accessorProblem(model, accessor, index, limits, vertexCounts);
    if (problem) return problem;
  }
  return impliedBytesProblem(model, bytes.length, limits) ?? geometryLoadProblem(model, limits) ?? vrmCostProblem(json, limits) ?? indexValueProblem(bytes, chunks, model) ?? imagesProblem(bytes, chunks, model, limits);
}
