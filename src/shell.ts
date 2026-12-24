import { ConfigError, STORED_API_KEY_KEY, type KeyValueStore, type RoomConfig } from "./config";

export const SHELL_BRIDGE_NAME = "ArtyBoxShell";
export const SHELL_KEY_PROMPT = "API key for that brain (kept in this computer's own secret store). Leave empty if it needs none.";
export const KEY_NOT_KEPT_NOTICE = "This computer has no safe place for the key, so ArtyBox forgets it when you quit, or when you close or minimise the window after using the microphone.";
export const CHAT_LOST_ON_HIDE_NOTICE = "Closing or minimising this window now starts the chat afresh, because the microphone was used.";
export const CHAT_AND_KEY_LOST_ON_HIDE_NOTICE = "Closing or minimising this window now loses the chat and the key, because the microphone was used.";

export class ServerNotAllowedError extends ConfigError {
  constructor() {
    super("ArtyBox may not use that address until you allow it. Use the Connection button to try again.");
    this.name = "ServerNotAllowedError";
  }
}

export interface ShellBridge {
  ask(message: string, initial: string): string | null;
  openServer(address: string): Promise<string | null>;
  saveKey(address: string, key: string | null): Promise<boolean>;
}

const WEB_ADDRESS = /^https?:\/\//;
const BRIDGE_FUNCTIONS = ["ask", "openServer", "saveKey"] as const;

export function shellBridge(scope: Record<string, unknown>): ShellBridge | null {
  const candidate = scope[SHELL_BRIDGE_NAME] as Record<string, unknown> | null | undefined;
  return candidate && BRIDGE_FUNCTIONS.every((name) => typeof candidate[name] === "function") ? (candidate as unknown as ShellBridge) : null;
}

export class ShellSession implements KeyValueStore {
  private readonly values = new Map<string, string>();
  private notKept = false;

  constructor(
    private readonly bridge: ShellBridge,
    private readonly address: () => string,
    private readonly onKeyNotKept: () => void,
  ) {}

  keyNotice(): string | null {
    return this.notKept ? KEY_NOT_KEPT_NOTICE : null;
  }

  hideWarning(): string {
    return this.notKept ? CHAT_AND_KEY_LOST_ON_HIDE_NOTICE : CHAT_LOST_ON_HIDE_NOTICE;
  }

  unkeptKey(): string | null {
    return this.notKept ? this.getItem(STORED_API_KEY_KEY) : null;
  }

  takeUnkeptKey(key: string): void {
    this.values.set(STORED_API_KEY_KEY, key);
    this.notKept = true;
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
    if (key === STORED_API_KEY_KEY) void this.keep(value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
    if (key === STORED_API_KEY_KEY) void this.keep(null);
  }

  async open(config: RoomConfig): Promise<RoomConfig> {
    const kept = await this.bridge.openServer(config.baseUrl).catch(() => {
      throw new ServerNotAllowedError();
    });
    if (kept !== null && this.getItem(STORED_API_KEY_KEY) === null) this.values.set(STORED_API_KEY_KEY, kept);
    return { ...config, apiKey: config.apiKey || (this.getItem(STORED_API_KEY_KEY) ?? "") };
  }

  private async keep(key: string | null): Promise<void> {
    this.notKept = false;
    const address = this.address();
    if (key !== null && !WEB_ADDRESS.test(address)) return;
    const kept = await this.bridge.saveKey(address, key).catch(() => false);
    if (kept || !key || this.getItem(STORED_API_KEY_KEY) !== key) return;
    this.notKept = true;
    this.onKeyNotKept();
  }
}
