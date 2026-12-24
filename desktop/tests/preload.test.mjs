import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";

const SOURCE = readFileSync(new URL("../src/preload.cjs", import.meta.url), "utf8");

function storageWith(entries) {
  const hidden = (value) => ({ value, enumerable: false });
  const storage = Object.defineProperties({}, {
    clear: hidden(() => Object.keys(storage).forEach((name) => delete storage[name])),
    setItem: hidden((name, value) => (storage[name] = value)),
  });
  return Object.assign(storage, entries);
}

function load({ search, here = {}, given = null }) {
  const listeners = {};
  const sent = [];
  const asked = [];
  const ipcRenderer = {
    on: (channel, run) => (listeners[channel] = run),
    invoke: async (...message) => void sent.push(structuredClone(message)),
    sendSync: (channel) => (asked.push(channel), given),
  };
  const contextBridge = { exposeInMainWorld: () => undefined, executeInMainWorld: () => undefined };
  const localStorage = storageWith(here);
  runInContext(SOURCE, createContext({ require: () => ({ contextBridge, ipcRenderer }), URLSearchParams, location: { search }, localStorage }));
  return { listeners, sent, asked, stored: () => ({ ...localStorage }) };
}

test("the pet's page has the full page's stored settings before any of its own code runs", () => {
  const pet = load({ search: "?view=pet", here: { old: "1" }, given: { "artybox.portrait": "1" } });
  assert.deepEqual([pet.asked, pet.stored()], [["pet:read-stored"], { "artybox.portrait": "1" }]);
});

test("a page that is given nothing keeps what it has", () => {
  const pet = load({ search: "?view=pet", here: { old: "1" } });
  assert.deepEqual(pet.stored(), { old: "1" });
});

test("the full page asks for nothing and says what it stored only when asked", () => {
  const full = load({ search: "", here: { "artybox.portrait": "0" } });
  assert.deepEqual([full.asked, full.sent], [[], []]);
  full.listeners["pet:look-up-stored"]();
  assert.deepEqual(full.sent, [["pet:stored", { "artybox.portrait": "0" }]]);
});
