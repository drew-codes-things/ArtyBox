import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const OWNER_ONLY = 0o600;

const partialOf = (file) => `${file}.partial`;

export function readIfPresent(file) {
  try {
    return readFileSync(file);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export function writeWhole(file, content) {
  const partial = partialOf(file);
  mkdirSync(dirname(file), { recursive: true });
  try {
    writeFileSync(partial, content, { mode: OWNER_ONLY });
    renameSync(partial, file);
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  }
}

export function removeFile(file) {
  for (const name of [partialOf(file), file]) rmSync(name, { force: true });
}
