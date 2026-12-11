import type { AddonFile } from "../../src/addons/files";

export const GLB_MAGIC = [0x67, 0x6c, 0x54, 0x46];
export const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47];
export const JPEG_MAGIC = [0xff, 0xd8, 0xff, 0xe0];

export function bytesWithMagic(magic: number[], total = 16): Uint8Array {
  const bytes = new Uint8Array(Math.max(total, magic.length));
  bytes.set(magic);
  return bytes;
}

export function fakeFile(path: string, content: Uint8Array | string, reportedSize?: number): AddonFile {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  return { path, size: reportedSize ?? bytes.byteLength, blob: async () => new Blob([bytes as BlobPart]) };
}

export function glbFile(path: string, reportedSize?: number): AddonFile {
  return fakeFile(path, bytesWithMagic(GLB_MAGIC), reportedSize);
}

export function manifestFile(manifest: unknown, path = "artybox-addons.json"): AddonFile {
  return fakeFile(path, JSON.stringify(manifest));
}
