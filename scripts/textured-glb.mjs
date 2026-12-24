import { ARRAY_BUFFER, BufferBuilder, ELEMENT_ARRAY_BUFFER, FLOAT, UNSIGNED_SHORT, boundsOf, packGlb } from "./glb-pack.mjs";
import { encodePng } from "./png.mjs";

const LINEAR_FILTER = 9729;
const LINEAR_MIPMAP_LINEAR_FILTER = 9987;
const REPEAT = 10497;
const CLAMP_TO_EDGE = 33071;
const DEFAULT_ROUGHNESS = 0.9;
const MAX_SHORT_INDEXED_VERTICES = 65535;

function imageCoordinates(geometry, [across, down]) {
  const source = geometry.getAttribute("uv");
  const out = new Float32Array(source.count * 2);
  for (let index = 0; index < source.count; index += 1) {
    out[index * 2] = source.getX(index) * across;
    out[index * 2 + 1] = (1 - source.getY(index)) * down;
  }
  return out;
}

export class ModelBuilder {
  constructor() {
    this.buffers = new BufferBuilder();
    this.images = [];
    this.textures = [];
    this.textureOf = new Map();
    this.materials = [];
    this.materialOf = new Map();
    this.meshes = [];
  }

  texture(image, clamped) {
    if (!this.textureOf.has(image)) {
      this.images.push({ bufferView: this.buffers.add(encodePng(image)), mimeType: "image/png" });
      this.textures.push({ source: this.images.length - 1, sampler: clamped ? 1 : 0 });
      this.textureOf.set(image, this.textures.length - 1);
    }
    return this.textureOf.get(image);
  }

  material(look) {
    if (!this.materialOf.has(look)) {
      const pbrMetallicRoughness = { baseColorFactor: look.factor ?? [1, 1, 1, 1], metallicFactor: look.metallic ?? 0, roughnessFactor: look.roughness ?? DEFAULT_ROUGHNESS };
      if (look.map) pbrMetallicRoughness.baseColorTexture = { index: this.texture(look.map, look.clamped) };
      const material = { name: look.name, pbrMetallicRoughness };
      if (look.normal) material.normalTexture = { index: this.texture(look.normal, look.clamped) };
      if (look.alphaMode) material.alphaMode = look.alphaMode;
      if (look.doubleSided) material.doubleSided = true;
      this.materials.push(material);
      this.materialOf.set(look, this.materials.length - 1);
    }
    return this.materialOf.get(look);
  }

  vertexData(values, componentType, size, type, extra) {
    return this.buffers.accessor(this.buffers.add(values, ARRAY_BUFFER), componentType, values.length / size, type, extra);
  }

  mesh(name, { geometry, look, repeat = [1, 1], joints, weights }) {
    const positions = new Float32Array(geometry.getAttribute("position").array);
    if (positions.length / 3 > MAX_SHORT_INDEXED_VERTICES) throw new Error(`${name} has too many points for short indices`);
    const indices = new Uint16Array(geometry.getIndex().array);
    const attributes = {
      POSITION: this.vertexData(positions, FLOAT, 3, "VEC3", boundsOf(positions)),
      NORMAL: this.vertexData(new Float32Array(geometry.getAttribute("normal").array), FLOAT, 3, "VEC3"),
    };
    if (look.map) attributes.TEXCOORD_0 = this.vertexData(imageCoordinates(geometry, repeat), FLOAT, 2, "VEC2");
    if (joints) {
      attributes.JOINTS_0 = this.vertexData(joints, UNSIGNED_SHORT, 4, "VEC4");
      attributes.WEIGHTS_0 = this.vertexData(weights, FLOAT, 4, "VEC4");
    }
    const primitive = { attributes, indices: this.buffers.accessor(this.buffers.add(indices, ELEMENT_ARRAY_BUFFER), UNSIGNED_SHORT, indices.length, "SCALAR"), material: this.material(look) };
    this.meshes.push({ name, primitives: [primitive] });
    return this.meshes.length - 1;
  }

  pack(generator, scene) {
    const binary = this.buffers.binary();
    const sampler = { magFilter: LINEAR_FILTER, minFilter: LINEAR_MIPMAP_LINEAR_FILTER };
    const pictures = this.images.length === 0 ? {} : {
      images: this.images,
      textures: this.textures,
      samplers: [{ ...sampler, wrapS: REPEAT, wrapT: REPEAT }, { ...sampler, wrapS: CLAMP_TO_EDGE, wrapT: CLAMP_TO_EDGE }],
    };
    return packGlb(
      {
        asset: { version: "2.0", generator },
        ...scene,
        meshes: this.meshes,
        materials: this.materials,
        ...pictures,
        buffers: [{ byteLength: binary.length }],
        bufferViews: this.buffers.views,
        accessors: this.buffers.accessors,
      },
      binary,
    );
  }
}
