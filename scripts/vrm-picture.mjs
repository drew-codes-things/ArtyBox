import * as THREE from "three";
import { imageBytes, readAccessor } from "./glb-read.mjs";
import { UnsupportedPngError, decodePng } from "./png.mjs";
import { linearFromSrgb, srgbFromLinear } from "./textures.mjs";

const PICTURE_SIZE = 256;
const FRAME_MARGIN = 1.1;
const SMALLEST_FRAME = 1e-4;
const DEFAULT_CUTOFF = 0.5;
const SOLID_ALPHA = 0.5;
const AMBIENT = 0.45;
const LIGHT_FROM_VIEWER = new THREE.Vector3(0.35, 0.5, 0.79).normalize();
const NOBODY = -1;
const TRIANGLES = 4;
const TRIANGLE_STRIP = 5;
const TRIANGLE_FAN = 6;
const CLAMP_TO_EDGE = 33071;
const PNG_FIRST_BYTE = 0x89;
const BYTE = 255;
const WORK_PER_TRIANGLE = 16;
const MAX_PICTURE_WORK = 64 * 1024 * 1024;
const LINEAR_OF_BYTE = Float64Array.from({ length: 256 }, (_, value) => linearFromSrgb(value / BYTE));

export class TooMuchToDrawError extends Error {}

export const VIEWS = { front: 0, side: Math.PI / 2 };

function listOf(value) {
  return Array.isArray(value) ? value : [];
}

export function localMatrix(node) {
  if (node.matrix) return new THREE.Matrix4().multiply(new THREE.Matrix4().fromArray(node.matrix));
  return new THREE.Matrix4().compose(
    new THREE.Vector3().fromArray(node.translation ?? [0, 0, 0]),
    new THREE.Quaternion().fromArray(node.rotation ?? [0, 0, 0, 1]),
    new THREE.Vector3().fromArray(node.scale ?? [1, 1, 1]),
  );
}

export function worldMatrices(json, base = new THREE.Matrix4()) {
  const nodes = json.nodes ?? [];
  const worlds = new Array(nodes.length);
  const pending = listOf(json.scenes?.[json.scene ?? 0]?.nodes).map((index) => [index, base]);
  while (pending.length > 0) {
    const [index, parent] = pending.pop();
    worlds[index] = parent.clone().multiply(localMatrix(nodes[index]));
    for (const child of listOf(nodes[index].children)) pending.push([child, worlds[index]]);
  }
  return worlds;
}

function triangleList(indices, mode) {
  if (mode === TRIANGLES) return indices;
  const out = [];
  for (let corner = 2; corner < indices.length; corner += 1) {
    if (mode === TRIANGLE_FAN) out.push(indices[0], indices[corner - 1], indices[corner]);
    else if (corner % 2 === 0) out.push(indices[corner - 2], indices[corner - 1], indices[corner]);
    else out.push(indices[corner - 1], indices[corner - 2], indices[corner]);
  }
  return out;
}

function jointMatrices(model, skin, worlds) {
  const inverses = skin.inverseBindMatrices === undefined ? null : readAccessor(model, skin.inverseBindMatrices).values;
  return skin.joints.map((joint, index) => {
    const matrix = (worlds[joint] ?? new THREE.Matrix4()).clone();
    return inverses ? matrix.multiply(new THREE.Matrix4().fromArray(inverses, index * 16)) : matrix;
  });
}

function skinnedPoints(model, attributes, points, matrices) {
  const joints = readAccessor(model, attributes.JOINTS_0).values;
  const weights = readAccessor(model, attributes.WEIGHTS_0).values;
  const out = new Float64Array(points.length);
  const point = new THREE.Vector3();
  for (let start = 0, slot = 0; start < points.length; start += 3, slot += 4) {
    const total = weights[slot] + weights[slot + 1] + weights[slot + 2] + weights[slot + 3];
    for (let influence = 0; influence < 4; influence += 1) {
      const weight = weights[slot + influence] / total;
      if (weight === 0) continue;
      point.fromArray(points, start).applyMatrix4(matrices[joints[slot + influence]]);
      out[start] += point.x * weight;
      out[start + 1] += point.y * weight;
      out[start + 2] += point.z * weight;
    }
  }
  return out;
}

