import { parseBounds } from "./place.mjs";
import { readIfPresent, writeWhole } from "./storage.mjs";

function parseObject(text) {
  try {
    const parsed = JSON.parse(text);
    return parsed !== null && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function readSettings(file) {
  const raw = parseObject(readIfPresent(file)?.toString("utf8") ?? "{}");
  return { startHidden: raw.startHidden === true, bounds: parseBounds(raw.bounds) };
}

export function saveBounds(file, bounds) {
  writeWhole(file, `${JSON.stringify({ ...readSettings(file), bounds }, null, 2)}\n`);
}
