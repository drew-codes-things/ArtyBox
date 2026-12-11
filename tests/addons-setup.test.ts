import { describe, expect, it } from "vitest";
import { MAX_SETUP_BYTES, MAX_SETUP_ITEMS, SETUP_FORMAT, SetupError, parseSetup, serializeSetup, type SavedSetup } from "../src/addons/setup";

const SAMPLE: SavedSetup = {
  avatar: "arty",
  outfit: "formal",
  items: ["top-hat"],
  background: "cosy",
  camera: { zoom: 0.4, yaw: 1.2, pitch: 0.1 },
};

describe("serializeSetup", () => {
  it("writes the format, version, add-on ids, background and camera", () => {
    expect(JSON.parse(serializeSetup(SAMPLE))).toEqual({
      format: SETUP_FORMAT,
      version: 1,
      character: { avatar: "arty", outfit: "formal", items: ["top-hat"] },
      background: "cosy",
      camera: { zoom: 0.4, yaw: 1.2, pitch: 0.1 },
    });
  });

  it("never holds keys, tokens, addresses or file contents, whatever extra fields the caller object carries", () => {
    const polluted = { ...SAMPLE, apiKey: "sk-secret-secret-secret-1234", baseUrl: "https://user:pass@example.com", token: "t", fileContents: "AAAA" };
    const text = serializeSetup(polluted);
    expect(text).not.toMatch(/sk-secret|user:pass|token|fileContents|apiKey|baseUrl|https?:/);
  });
});

describe("parseSetup", () => {
  it("round-trips what it saved", () => {
    const parsed = parseSetup(serializeSetup(SAMPLE));
    expect(parsed.setup).toEqual(SAMPLE);
    expect(parsed.ignored).toEqual([]);
  });

  it("accepts a setup with nothing chosen", () => {
    const parsed = parseSetup(serializeSetup({ avatar: null, outfit: null, items: [], background: null, camera: null }));
    expect(parsed.setup).toEqual({ avatar: null, outfit: null, items: [], background: null, camera: null });
  });

  it("refuses text that is not JSON, the wrong format, a bad version and a newer version", () => {
    expect(() => parseSetup("{nope")).toThrow(/not valid JSON/);
    expect(() => parseSetup("[]")).toThrow(/not an ArtyBox setup/);
    expect(() => parseSetup(JSON.stringify({ format: "other", version: 1 }))).toThrow(SetupError);
    expect(() => parseSetup(JSON.stringify({ format: SETUP_FORMAT, version: "1" }))).toThrow(/whole number/);
    expect(() => parseSetup(JSON.stringify({ format: SETUP_FORMAT, version: 2 }))).toThrow(/newer.*Update ArtyBox/s);
  });

  it("refuses an oversized file", () => {
    expect(() => parseSetup(" ".repeat(MAX_SETUP_BYTES + 1))).toThrow(/larger than/);
  });

  it("ignores unknown fields and never carries a key or address through", () => {
    const parsed = parseSetup(
      JSON.stringify({ format: SETUP_FORMAT, version: 1, apiKey: "sk-xxxxxxxxxxxxxxxxxxxxxx", baseUrl: "https://a:b@c", character: { avatar: "arty", secret: "x" } }),
    );
    expect(parsed.setup.avatar).toBe("arty");
    expect(JSON.stringify(parsed)).not.toMatch(/sk-|https/);
  });

  it("validates ids, background and camera and reports what it ignored", () => {
    const parsed = parseSetup(
      JSON.stringify({
        format: SETUP_FORMAT,
        version: 1,
        character: { avatar: "../evil", outfit: 5, items: ["ok", "BAD ID", "ok", 7] },
        background: "volcano",
        camera: { zoom: 9, yaw: "x", pitch: 0 },
      }),
    );
    expect(parsed.setup).toEqual({ avatar: null, outfit: null, items: ["ok"], background: null, camera: null });
    expect(parsed.ignored.length).toBe(6);
  });

  it("clamps zoom and pitch into the allowed range and caps the item list", () => {
    const items = Array.from({ length: MAX_SETUP_ITEMS + 20 }, (_, index) => `i${index}`);
    const parsed = parseSetup(JSON.stringify({ format: SETUP_FORMAT, version: 1, character: { items }, camera: { zoom: 9, yaw: 3, pitch: -9 } }));
    expect(parsed.setup.items).toHaveLength(MAX_SETUP_ITEMS);
    expect(parsed.setup.camera!.zoom).toBe(1);
    expect(parsed.setup.camera!.pitch).toBeLessThan(0);
    expect(parsed.setup.camera!.pitch).toBeGreaterThanOrEqual(-0.5);
  });
});