function placedPoints(points, matrix) {
  const out = new Float64Array(points.length);
  const point = new THREE.Vector3();
  for (let start = 0; start < points.length; start += 3) point.fromArray(points, start).applyMatrix4(matrix).toArray(out, start);
  return out;
}

function drawableImage(bytes) {
  if (bytes[0] !== PNG_FIRST_BYTE) return null;
  try {
    return decodePng(bytes);
  } catch (error) {
    if (error instanceof UnsupportedPngError) return null;
    throw error;
  }
}

function textureReader(model) {
  const decoded = new Map();
  return (info) => {
    const texture = info && model.json.textures[info.index];
    if (texture?.source === undefined) return null;
    if (!decoded.has(texture.source)) decoded.set(texture.source, drawableImage(imageBytes(model, texture.source)));
    const image = decoded.get(texture.source);
    const sampler = model.json.samplers?.[texture.sampler] ?? {};
    return image && { image, clampS: sampler.wrapS === CLAMP_TO_EDGE, clampT: sampler.wrapT === CLAMP_TO_EDGE };
  };
}

function lookOf(material, readTexture) {
  const surface = material?.pbrMetallicRoughness ?? {};
  return {
    factor: surface.baseColorFactor ?? [1, 1, 1, 1],
    texture: readTexture(surface.baseColorTexture),
    coordinates: `TEXCOORD_${surface.baseColorTexture?.texCoord ?? 0}`,
    alphaMode: material?.alphaMode ?? "OPAQUE",
    cutoff: material?.alphaCutoff ?? DEFAULT_CUTOFF,
    doubleSided: material?.doubleSided === true,
  };
}

export function drawablesOf(model, { base = new THREE.Matrix4(), owner = 0 } = {}) {
  const { json } = model;
  const worlds = worldMatrices(json, base);
  const readTexture = textureReader(model);
  const looks = (json.materials ?? []).map((material) => lookOf(material, readTexture));
  const plainLook = lookOf(undefined, readTexture);
  const drawables = [];
  (json.nodes ?? []).forEach((node, nodeIndex) => {
    if (node.mesh === undefined || !worlds[nodeIndex]) return;
    const matrices = node.skin === undefined ? null : jointMatrices(model, json.skins[node.skin], worlds);
    for (const primitive of json.meshes[node.mesh].primitives) {
      const { attributes, mode = TRIANGLES } = primitive;
      if (attributes.POSITION === undefined || ![TRIANGLES, TRIANGLE_STRIP, TRIANGLE_FAN].includes(mode)) continue;
      const stored = readAccessor(model, attributes.POSITION).values;
      const isSkinned = matrices !== null && attributes.JOINTS_0 !== undefined && attributes.WEIGHTS_0 !== undefined;
      const indices = primitive.indices === undefined ? Array.from({ length: stored.length / 3 }, (_, index) => index) : readAccessor(model, primitive.indices).values;
      const look = looks[primitive.material] ?? plainLook;
      drawables.push({
        owner,
        nodeIndex,
        look,
        points: isSkinned ? skinnedPoints(model, attributes, stored, matrices) : placedPoints(stored, worlds[nodeIndex]),
        coordinates: attributes[look.coordinates] === undefined ? null : readAccessor(model, attributes[look.coordinates]).values,
        indices: triangleList(indices, mode),
        isMirrored: worlds[nodeIndex].determinant() < 0,
      });
    }
  });
  return drawables;
}

function cameraAt(yaw) {
  return { right: [Math.cos(yaw), -Math.sin(yaw)], toViewer: [Math.sin(yaw), Math.cos(yaw)] };
}

