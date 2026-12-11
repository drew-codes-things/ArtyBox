export const ALLOWED_EXTENSIONS: ReadonlySet<string> = new Set([
  "KHR_materials_emissive_strength",
  "KHR_materials_unlit",
  "KHR_texture_transform",
  "VRM",
  "VRMC_materials_mtoon",
  "VRMC_node_constraint",
  "VRMC_springBone",
  "VRMC_vrm",
  "VRMC_vrm_animation",
]);

export const MAX_SHORT_ARRAY_LENGTH = 16;
export const MAX_OBJECT_KEYS = 1024;
export const MAX_PRIMITIVE_ATTRIBUTES = 32;
export const ANIMATION_FLOAT = 5126;

export type ArrayCaps = Readonly<Record<string, number>>;

export const STANDARD_ARRAY_CAPS: ArrayCaps = Object.freeze({
  accessors: 8192,
  bufferViews: 8192,
  images: 256,
  textures: 256,
  materials: 256,
  materialProperties: 256,
  meshes: 512,
  primitives: 256,
  nodes: 4096,
  children: 4096,
  skins: 64,
  animations: 64,
  channels: 4096,
  samplers: 4096,
  buffers: 1,
  scenes: 16,
  cameras: 16,
  extensionsUsed: 32,
  extensionsRequired: 32,
  targets: 512,
  weights: 512,
  joints: 1024,
  springs: 256,
  colliders: 256,
  colliderGroups: 256,
  morphTargetBinds: 1024,
  materialColorBinds: 1024,
  textureTransformBinds: 1024,
  meshAnnotations: 256,
  authors: 64,
  references: 64,
  humanBones: 256,
  blendShapeGroups: 256,
  binds: 1024,
  materialValues: 1024,
  boneGroups: 256,
  bones: 1024,
});

const ARRAYS_THAT_GROW_WITH_THE_DEVICE = ["accessors", "bufferViews", "images", "textures", "materials", "materialProperties", "meshes", "primitives", "nodes", "children", "skins", "animations", "channels", "samplers"];

