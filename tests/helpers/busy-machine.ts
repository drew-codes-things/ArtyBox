import { vi } from "vitest";

const TIME_ON_A_BUSY_MACHINE_MS = 180_000;

export function giveRoomOnABusyMachine(): void {
  vi.setConfig({ testTimeout: TIME_ON_A_BUSY_MACHINE_MS, hookTimeout: TIME_ON_A_BUSY_MACHINE_MS });
}
