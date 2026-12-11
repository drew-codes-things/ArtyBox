const BYTES_PER_MB = 1024 * 1024;
export const MAX_VRM_BYTES = 64 * BYTES_PER_MB;
export const DESKTOP_VRM_BYTES = 256 * BYTES_PER_MB;

export interface PickedFile {
  name: string;
  size: number;
}

export function vrmFileProblem(file: PickedFile, maxBytes: number = MAX_VRM_BYTES): string | null {
  if (!/\.vrm$/i.test(file.name)) return `${file.name} is not a .vrm file.`;
  if (file.size > maxBytes) return `${file.name} is larger than ${maxBytes / BYTES_PER_MB} MB, so it was not loaded.`;
  return null;
}
