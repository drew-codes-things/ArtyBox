import { parseBounds } from "./place.mjs";
import { serverOrigin } from "./rules.mjs";
import { readIfPresent, writeWhole } from "./storage.mjs";

function parseObject(text) {
  try {
    const parsed = JSON.parse(text);
    return parsed !== null && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function parseServers(value) {
  return Array.isArray(value) ? value.filter((server) => typeof server === "string" && serverOrigin(server) === server) : [];
}

export function readSettings(file) {
  const raw = parseObject(readIfPresent(file)?.toString("utf8") ?? "{}");
  return { startHidden: raw.startHidden === true, bounds: parseBounds(raw.bounds), servers: parseServers(raw.servers) };
}

function saveSettings(file, changes) {
  writeWhole(file, `${JSON.stringify({ ...readSettings(file), ...changes }, null, 2)}\n`);
}

export function saveBounds(file, bounds) {
  saveSettings(file, { bounds });
}

export function allowServer(file, origin) {
  saveSettings(file, { servers: [...new Set([...readSettings(file).servers, origin])] });
}
