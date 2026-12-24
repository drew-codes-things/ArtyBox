import { packTestGlb } from "./glb";

export type Json = Record<string, any>;

export interface Finding {
  level: "problem" | "note";
  area: string;
  text: string;
  detail?: string;
}

export interface PixelImage {
  width: number;
  height: number;
  channels: number;
  colorSpace: "srgb" | "linear";
  pixels: Uint8Array;
}

export interface Attach {
  bone: string;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: number;
}

export interface Accessory {
  id: string;
  name: string;
  attach: Attach;
}

export interface MadeFile {
  name: string;
  bytes: Uint8Array;
  attach?: Attach;
  part?: string;
}

export interface Drawable {
  owner: number;
  look: { factor: number[]; texture: null; alphaMode: string; cutoff: number; doubleSided: boolean };
  points: Float64Array;
  coordinates: null;
  indices: Uint32Array;
  isMirrored: boolean;
}

interface CheckOptions {
  figureBytes?: Uint8Array;
  attach?: Attach;
  part?: string;
}

const SCRIPTS = "../../scripts";

export const { readGlb, readAccessor, imageBytes } = (await import(`${SCRIPTS}/glb-read.mjs`)) as {
  readGlb(bytes: Uint8Array): { json: Json; binary: Uint8Array };
  readAccessor(model: { json: Json; binary: Uint8Array }, index: number): { size: number; values: Float64Array };
  imageBytes(model: { json: Json; binary: Uint8Array }, index: number): Uint8Array;
};
export const { decodePng, encodePng } = (await import(`${SCRIPTS}/png.mjs`)) as { decodePng(bytes: Uint8Array): PixelImage; encodePng(image: PixelImage): Uint8Array };
export const { drawPicture } = (await import(`${SCRIPTS}/vrm-picture.mjs`)) as { drawPicture(drawables: Drawable[]): { image: PixelImage } };
export const { ACCESSORIES, buildAccessoryGlb } = (await import(`${SCRIPTS}/accessories.mjs`)) as { ACCESSORIES: Accessory[]; buildAccessoryGlb(id: string, options?: { seed?: number }): Uint8Array };
export const { buildTestFigureVrm, testFigureFolder, writeTestFigureFolder } = (await import(`${SCRIPTS}/make-test-figure.mjs`)) as {
  buildTestFigureVrm(options?: { seed?: number }): Uint8Array;
  testFigureFolder(seed?: number): Map<string, Uint8Array>;
  writeTestFigureFolder(folder: string, seed?: number): string[];
};
export const { madeFiles } = (await import(`${SCRIPTS}/made-files.mjs`)) as { madeFiles(): MadeFile[] };
export const { checkModel, reportLines } = (await import(`${SCRIPTS}/vrm-check.mjs`)) as {
  checkModel(name: string, bytes: Uint8Array, options?: CheckOptions): { findings: Finding[]; pictures: Record<string, PixelImage> };
  reportLines(name: string, findings: Finding[]): string[];
};

export function changedModel(bytes: Uint8Array, change: (json: Json, binary: Uint8Array) => void): Uint8Array {
  const { json, binary } = readGlb(bytes);
  const copy = new Uint8Array(binary);
  change(json, copy);
  return new Uint8Array(packTestGlb(json, copy));
}
