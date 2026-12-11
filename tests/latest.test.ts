import { describe, expect, it } from "vitest";
import { LatestOnly } from "../src/latest";

describe("LatestOnly", () => {
  it("drops an older load that finishes after a newer one was adopted", () => {
    const latest = new LatestOnly();
    const slowDefault = latest.begin();
    const userChoice = latest.begin();
    expect(latest.claim(userChoice)).toBe(true);
    expect(latest.claim(slowDefault)).toBe(false);
  });

  it("keeps the older load when the newer one failed and never claimed", () => {
    const latest = new LatestOnly();
    const slowDefault = latest.begin();
    latest.begin();
    expect(latest.claim(slowDefault)).toBe(true);
  });

  it("adopts loads that finish in order", () => {
    const latest = new LatestOnly();
    const first = latest.begin();
    expect(latest.claim(first)).toBe(true);
    const second = latest.begin();
    expect(latest.claim(second)).toBe(true);
  });

  it("lets a stale load take the stage only while nothing is shown", () => {
    const latest = new LatestOnly();
    const shown = latest.begin();
    expect(latest.claim(shown)).toBe(true);
    const older = latest.begin();
    latest.begin();
    expect(latest.claim(older)).toBe(false);
  });
});