export function scaledArrayCaps(scale: number): ArrayCaps {
  const caps: Record<string, number> = { ...STANDARD_ARRAY_CAPS };
  for (const key of ARRAYS_THAT_GROW_WITH_THE_DEVICE) caps[key] = STANDARD_ARRAY_CAPS[key]! * scale;
  return Object.freeze(caps);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extensionNamesProblem(names: unknown, where: string): string | null {
  if (!Array.isArray(names)) return `${where} is not a list.`;
  const refused = names.find((name) => typeof name !== "string" || !ALLOWED_EXTENSIONS.has(name));
  return refused === undefined ? null : `The model uses the extension ${String(refused)}, which a character file is not allowed to use.`;
}

function extensionObjectProblem(extensions: unknown): string | null {
  if (!isPlainObject(extensions)) return "An extensions field in the model is not an object.";
  const refused = Object.keys(extensions).find((name) => !ALLOWED_EXTENSIONS.has(name));
  return refused === undefined ? null : `The model uses the extension ${refused}, which a character file is not allowed to use.`;
}

function arrayLengthProblem(key: string, length: number, caps: ArrayCaps): string | null {
  const cap = caps[key] ?? MAX_SHORT_ARRAY_LENGTH;
  return length > cap ? `The model's ${key || "unnamed"} list holds ${length} entries, more than the ${cap} allowed.` : null;
}

export function schemaProblem(json: Record<string, unknown>, caps: ArrayCaps): string | null {
  for (const key of ["extensionsUsed", "extensionsRequired"]) {
    if (json[key] === undefined) continue;
    const problem = extensionNamesProblem(json[key], key);
    if (problem) return problem;
  }
  const pending: [string, unknown, boolean][] = [["", json, false]];
  while (pending.length > 0) {
    const [key, value, inExtras] = pending.pop()!;
    if (Array.isArray(value)) {
      const problem = inExtras ? null : arrayLengthProblem(key, value.length, caps);
      if (problem) return problem;
      for (const entry of value) pending.push([Array.isArray(entry) ? "" : key, entry, inExtras]);
      continue;
    }
    if (!isPlainObject(value)) continue;
    const keys = Object.keys(value);
    if (keys.length > MAX_OBJECT_KEYS) return `An object in the model's ${key || "top level"} has ${keys.length} keys, more than the ${MAX_OBJECT_KEYS} allowed.`;
    for (const childKey of keys) {
      const child = value[childKey];
      if (childKey === "extensions") {
        const problem = extensionObjectProblem(child);
        if (problem) return problem;
      }
      pending.push([childKey, child, inExtras || childKey === "extras"]);
    }
  }
  return null;
}

export function outerExtrasBytes(json: Record<string, unknown>): number {
  let total = 0;
  const pending: unknown[] = [json];
  while (pending.length > 0) {
    const value = pending.pop();
    if (Array.isArray(value)) {
      pending.push(...value);
      continue;
    }
    if (!isPlainObject(value)) continue;
    for (const [childKey, child] of Object.entries(value)) {
      if (childKey === "extras") total += extrasBytes(child);
      else pending.push(child);
    }
  }
  return total;
}

export function extrasBytes(extras: unknown): number {
  return extras === undefined ? 0 : (JSON.stringify(extras) ?? "").length;
}

type Json = Record<string, unknown>;

function listOf(value: unknown): Json[] {
  return Array.isArray(value) ? (value.filter(isPlainObject) as Json[]) : [];
}

function lengthOf(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function referenceProblem(value: unknown, size: number, label: string, kind: string, required: boolean): string | null {
  if (value === undefined && !required) return null;
  return isCount(value) && value < size ? null : `${label} must be a whole number that names an existing ${kind}.`;
}

function countProblem(value: unknown, label: string, required: boolean): string | null {
  if (value === undefined && !required) return null;
  return isCount(value) ? null : `${label} must be a whole number of 0 or more.`;
}

function firstProblem(checks: Iterable<string | null>): string | null {
  for (const problem of checks) if (problem) return problem;
  return null;
}

function* bufferChecks(json: Json): Generator<string | null> {
  for (const [index, buffer] of listOf(json.buffers).entries()) {
    yield buffer.uri === undefined ? null : `buffer ${index} points at a uri. Keep all data in the file's binary chunk.`;
    yield countProblem(buffer.byteLength, `buffer ${index} byteLength`, true);
  }
  const buffers = lengthOf(json.buffers);
  for (const [index, view] of listOf(json.bufferViews).entries()) {
    yield referenceProblem(view.buffer, buffers, `buffer view ${index} buffer`, "buffer", true);
    yield countProblem(view.byteOffset, `buffer view ${index} byteOffset`, false);
    yield countProblem(view.byteLength, `buffer view ${index} byteLength`, true);
    yield countProblem(view.byteStride, `buffer view ${index} byteStride`, false);
  }
}

function* accessorChecks(json: Json): Generator<string | null> {
  const views = lengthOf(json.bufferViews);
  for (const [index, accessor] of listOf(json.accessors).entries()) {
    yield referenceProblem(accessor.bufferView, views, `accessor ${index} bufferView`, "buffer view", false);
    yield countProblem(accessor.byteOffset, `accessor ${index} byteOffset`, false);
    yield countProblem(accessor.count, `accessor ${index} count`, true);
    if (accessor.sparse === undefined) continue;
    const sparse = isPlainObject(accessor.sparse) ? accessor.sparse : {};
    for (const part of ["indices", "values"]) {
      const entry = isPlainObject(sparse[part]) ? (sparse[part] as Json) : {};
      yield referenceProblem(entry.bufferView, views, `accessor ${index} sparse ${part} bufferView`, "buffer view", true);
      yield countProblem(entry.byteOffset, `accessor ${index} sparse ${part} byteOffset`, false);
    }
  }
}

function* meshChecks(json: Json): Generator<string | null> {
  const accessors = lengthOf(json.accessors);
  const materials = lengthOf(json.materials);
  for (const [meshIndex, mesh] of listOf(json.meshes).entries()) {
    for (const [index, primitive] of listOf(mesh.primitives).entries()) {
      const label = `mesh ${meshIndex} primitive ${index}`;
      const sets = [primitive.attributes, ...(Array.isArray(primitive.targets) ? primitive.targets : [])];
      for (const set of sets) {
        if (!isPlainObject(set)) {
          yield `${label} has an attribute list that is not an object.`;
          continue;
        }
        const names = Object.keys(set).length;
        if (names > MAX_PRIMITIVE_ATTRIBUTES) yield `${label} has ${names} attributes in one set, more than the ${MAX_PRIMITIVE_ATTRIBUTES} allowed.`;
        for (const [name, used] of Object.entries(set)) yield referenceProblem(used, accessors, `${label} attribute ${name}`, "accessor", true);
      }
      yield referenceProblem(primitive.indices, accessors, `${label} indices`, "accessor", false);
      yield referenceProblem(primitive.material, materials, `${label} material`, "material", false);
    }
  }
}

function* nodeChecks(json: Json): Generator<string | null> {
  const nodes = lengthOf(json.nodes);
  for (const [index, node] of listOf(json.nodes).entries()) {
    yield referenceProblem(node.mesh, lengthOf(json.meshes), `node ${index} mesh`, "mesh", false);
    yield referenceProblem(node.skin, lengthOf(json.skins), `node ${index} skin`, "skin", false);
    yield referenceProblem(node.camera, lengthOf(json.cameras), `node ${index} camera`, "camera", false);
    for (const child of Array.isArray(node.children) ? node.children : []) yield referenceProblem(child, nodes, `a child of node ${index}`, "node", true);
  }
  for (const [index, scene] of listOf(json.scenes).entries()) {
    for (const root of Array.isArray(scene.nodes) ? scene.nodes : []) yield referenceProblem(root, nodes, `a node of scene ${index}`, "node", true);
  }
  yield referenceProblem(json.scene, lengthOf(json.scenes), "The model's scene", "scene", false);
  for (const [index, skin] of listOf(json.skins).entries()) {
    for (const joint of Array.isArray(skin.joints) ? skin.joints : []) yield referenceProblem(joint, nodes, `a joint of skin ${index}`, "node", true);
    yield referenceProblem(skin.inverseBindMatrices, lengthOf(json.accessors), `skin ${index} inverseBindMatrices`, "accessor", false);
    yield referenceProblem(skin.skeleton, nodes, `skin ${index} skeleton`, "node", false);
  }
}

function* textureChecks(json: Json): Generator<string | null> {
  const views = lengthOf(json.bufferViews);
  for (const [index, image] of listOf(json.images).entries()) {
    yield image.uri === undefined ? null : `image ${index} is stored as a URI. Store textures in the file's binary chunk.`;
    yield referenceProblem(image.bufferView, views, `image ${index} bufferView`, "buffer view", true);
  }
  for (const [index, texture] of listOf(json.textures).entries()) {
    yield referenceProblem(texture.source, lengthOf(json.images), `texture ${index} source`, "image", false);
    yield referenceProblem(texture.sampler, lengthOf(json.samplers), `texture ${index} sampler`, "sampler", false);
  }
  yield* materialTextureChecks(json);
}

function* textureInfoChecks(material: unknown, label: string, textures: number): Generator<string | null> {
  const pending: [string, unknown][] = [["", material]];
  while (pending.length > 0) {
    const [key, value] = pending.pop()!;
    if (Array.isArray(value)) {
      for (const entry of value) pending.push([key, entry]);
      continue;
    }
    if (key.endsWith("Texture")) {
      const info = isPlainObject(value) ? value : {};
      yield referenceProblem(info.index, textures, `${label} ${key} index`, "texture", true);
      yield countProblem(info.texCoord, `${label} ${key} texCoord`, false);
    }
    if (!isPlainObject(value)) continue;
    for (const [childKey, child] of Object.entries(value)) if (childKey !== "extras") pending.push([childKey, child]);
  }
}

function* materialTextureChecks(json: Json): Generator<string | null> {
  const textures = lengthOf(json.textures);
  for (const [index, material] of listOf(json.materials).entries()) yield* textureInfoChecks(material, `material ${index}`, textures);
  const extensions = isPlainObject(json.extensions) ? json.extensions : {};
  const vrm0 = isPlainObject(extensions.VRM) ? extensions.VRM : {};
  for (const [index, properties] of listOf(vrm0.materialProperties).entries()) {
    const used = isPlainObject(properties.textureProperties) ? properties.textureProperties : {};
    for (const [name, texture] of Object.entries(used)) yield referenceProblem(texture, textures, `VRM material ${index} texture ${name}`, "texture", true);
  }
  const vrm0Meta = isPlainObject(vrm0.meta) ? vrm0.meta : {};
  yield referenceProblem(vrm0Meta.texture, textures, "The VRM thumbnail texture", "texture", false);
  const vrm1 = isPlainObject(extensions.VRMC_vrm) ? extensions.VRMC_vrm : {};
  const vrm1Meta = isPlainObject(vrm1.meta) ? vrm1.meta : {};
  yield referenceProblem(vrm1Meta.thumbnailImage, lengthOf(json.images), "The VRM thumbnail image", "image", false);
}

function* animationChecks(json: Json): Generator<string | null> {
  const accessors = lengthOf(json.accessors);
  for (const [index, animation] of listOf(json.animations).entries()) {
    const samplers = lengthOf(animation.samplers);
    for (const [samplerIndex, sampler] of listOf(animation.samplers).entries()) {
      const label = `animation ${index} sampler ${samplerIndex}`;
      yield referenceProblem(sampler.input, accessors, `${label} input`, "accessor", true);
      yield referenceProblem(sampler.output, accessors, `${label} output`, "accessor", true);
      yield animationDataProblem(json, sampler.input as number, `${label} input`, false);
      yield animationDataProblem(json, sampler.output as number, `${label} output`, true);
    }
    for (const [channelIndex, channel] of listOf(animation.channels).entries()) {
      yield referenceProblem(channel.sampler, samplers, `animation ${index} channel ${channelIndex} sampler`, "sampler", true);
      const target = isPlainObject(channel.target) ? channel.target : {};
      yield referenceProblem(target.node, lengthOf(json.nodes), `animation ${index} channel ${channelIndex} node`, "node", false);
    }
  }
}

function animationDataProblem(json: Json, accessorIndex: number, label: string, mayBeNormalized: boolean): string | null {
  const accessor = (json.accessors as unknown[])[accessorIndex];
  if (!isPlainObject(accessor)) return `${label} names an accessor that is not an object.`;
  if (mayBeNormalized && accessor.normalized === true) return null;
  return accessor.componentType === ANIMATION_FLOAT ? null : `${label} must be stored as 32-bit floats.`;
}

const LISTS_WITHOUT_EXTRAS = ["images", "textures", "samplers", "materials", "cameras", "skins", "animations", "accessors", "bufferViews", "buffers"];

function* sharedExtrasChecks(json: Json): Generator<string | null> {
  for (const key of LISTS_WITHOUT_EXTRAS) {
    for (const [index, entry] of listOf(json[key]).entries()) yield hasExtrasInside(entry) ? `${key} entry ${index} carries extras, which the loader may copy into every object made from it; extras are only accepted on meshes, primitives, nodes and scenes.` : null;
  }
}

function hasExtrasInside(root: unknown): boolean {
  const pending: unknown[] = [root];
  while (pending.length > 0) {
    const value = pending.pop();
    if (Array.isArray(value)) {
      pending.push(...value);
      continue;
    }
    if (!isPlainObject(value)) continue;
    if (value.extras !== undefined) return true;
    pending.push(...Object.values(value));
  }
  return false;
}

export function fieldProblem(json: Json): string | null {
  return firstProblem(bufferChecks(json)) ?? firstProblem(accessorChecks(json)) ?? firstProblem(meshChecks(json)) ?? firstProblem(nodeChecks(json)) ?? firstProblem(textureChecks(json)) ?? firstProblem(animationChecks(json)) ?? firstProblem(sharedExtrasChecks(json));
}
