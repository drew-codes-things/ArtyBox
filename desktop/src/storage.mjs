import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const OWNER_ONLY = 0o600;

export function readIfPresent(file) {
  try {
    return readFileSync(file);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export function writeWhole(file, content) {
  const partial = `${file}.partial`;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(partial, content, { mode: OWNER_ONLY });
  renameSync(partial, file);
}

export function removeFile(file) {
  rmSync(file, { force: true });
}
