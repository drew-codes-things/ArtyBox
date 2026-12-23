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
    "http://100.63.255.254",
    "http://100.128.0.1",
    "https://lan.example",
    "http://[2001:db8::1]",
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
    "http://192.168.77.20:8000",
    "http://169.254.10.1",
    "http://brain.local",
    "http://100.64.0.1:8000",
    "http://100.127.255.254",
    "http://nas.lan",
    "http://brain:8000",
    "http://[fd00::1]:8000",
    "http://[fe80::1]",
  ])("keeps the badge for %s, which may still answer", (address) => {
    expect(goOffline(address)).toBe("thinking");
  });
});

describe("the connection returning", () => {
  function offlineTurn() {
    const tracker = new ActivityTracker();
    const view = new EventTarget();
    watchOffline(view, tracker, () => "https://arty.example");
    const turn = tracker.begin(0);
    view.dispatchEvent(new Event("offline"));
    return { tracker, turn, reconnect: () => view.dispatchEvent(new Event("online")) };
  }

  it("brings back the badge of a turn that is still running, without a new message", () => {
    const { tracker, turn, reconnect } = offlineTurn();
    tracker.observe(turn, { type: "tool", name: "web_search" }, 1000);
    expect(tracker.current(1000)).toBeNull();
    reconnect();
    expect(tracker.current(1000)).toBe("searching");
  });

  it.each(["finish", "fail"] as const)("brings nothing back after the turn was ended by %s", (ending) => {
    const { tracker, turn, reconnect } = offlineTurn();
    if (ending === "finish") tracker.finish(turn, 1000);
    else tracker.fail(turn);
    reconnect();
    expect(tracker.current(1000)).toBeNull();
  });

  it("does not hide a turn that starts while still offline", () => {
    const { tracker } = offlineTurn();
    tracker.begin(1000);
    expect(tracker.current(1000)).toBe("thinking");
  });
});