function projected(points, { right, toViewer }) {
  const out = new Float64Array(points.length);
  for (let start = 0; start < points.length; start += 3) {
    out[start] = points[start] * right[0] + points[start + 2] * right[1];
    out[start + 1] = points[start + 1];
    out[start + 2] = points[start] * toViewer[0] + points[start + 2] * toViewer[1];
  }
  return out;
}

function frameAround(shapes) {
  const low = [Infinity, Infinity];
  const high = [-Infinity, -Infinity];
  for (const { drawable, screen } of shapes) {
    for (const index of drawable.indices) {
      for (const axis of [0, 1]) {
        const value = screen[index * 3 + axis];
        if (!Number.isFinite(value)) continue;
        low[axis] = Math.min(low[axis], value);
        high[axis] = Math.max(high[axis], value);
      }
    }
  }
  if (!Number.isFinite(low[0]) || !Number.isFinite(low[1])) return null;
  const size = Math.max(high[0] - low[0], high[1] - low[1], SMALLEST_FRAME) * FRAME_MARGIN;
  return { left: (low[0] + high[0] - size) / 2, top: (low[1] + high[1] + size) / 2, size };
}

function wrapped(value, clamped) {
  return clamped ? Math.min(1, Math.max(0, value)) : value - Math.floor(value);
}

function sampled({ factor, texture }, u, v) {
  if (!texture || !Number.isFinite(u) || !Number.isFinite(v)) return factor;
  const { image, clampS, clampT } = texture;
  const x = Math.min(image.width - 1, Math.floor(wrapped(u, clampS) * image.width));
  const y = Math.min(image.height - 1, Math.floor(wrapped(v, clampT) * image.height));
  const at = (y * image.width + x) * image.channels;
  const isGrey = image.channels < 3;
  const hasAlpha = image.channels % 2 === 0;
  const channel = (index) => LINEAR_OF_BYTE[image.pixels[at + (isGrey ? 0 : index)]] * factor[index];
  return [channel(0), channel(1), channel(2), hasAlpha ? (image.pixels[at + image.channels - 1] / BYTE) * factor[3] : factor[3]];
}

class Canvas {
  constructor(size, frame) {
    this.size = size;
    this.frame = frame;
    this.colors = new Float64Array(size * size * 4);
    this.depths = new Float64Array(size * size).fill(-Infinity);
    this.owners = new Int32Array(size * size).fill(NOBODY);
    this.work = 0;
  }

  spend(work) {
    this.work += work;
    if (this.work > MAX_PICTURE_WORK) throw new TooMuchToDrawError(`one picture takes more than ${MAX_PICTURE_WORK} steps to draw`);
  }

  corner(screen, index) {
    const scale = this.size / this.frame.size;
    return [(screen[index * 3] - this.frame.left) * scale, (this.frame.top - screen[index * 3 + 1]) * scale, screen[index * 3 + 2]];
  }

  paint(at, depth, color, light, { look, owner }) {
    const alpha = Math.min(1, Math.max(0, color[3]));
    if (look.alphaMode === "MASK" && alpha < look.cutoff) return;
    const strength = look.alphaMode === "BLEND" ? alpha : 1;
    if (strength <= 0) return;
    const before = this.colors[at * 4 + 3];
    const total = strength + before * (1 - strength);
    for (let channel = 0; channel < 3; channel += 1) {
      this.colors[at * 4 + channel] = (color[channel] * light * strength + this.colors[at * 4 + channel] * before * (1 - strength)) / total;
    }
    this.colors[at * 4 + 3] = total;
    if (strength < SOLID_ALPHA) return;
    this.owners[at] = owner;
    this.depths[at] = depth;
  }

