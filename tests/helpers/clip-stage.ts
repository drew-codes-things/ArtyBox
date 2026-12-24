import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import * as THREE from "three";
import type { VRMAnimation } from "@pixiv/three-vrm-animation";
import { closeUpFraming } from "../../src/framing";
import { CHANNELS_PER_POINT, SAMPLE_GRID } from "../../src/flashguard";
import { AVATAR_FILL, AVATAR_KEY } from "../../src/scenes/kit";
import type { Colour } from "./fake-frame";
import { PUBLIC_DIR, playback, type Character } from "./motion-rig";

const JSON_CHUNK_START = 20;
const CHUNK_HEADER = 8;
const PNG_SIGNATURE = 8;
const PNG_CHUNK_EXTRA = 12;
const RGB = 3;
const RGBA = 4;
const OPAQUE = 255;
const LARGEST_TEXTURE_SIDE = 256;
const FOV = 28;
const SHADE_ENDS_AT = 0.05;
const SHADE_SOFTNESS = 0.1;
const FILL_LIGHT = AVATAR_FILL.intensity / Math.PI;
const KEY_LIGHT = AVATAR_KEY.intensity / Math.PI;
const RIM_LIGHT = 0.08;
const LIGHT_LEVELS = 256;
const SETTLE_FRAMES = 30;
const WEIGHTS_PER_VERTEX = 4;
const MATRIX_SIZE = 16;
const SAMPLES_ACROSS = 2;
const SAMPLES_PER_PIXEL = SAMPLES_ACROSS * SAMPLES_ACROSS;

interface Texture {
  width: number;
  height: number;
  rgb: Uint8Array;
}

interface Skin {
  texture: Texture;
  tones: readonly Float32Array[];
  outline: Outline | null;
}

interface Outline {
  metres: number;
  colour: readonly number[];
}

interface MtoonMaterial {
  shadeColorFactor: number[];
  outlineWidthMode?: string;
  outlineWidthFactor?: number;
  outlineColorFactor?: number[];
}

interface Part extends Skin {
  mesh: THREE.SkinnedMesh;
  screen: Float32Array;
  towardsKey: Float32Array;
}

export interface Size {
  width: number;
  height: number;
}

export function pointsForGuard(picture: Uint8Array, { width, height }: Size): Uint8Array {
  const { columns, rows } = SAMPLE_GRID;
  const points = new Uint8Array(columns * rows * CHANNELS_PER_POINT);
  for (let point = 0; point < columns * rows; point += 1) {
    const x = Math.floor((((point % columns) + 0.5) * width) / columns);
    const y = Math.floor(((Math.floor(point / columns) + 0.5) * height) / rows);
    const from = (y * width + x) * RGBA;
    points.set(picture.subarray(from, from + RGBA), point * CHANNELS_PER_POINT);
  }
  return points;
}

function paeth(left: number, up: number, corner: number): number {
  const guess = left + up - corner;
  const [toLeft, toUp, toCorner] = [Math.abs(guess - left), Math.abs(guess - up), Math.abs(guess - corner)];
  if (toLeft <= toUp && toLeft <= toCorner) return left;
  return toUp <= toCorner ? up : corner;
}

function unfiltered(rows: Buffer, width: number, height: number): Uint8Array {
  const stride = width * RGB;
  const rgb = new Uint8Array(stride * height);
  for (let row = 0; row < height; row += 1) {
    const filter = rows[row * (stride + 1)]!;
    for (let at = 0; at < stride; at += 1) {
      const to = row * stride + at;
      const left = at >= RGB ? rgb[to - RGB]! : 0;
      const up = row > 0 ? rgb[to - stride]! : 0;
      const corner = at >= RGB && row > 0 ? rgb[to - stride - RGB]! : 0;
      const predicted = [0, left, up, (left + up) >> 1, paeth(left, up, corner)][filter]!;
      rgb[to] = rows[row * (stride + 1) + 1 + at]! + predicted;
    }
  }
  return rgb;
}

