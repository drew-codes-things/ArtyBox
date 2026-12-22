import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { KeyStore } from "../src/keystore.mjs";
import { readSettings, saveBounds } from "../src/settings.mjs";

const ORIGIN = "https://brain.example";
const KEY = "made-up-key";
const BOUNDS = { x: 1, y: 2, width: 900, height: 700 };
const flip = (bytes) => Buffer.from(bytes.map((byte) => byte ^ 0x5a));
let folder;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "artybox-storage-"));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

function vault({ available = true, backend = "gnome_libsecret" } = {}) {
  return {
    isEncryptionAvailable: () => available,
    getSelectedStorageBackend: () => backend,
    encryptString: (text) => flip(Buffer.from(text)),
    decryptString: (sealed) => flip(sealed).toString(),
  };
}

const store = (options, platform = "win32") => new KeyStore({ file: join(folder, "key"), vault: vault(options), platform });

test("a key comes back for its own server only", () => {
  assert.equal(store().read(ORIGIN), null);
  assert.equal(store().save(ORIGIN, KEY), true);
  assert.equal(store().read(ORIGIN), KEY);
  assert.equal(store().read("https://other.example"), null);
  assert.equal(readFileSync(join(folder, "key")).includes(KEY), false);
  assert.deepEqual(readdirSync(folder), ["key"]);
});

test("forgetting removes the file", () => {
  store().save(ORIGIN, KEY);
  store().forget();
  assert.equal(existsSync(join(folder, "key")), false);
  store().forget();
});

test("without a secret store nothing is written and an older key is dropped", () => {
  store().save(ORIGIN, KEY);
  assert.equal(store({ available: false }).save(ORIGIN, "newer"), false);
  assert.deepEqual(readdirSync(folder), []);
});

test("on Linux a fixed password does not count as a secret store", () => {
  for (const backend of ["basic_text", "unknown"]) assert.equal(store({ backend }, "linux").save(ORIGIN, KEY), false);
  assert.deepEqual(readdirSync(folder), []);
  assert.equal(store({}, "linux").save(ORIGIN, KEY), true);
});

test("a damaged key file counts as no key", () => {
  writeFileSync(join(folder, "key"), "damaged");
  assert.equal(store().read(ORIGIN), null);
});

test("start hidden is off unless it is exactly true", () => {
  const file = join(folder, "settings.json");
  assert.deepEqual(readSettings(file), { startHidden: false, bounds: null });
  for (const text of ["not json", "null", "[]", '{"startHidden":"yes"}']) {
    writeFileSync(file, text);
    assert.equal(readSettings(file).startHidden, false);
  }
  writeFileSync(file, '{"startHidden":true}');
  saveBounds(file, BOUNDS);
  assert.deepEqual(readSettings(file), { startHidden: true, bounds: BOUNDS });
});