  image() {
    const pixels = new Uint8Array(this.size * this.size * 4);
    for (let index = 0; index < pixels.length; index += 1) {
      const isAlpha = index % 4 === 3;
      pixels[index] = Math.round(Math.min(1, isAlpha ? this.colors[index] : srgbFromLinear(this.colors[index])) * BYTE);
    }
    return { width: this.size, height: this.size, channels: 4, colorSpace: "srgb", pixels };
  }
}

function facingLight(a, b, c) {
  const normal = new THREE.Vector3(b[0] - a[0], a[1] - b[1], b[2] - a[2]).cross(new THREE.Vector3(c[0] - a[0], a[1] - c[1], c[2] - a[2])).normalize();
  if (normal.z < 0) normal.negate();
  return AMBIENT + (1 - AMBIENT) * Math.max(0, normal.dot(LIGHT_FROM_VIEWER));
}

function drawTriangle(canvas, { drawable, screen }, corners, scale) {
  canvas.spend(WORK_PER_TRIANGLE);
  const [a, b, c] = corners.map((index) => canvas.corner(screen, index));
  if (![...a, ...b, ...c].every(Number.isFinite)) return;
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
  const facesViewer = drawable.isMirrored ? area > 0 : area < 0;
  if (area === 0 || (!facesViewer && !drawable.look.doubleSided)) return;
  const light = facingLight(...[a, b, c].map(([x, y, depth]) => [x, y, depth * scale]));
  const last = canvas.size - 1;
  const startX = Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]) - 0.5));
  const endX = Math.min(last, Math.floor(Math.max(a[0], b[0], c[0]) - 0.5));
  const startY = Math.max(0, Math.ceil(Math.min(a[1], b[1], c[1]) - 0.5));
  const endY = Math.min(last, Math.floor(Math.max(a[1], b[1], c[1]) - 0.5));
  canvas.spend(Math.max(0, endX - startX + 1) * Math.max(0, endY - startY + 1));
  const uv = drawable.coordinates;
  for (let y = startY; y <= endY; y += 1) {
    for (let x = startX; x <= endX; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;
      const shareB = ((px - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (py - a[1])) / area;
      const shareC = ((b[0] - a[0]) * (py - a[1]) - (px - a[0]) * (b[1] - a[1])) / area;
      const shareA = 1 - shareB - shareC;
      if (shareA < 0 || shareB < 0 || shareC < 0) continue;
      const at = y * canvas.size + x;
      const depth = a[2] * shareA + b[2] * shareB + c[2] * shareC;
      if (depth <= canvas.depths[at]) continue;
      const mixed = (part) => (uv ? uv[corners[0] * 2 + part] * shareA + uv[corners[1] * 2 + part] * shareB + uv[corners[2] * 2 + part] * shareC : NaN);
      canvas.paint(at, depth, sampled(drawable.look, mixed(0), mixed(1)), light, drawable);
    }
  }
}

export function drawPicture(drawables, { yaw = 0, size = PICTURE_SIZE, focus } = {}) {
  const camera = cameraAt(yaw);
  const shapes = drawables.map((drawable) => ({ drawable, screen: projected(drawable.points, camera) }));
  const focused = focus === undefined ? shapes : shapes.filter(({ drawable }) => drawable.owner === focus);
  const canvas = new Canvas(size, frameAround(focused) ?? { left: 0, top: 0, size: 1 });
  const isBlended = ({ drawable }) => drawable.look.alphaMode === "BLEND";
  for (const shape of [...shapes.filter((entry) => !isBlended(entry)), ...shapes.filter(isBlended)]) {
    const { indices } = shape.drawable;
    for (let start = 0; start + 2 < indices.length; start += 3) drawTriangle(canvas, shape, [indices[start], indices[start + 1], indices[start + 2]], size / canvas.frame.size);
  }
  return { image: canvas.image(), owners: canvas.owners };
}

export function shareSeen({ owners }, owner) {
  const seen = owners.reduce((total, entry) => total + (owner === undefined ? entry !== NOBODY : entry === owner), 0);
  return seen / owners.length;
}
