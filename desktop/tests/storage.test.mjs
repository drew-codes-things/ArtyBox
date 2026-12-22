import assert from "node:assert/strict";
import fs, { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { KeyStore } from "../src/keystore.mjs";
import { allowServer, readSettings, saveBounds } from "../src/settings.mjs";
import { writeWhole } from "../src/storage.mjs";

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

test("forgetting also removes a half written file", () => {
  writeFileSync(join(folder, "key.partial"), "left over");
  store().forget();
  assert.deepEqual(readdirSync(folder), []);
});

test("a save that fails keeps the older key", () => {
  store().save(ORIGIN, KEY);
  const broken = store();
  broken.vault = { ...vault(), encryptString: () => assert.fail("locked") };
  assert.throws(() => broken.save(ORIGIN, "newer"));
  mkdirSync(join(folder, "key.partial"));
  assert.throws(() => store().save(ORIGIN, "newer"));
  assert.equal(store().read(ORIGIN), KEY);
});

test("a held key replaces the kept one only when its own server is allowed", () => {
  const keys = store();
  keys.save(ORIGIN, KEY);
  assert.equal(keys.hold("https://new.example", "newer"), true);
  assert.equal(keys.appearsIn("https://example.com/newer"), true);
  keys.saveHeld("https://other.example");
  assert.equal(keys.read(ORIGIN), KEY);
  assert.equal(keys.read("https://new.example"), null);
  keys.saveHeld("https://new.example");
  assert.equal(keys.read("https://new.example"), "newer");
  assert.equal(store({ available: false }).hold(ORIGIN, KEY), false);
});

test("a held key is dropped by a later save and by forgetting", () => {
  const keys = store();
  for (const drop of [() => keys.save(ORIGIN, KEY), () => keys.forget()]) {
    keys.hold("https://new.example", "newer");
    drop();
    keys.saveHeld("https://new.example");
    assert.equal(keys.read("https://new.example"), null);
  }
});

test("a kept key is not read once the secret store is gone", () => {
  store().save(ORIGIN, KEY);
  assert.equal(store({ available: false }).read(ORIGIN), null);
  assert.equal(store({ backend: "basic_text" }, "linux").read(ORIGIN), null);
  assert.equal(store().read(ORIGIN), KEY);
});

test("the store knows a key it read or was given, and an empty one is in no address", () => {
  store().save(ORIGIN, KEY);
  const later = store();
  assert.equal(later.appearsIn(`https://example.com/${KEY}`), false);
  later.read(ORIGIN);
  assert.equal(later.appearsIn(`https://example.com/${KEY}`), true);
  assert.equal(later.appearsIn("https://example.com/"), false);
  later.save(ORIGIN, "");
  assert.equal(later.appearsIn("https://example.com/"), false);
  assert.equal(later.appearsIn(`https://${KEY}.example.com/`), true);
});

test("files are written whole, and for the owner only", (context) => {
  const steps = [];
  const { writeFileSync: write, renameSync: rename } = fs;
  context.after(() => {
    Object.assign(fs, { writeFileSync: write, renameSync: rename });
    syncBuiltinESMExports();
  });
  fs.writeFileSync = (file, content, options) => {
    steps.push(["write", file, options.mode]);
    write(file, content, options);
  };
  fs.renameSync = (from, to) => {
    steps.push(["rename", from, to]);
    rename(from, to);
  };
  syncBuiltinESMExports();
  const file = join(folder, "deep", "key");
  writeWhole(file, "content");
  assert.deepEqual(steps, [["write", `${file}.partial`, 0o600], ["rename", `${file}.partial`, file]]);
  assert.equal(readFileSync(file, "utf8"), "content");
  fs.renameSync = () => assert.fail("disk full");
  syncBuiltinESMExports();
  assert.throws(() => writeWhole(file, "newer"));
  assert.equal(readFileSync(file, "utf8"), "content");
  assert.deepEqual(readdirSync(join(folder, "deep")), ["key"]);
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
  assert.deepEqual(readSettings(file), { startHidden: false, bounds: null, servers: [] });
  for (const text of ["not json", "null", "[]", '{"startHidden":"yes"}']) {
    writeFileSync(file, text);
    assert.equal(readSettings(file).startHidden, false);
  }
  writeFileSync(file, '{"startHidden":true}');
  saveBounds(file, BOUNDS);
  assert.deepEqual(readSettings(file), { startHidden: true, bounds: BOUNDS, servers: [] });
});

test("allowed servers are kept once each, next to the other settings", () => {
  const file = join(folder, "settings.json");
  saveBounds(file, BOUNDS);
  for (const server of [ORIGIN, "http://192.0.2.7:8787", ORIGIN]) allowServer(file, server);
  assert.deepEqual(readSettings(file), { startHidden: false, bounds: BOUNDS, servers: [ORIGIN, "http://192.0.2.7:8787"] });
  for (const servers of [ORIGIN, { 0: ORIGIN }, [7, null, "file:///x", `${ORIGIN}/path`, "nonsense"]]) {
    writeFileSync(file, JSON.stringify({ servers }));
    assert.deepEqual(readSettings(file).servers, []);
  }
});
