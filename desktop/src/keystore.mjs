import { readIfPresent, removeFile, writeWhole } from "./storage.mjs";

const UNSAFE_LINUX_BACKENDS = ["basic_text", "unknown"];
const PERCENT_BYTE = /%([0-9a-f]{2})/gi;

function formsOf(key) {
  const bytes = Buffer.from(key);
  return [bytes.toString("latin1"), bytes.toString("base64").replace(/=+$/, ""), bytes.toString("base64url")].map((form) => form.toLowerCase());
}

export class KeyStore {
  #known = new Set();
  #held = null;

  constructor({ file, vault, platform }) {
    this.file = file;
    this.vault = vault;
    this.platform = platform;
  }

  canKeep() {
    if (!this.vault.isEncryptionAvailable()) return false;
    return this.platform !== "linux" || !UNSAFE_LINUX_BACKENDS.includes(this.vault.getSelectedStorageBackend());
  }

  read(origin) {
    if (!this.canKeep()) return null;
    const sealed = readIfPresent(this.file);
    if (sealed === null) return null;
    try {
      const kept = JSON.parse(this.vault.decryptString(sealed));
      if (kept.origin !== origin || typeof kept.key !== "string") return null;
      this.#known.add(kept.key);
      return kept.key;
    } catch {
      return null;
    }
  }

  appearsIn(address) {
    const plain = address.replace(PERCENT_BYTE, (_match, code) => String.fromCharCode(Number.parseInt(code, 16)));
    const searched = `${address}\n${plain}`.toLowerCase();
    return [...this.#known].some((key) => key !== "" && formsOf(key).some((form) => searched.includes(form)));
  }

  hold(origin, key) {
    this.#known.add(key);
    this.#held = { origin, key };
    return this.canKeep();
  }

  saveHeld(origin) {
    if (this.#held?.origin === origin) this.save(origin, this.#held.key);
  }

  save(origin, key) {
    this.#known.add(key);
    this.#held = null;
    if (!this.canKeep()) {
      this.forget();
      return false;
    }
    writeWhole(this.file, this.vault.encryptString(JSON.stringify({ origin, key })));
    return true;
  }

  forget() {
    this.#held = null;
    removeFile(this.file);
  }
}
