import { streamChat, type ChatMessage } from "./brain";
import { ConfigError, type RoomConfig } from "./config";
import type { StreamEvent } from "./stream";

export class SettleGate {
  private pending: Promise<unknown> = Promise.resolve();

  hold(work: Promise<unknown>): void {
    this.pending = work.catch(() => undefined);
  }

  async wait(timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    let seen: Promise<unknown>;
    do {
      seen = this.pending;
      const remaining = deadline - Date.now();
      if (remaining <= 0) return;
      await raceWithTimer(seen, remaining);
    } while (seen !== this.pending);
  }
}

async function raceWithTimer(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  try {
    await Promise.race([work, expired]);
  } finally {
    clearTimeout(timer);
  }
}

export async function* streamAfterSettle(
  gate: SettleGate,
  currentConfig: () => RoomConfig | null,
  messages: ChatMessage[],
  signal: AbortSignal,
  timeoutMs: number,
): AsyncGenerator<StreamEvent> {
  await gate.wait(timeoutMs);
  const config = currentConfig();
  if (!config) throw new ConfigError("ArtyBox has no config yet");
  yield* streamChat(config, messages, signal);
}