function decodeRgbPng(png: Buffer): Texture {
  const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
  const [bits, colourType, , , interlace] = png.subarray(24, 29);
  if (bits !== 8 || colourType !== 2 || interlace !== 0) throw new Error(`the texture is not a plain RGB picture: ${bits} bits, type ${colourType}, interlace ${interlace}`);
  const packed: Buffer[] = [];
  for (let at = PNG_SIGNATURE; at < png.length; at += png.readUInt32BE(at) + PNG_CHUNK_EXTRA) {
    if (png.toString("latin1", at + 4, at + 8) === "IDAT") packed.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  }
  return { width, height, rgb: unfiltered(inflateSync(Buffer.concat(packed)), width, height) };
}

function shrunk({ width, height, rgb }: Texture): Texture {
  const step = Math.max(1, Math.ceil(Math.max(width, height) / LARGEST_TEXTURE_SIDE));
  const small = { width: Math.floor(width / step), height: Math.floor(height / step) };
  const averaged = new Uint8Array(small.width * small.height * RGB);
  for (let at = 0; at < averaged.length; at += 1) {
    const channel = at % RGB;
    const pixel = Math.floor(at / RGB);
    const from = (Math.floor(pixel / small.width) * width + (pixel % small.width)) * step;
    let sum = 0;
    for (let row = 0; row < step; row += 1) for (let column = 0; column < step; column += 1) sum += rgb[(from + row * width + column) * RGB + channel]!;
    averaged[at] = sum / (step * step);
  }
  return { ...small, rgb: averaged };
}

function gammaShare(linear: number): number {
  return linear ** (1 / 2.2);
}

function tonesFrom(shade: number): Float32Array {
  return Float32Array.from({ length: LIGHT_LEVELS }, (_, level) => {
    const litShare = level / (LIGHT_LEVELS - 1);
    return gammaShare(FILL_LIGHT + RIM_LIGHT + KEY_LIGHT * (shade + (1 - shade) * litShare));
  });
}

function outlineOf({ outlineWidthMode = "none", outlineWidthFactor = 0, outlineColorFactor = [0, 0, 0] }: MtoonMaterial): Outline | null {
  if (outlineWidthMode === "none") return null;
  return { metres: outlineWidthFactor, colour: outlineColorFactor.map((share) => gammaShare(share) * OPAQUE) };
}

function skinsOf(name: string): Map<string, Skin> {
  const bytes = readFileSync(join(PUBLIC_DIR, "avatars", `${name}.vrm`));
  const jsonLength = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.toString("utf8", JSON_CHUNK_START, JSON_CHUNK_START + jsonLength));
  const binary = bytes.subarray(JSON_CHUNK_START + jsonLength + CHUNK_HEADER);
  return new Map(
    json.materials.map((material: { name: string; pbrMetallicRoughness: { baseColorTexture: { index: number } }; extensions: { VRMC_materials_mtoon: MtoonMaterial } }) => {
      const image = json.images[json.textures[material.pbrMetallicRoughness.baseColorTexture.index].source];
      const { byteOffset = 0, byteLength } = json.bufferViews[image.bufferView];
      const texture = shrunk(decodeRgbPng(binary.subarray(byteOffset, byteOffset + byteLength)));
      const toon = material.extensions.VRMC_materials_mtoon;
      return [material.name, { texture, outline: outlineOf(toon), tones: toon.shadeColorFactor.map(tonesFrom) }];
    }),
  );
}

export class ClipStage {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly parts: Part[] = [];
  private readonly size: Size;
  private readonly depth: Float32Array;
  private readonly empty: Uint8Array;
  private readonly key = new THREE.Vector3(...AVATAR_KEY.position).normalize();

  constructor(
    private readonly character: Character,
    characterName: string,
    private readonly shown: Size,
    backdrop: Colour,
  ) {
    this.size = { width: shown.width * SAMPLES_ACROSS, height: shown.height * SAMPLES_ACROSS };
    const { vrm } = character;
    const skins = skinsOf(characterName);
    vrm.scene.traverse((node) => {
      const mesh = node as THREE.SkinnedMesh;
      if (!mesh.isSkinnedMesh) return;
      const { count } = mesh.geometry.getAttribute("position");
      this.parts.push({ mesh, ...skins.get((mesh.material as THREE.Material).name)!, screen: new Float32Array(count * 3), towardsKey: new Float32Array(count) });
    });
    this.depth = new Float32Array(this.size.width * this.size.height);
    this.empty = Uint8Array.from({ length: this.depth.length * RGBA }, (_, at) => backdrop[at % RGBA] ?? OPAQUE);
    this.camera = this.closeUp();
  }

