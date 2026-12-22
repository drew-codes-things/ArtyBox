export const FRAME_MS = 40;
const FRAME_SAMPLES = 64;

export function frame(level: number): Float32Array {
  return Float32Array.from({ length: FRAME_SAMPLES }, (_, index) => (index % 2 === 0 ? level : -level));
}

export function frames(level: number, milliseconds: number): Float32Array[] {
  return Array.from({ length: Math.ceil(milliseconds / FRAME_MS) }, () => frame(level));
}

export function syllables(level: number, gapLevel: number, milliseconds: number): Float32Array[] {
  return Array.from({ length: Math.ceil(milliseconds / FRAME_MS) }, (_, index) => frame(index % 6 === 5 ? gapLevel : level));
}
