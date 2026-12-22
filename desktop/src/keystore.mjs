import { readIfPresent, removeFile, writeWhole } from "./storage.mjs";

const UNSAFE_LINUX_BACKENDS = ["basic_text", "unknown"];

export class KeyStore {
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
      return kept.origin === origin && typeof kept.key === "string" ? kept.key : null;
    } catch {
      return null;
    }
  }

  save(origin, key) {
    this.forget();
    if (!this.canKeep()) return false;
    writeWhole(this.file, this.vault.encryptString(JSON.stringify({ origin, key })));
    return true;
  }

  forget() {
    removeFile(this.file);
  }
}