  private closeUp(): THREE.PerspectiveCamera {
    const { vrm } = this.character;
    const head = vrm.humanoid.getNormalizedBoneNode("head")!.getWorldPosition(new THREE.Vector3()).y;
    const box = new THREE.Box3().setFromObject(vrm.scene);
    const aspect = this.size.width / this.size.height;
    const { cameraY, lookY, distance } = closeUpFraming(head, box.max.y - box.min.y, FOV, aspect);
    const camera = new THREE.PerspectiveCamera(FOV, aspect, 0.05, 100);
    camera.position.set(0, cameraY, distance);
    camera.lookAt(0, lookY, 0);
    camera.updateMatrixWorld(true);
    return camera;
  }

  *play(animation: VRMAnimation, framesPerSecond: number, loops: boolean, extraSeconds = 0): Generator<Uint8Array> {
    const { vrm } = this.character;
    const player = playback(this.character, animation);
    const { duration } = player.clip;
    const frames = Math.round((duration + extraSeconds) * framesPerSecond);
    const pose = (seconds: number): void => {
      player.seek(loops ? seconds % duration : Math.min(seconds, duration - 1e-4));
      vrm.update(1 / framesPerSecond);
      vrm.scene.updateMatrixWorld(true);
    };
    player.seek(0);
    vrm.springBoneManager?.reset();
    for (let frame = 0; frame < SETTLE_FRAMES; frame += 1) pose(0);
    for (let frame = 0; frame < frames; frame += 1) {
      pose(frame / framesPerSecond);
      yield this.picture();
    }
    player.close();
  }

  private picture(): Uint8Array {
    const pixels = this.empty.slice();
    this.depth.fill(Infinity);
    for (const part of this.parts) {
      this.project(part, 0);
      this.fill(part, pixels, false);
      if (!part.outline) continue;
      this.project(part, part.outline.metres);
      this.fill(part, pixels, true);
    }
    return this.smoothed(pixels);
  }

  private smoothed(samples: Uint8Array): Uint8Array {
    const { width, height } = this.shown;
    const acrossSamples = this.size.width * RGBA;
    const pixels = new Float32Array(width * height * RGBA);
    for (let row = 0; row < this.size.height; row += 1) {
      const toRow = Math.floor(row / SAMPLES_ACROSS) * width;
      for (let column = 0; column < this.size.width; column += 1) {
        const to = (toRow + Math.floor(column / SAMPLES_ACROSS)) * RGBA;
        const from = row * acrossSamples + column * RGBA;
        for (let channel = 0; channel < RGBA; channel += 1) pixels[to + channel]! += samples[from + channel]! / SAMPLES_PER_PIXEL;
      }
    }
    return Uint8Array.from(pixels);
  }

