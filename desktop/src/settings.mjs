import { parseBounds } from "./place.mjs";
import { parsePetSwitches } from "./petrules.mjs";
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

function readObject(file) {
  return parseObject(readIfPresent(file)?.toString("utf8") ?? "{}");
}

function readObjectOrNothing(file) {
  try {
    return readObject(file);
  } catch (error) {
    console.error("ArtyBox could not read the pet's settings:", error.code ?? error.message);
    return {};
  }
}

function writeObject(file, value) {
  writeWhole(file, `${JSON.stringify(value, null, 2)}\n`);
}

export function readSettings(file) {
  const raw = readObject(file);
  return { startHidden: raw.startHidden === true, bounds: parseBounds(raw.bounds), servers: parseServers(raw.servers) };
}

function saveSettings(file, changes) {
  writeObject(file, { ...readSettings(file), ...changes });
}

export function readPetSettings(file) {
  const raw = readObjectOrNothing(file);
  return { ...parsePetSwitches(raw), bounds: parseBounds(raw.bounds) };
}

export function savePetSettings(file, changes) {
  writeObject(file, { ...readPetSettings(file), ...changes });
}

export function saveBounds(file, bounds) {
  saveSettings(file, { bounds });
}

export function allowServer(file, origin) {
  saveSettings(file, { servers: [...new Set([...readSettings(file).servers, origin])] });
}
