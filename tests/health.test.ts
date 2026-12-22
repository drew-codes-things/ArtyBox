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

const APP_KEYED_PATHS = ["/v1/chat/completions", "/v1/artybox/character", "/v1/artybox/characters"];
const releasedApp = async (url: string) => {
  const status = APP_KEYED_PATHS.includes(new URL(url).pathname) ? 200 : 401;
  return { ok: status < 400, status, json: async () => ({ characters: [] }) };
};

describe("brain probe in the apps", () => {
  it("asks on a path the released apps sign, so it is not shown as signed out", async () => {
    expect(await probeBrain(CONFIG, releasedApp, "app")).toBe("ok");
  });

  it("still sees a refused key", async () => {
    expect(await probeBrain(CONFIG, answering(401), "app")).toBe("signed-out");
  });

  it("does not take a web page for a working brain", async () => {
    const page = async () => ({ ok: true, status: 200, json: async () => JSON.parse("<!doctype html>") as unknown });
    expect(await probeBrain(CONFIG, page)).toBe("unreachable");
  });

  it("does not blame the voice service in an app that may not sign voice requests", () => {
    const health = new Health("app");
    health.heardVoiceAnswer("failed");
    expect(health.troubles()[0].fix).toMatch(/app/);
    expect(health.troubles()[0].fix).not.toMatch(/service is running/);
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