  private project({ mesh, screen, towardsKey }: Part, metresOutwards: number): void {
    const { width, height } = this.size;
    const { geometry, skeleton } = mesh;
    const [positions, normals, joints, weights] = ["position", "normal", "skinIndex", "skinWeight"].map((name) => geometry.getAttribute(name)!.array) as [Float32Array, Float32Array, Uint16Array, Float32Array];
    skeleton.update();
    const bones = skeleton.boneMatrices!;
    const view = new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse).elements;
    const skin = new Float64Array(MATRIX_SIZE);
    for (let vertex = 0; vertex < screen.length / 3; vertex += 1) {
      skin.fill(0);
      for (let slot = vertex * WEIGHTS_PER_VERTEX; slot < (vertex + 1) * WEIGHTS_PER_VERTEX; slot += 1) {
        const weight = weights[slot]!;
        if (weight === 0) continue;
        const from = joints[slot]! * MATRIX_SIZE;
        for (let entry = 0; entry < MATRIX_SIZE; entry += 1) skin[entry]! += bones[from + entry]! * weight;
      }
      const at = vertex * 3;
      const [px, py, pz] = [positions[at]!, positions[at + 1]!, positions[at + 2]!];
      const [nx, ny, nz] = [normals[at]!, normals[at + 1]!, normals[at + 2]!];
      const turnedX = skin[0]! * nx + skin[4]! * ny + skin[8]! * nz;
      const turnedY = skin[1]! * nx + skin[5]! * ny + skin[9]! * nz;
      const turnedZ = skin[2]! * nx + skin[6]! * ny + skin[10]! * nz;
      const scale = 1 / Math.hypot(turnedX, turnedY, turnedZ);
      const x = skin[0]! * px + skin[4]! * py + skin[8]! * pz + skin[12]! + turnedX * scale * metresOutwards;
      const y = skin[1]! * px + skin[5]! * py + skin[9]! * pz + skin[13]! + turnedY * scale * metresOutwards;
      const z = skin[2]! * px + skin[6]! * py + skin[10]! * pz + skin[14]! + turnedZ * scale * metresOutwards;
      const nearness = 1 / (view[3]! * x + view[7]! * y + view[11]! * z + view[15]!);
      screen[at] = (((view[0]! * x + view[4]! * y + view[8]! * z + view[12]!) * nearness + 1) / 2) * width;
      screen[at + 1] = ((1 - (view[1]! * x + view[5]! * y + view[9]! * z + view[13]!) * nearness) / 2) * height;
      screen[at + 2] = (view[2]! * x + view[6]! * y + view[10]! * z + view[14]!) * nearness;
      towardsKey[vertex] = (turnedX * this.key.x + turnedY * this.key.y + turnedZ * this.key.z) * scale;
    }
  }

  private fill({ mesh, screen, towardsKey, texture, tones, outline }: Part, pixels: Uint8Array, isOutline: boolean): void {
    const { width, height } = this.size;
    const places = mesh.geometry.getAttribute("uv")!.array;
    const corners = mesh.geometry.getIndex()!.array;
    for (let first = 0; first < corners.length; first += 3) {
      const a = corners[first]!;
      const b = corners[first + 1]!;
      const c = corners[first + 2]!;
      const ax = screen[a * 3]!;
      const ay = screen[a * 3 + 1]!;
      const toBx = screen[b * 3]! - ax;
      const toBy = screen[b * 3 + 1]! - ay;
      const toCx = screen[c * 3]! - ax;
      const toCy = screen[c * 3 + 1]! - ay;
      const area = toBx * toCy - toBy * toCx;
      if (area === 0 || (isOutline && area < 0)) continue;
      const left = Math.max(0, Math.ceil(ax + Math.min(0, toBx, toCx) - 0.5));
      const right = Math.min(width - 1, Math.floor(ax + Math.max(0, toBx, toCx) - 0.5));
      const top = Math.max(0, Math.ceil(ay + Math.min(0, toBy, toCy) - 0.5));
      const bottom = Math.min(height - 1, Math.floor(ay + Math.max(0, toBy, toCy) - 0.5));
      for (let row = top; row <= bottom; row += 1) {
        for (let column = left; column <= right; column += 1) {
          const x = column + 0.5 - ax;
          const y = row + 0.5 - ay;
          const ofB = (x * toCy - y * toCx) / area;
          const ofC = (toBx * y - toBy * x) / area;
          const ofA = 1 - ofB - ofC;
          if (ofA < 0 || ofB < 0 || ofC < 0) continue;
          const pixel = row * width + column;
          const depth = ofA * screen[a * 3 + 2]! + ofB * screen[b * 3 + 2]! + ofC * screen[c * 3 + 2]!;
          if (depth >= this.depth[pixel]!) continue;
          this.depth[pixel] = depth;
          if (isOutline) {
            for (let channel = 0; channel < RGB; channel += 1) pixels[pixel * RGBA + channel] = outline!.colour[channel]!;
            continue;
          }
          const u = ofA * places[a * 2]! + ofB * places[b * 2]! + ofC * places[c * 2]!;
          const v = ofA * places[a * 2 + 1]! + ofB * places[b * 2 + 1]! + ofC * places[c * 2 + 1]!;
          const texel = Math.floor((v - Math.floor(v)) * texture.height) * texture.width + Math.floor((u - Math.floor(u)) * texture.width);
          const facing = ofA * towardsKey[a]! + ofB * towardsKey[b]! + ofC * towardsKey[c]!;
          const litShare = Math.min(1, Math.max(0, (facing - SHADE_ENDS_AT + SHADE_SOFTNESS) / (2 * SHADE_SOFTNESS)));
          const level = Math.round(litShare * (LIGHT_LEVELS - 1));
          for (let channel = 0; channel < RGB; channel += 1) pixels[pixel * RGBA + channel] = texture.rgb[texel * RGB + channel]! * tones[channel]![level]!;
        }
      }
    }
  }
}
