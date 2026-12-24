import { afterEach, expect, it, vi } from "vitest";
import { giveRoomOnABusyMachine } from "./helpers/busy-machine";

afterEach(() => void vi.restoreAllMocks());

it("gives the work before the tests as much time as the tests", () => {
  const set = vi.spyOn(vi, "setConfig");
  giveRoomOnABusyMachine();
  const [config] = set.mock.calls[0]!;
  expect(config.testTimeout).toBeGreaterThan(100_000);
  expect(config.hookTimeout).toBe(config.testTimeout);
});
