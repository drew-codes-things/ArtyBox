import { describe, expect, it, vi } from "vitest";
import type { RoomConfig } from "../src/config";
import { Health, probeBrain } from "../src/health";

const CONFIG: RoomConfig = { baseUrl: "https://arty.example", apiKey: "", model: "arty", vrmUrl: "/x.vrm" };
const answering = (status: number) => async () => ({ ok: status < 400, status, json: async () => ({ data: [] }) });

describe("brain probe", () => {
  it("tells apart working, signed out, unreachable and no address", async () => {
    expect(await probeBrain(CONFIG, answering(200))).toBe("ok");
    expect(await probeBrain(CONFIG, answering(404))).toBe("ok");
    expect(await probeBrain(CONFIG, answering(401))).toBe("signed-out");
    expect(await probeBrain(CONFIG, answering(403))).toBe("signed-out");
    expect(await probeBrain(CONFIG, answering(502))).toBe("unreachable");
    expect(await probeBrain(CONFIG, async () => Promise.reject(new TypeError("down")))).toBe("unreachable");
    expect(await probeBrain(null)).toBe("no-address");
  });
});

describe("health light", () => {
  it("is green only once the brain answered and nothing else is wrong", () => {
    const changed = vi.fn();
    const health = new Health("connection", changed);
    expect(health.status()).toBe("checking");
    health.setBrain("ok");
    health.setBrain("ok");
    expect(health.status()).toBe("ok");
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("says in words what is wrong and what to do", () => {
    const health = new Health("connection");
    health.setBrain("signed-out");
    health.setMic("blocked");
    health.heardVoiceAnswer("failed");
    health.setSoundBlocked(true);
    expect(health.status()).toBe("trouble");
    const told = health.troubles().map((trouble) => `${trouble.what} ${trouble.fix}`);
    expect(told).toHaveLength(4);
    expect(told[0]).toMatch(/signed out.*Connection button/);
    expect(told[1]).toMatch(/microphone is blocked.*Allow/);
    expect(told[2]).toMatch(/voice service is not answering/);
    expect(told[3]).toMatch(/blocking sound/);
  });

  it("turns green again as each thing recovers", () => {
    const health = new Health("app");
    health.setBrain("signed-out");
    expect(health.troubles()[0].fix).toMatch(/Arty app/);
    health.heardVoiceAnswer("absent");
    health.setBrain("ok");
    health.heardVoiceAnswer("language");
    expect(health.status()).toBe("ok");
  });
});
