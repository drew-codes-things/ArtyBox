import { describe, expect, it } from "vitest";
import { ActivityTracker, watchOffline } from "../src/activity";

describe("going offline", () => {
  function goOffline(address: string | undefined): string | null {
    const tracker = new ActivityTracker();
    const view = new EventTarget();
    watchOffline(view, tracker, () => address);
    tracker.begin(0);
    view.dispatchEvent(new Event("offline"));
    return tracker.current(0);
  }

  it.each([
    "https://arty.example",
    "http://203.0.113.7:8000",
    "http://10.example.com",
    "http://172.32.0.1",
    "http://localhost.example.com",
    "not an address",
    "",
    undefined,
  ])("clears the badge when %s cannot be reached without a network", (address) => {
    expect(goOffline(address)).toBeNull();
  });

  it.each([
    "http://localhost:8000",
    "http://arty.localhost",
    "http://127.0.0.1:8788",
    "http://[::1]:8000",
    "http://10.0.0.5",
    "http://172.16.4.2",
    "http://172.31.4.2",
    "http://192.168.1.20:8000",
    "http://169.254.10.1",
    "http://brain.local",
    "http://[fd00::1]:8000",
    "http://[fe80::1]",
  ])("keeps the badge for %s, which may still answer", (address) => {
    expect(goOffline(address)).toBe("thinking");
  });
});
