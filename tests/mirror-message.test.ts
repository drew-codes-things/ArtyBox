import { describe, expect, it } from "vitest";
import { HIDDEN_SCENE, MAX_CAPTION_CHARS, MAX_ITEMS, parseScene, type LiveScene } from "../src/mirror/message";
import { DEFAULT_SETTINGS, characterBox, cleanSettings, readSettings } from "../src/mirror/settings";

function live(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    v: 1,
    visible: true,
    model: "abc-1",
    rules: null,
    items: [],
    bones: { head: [0, 0, 0, 1] },
    hips: [0, 1, 0],
    expressions: { aa: 0.5 },
    waving: false,
    caption: "Hello",
    settings: { ...DEFAULT_SETTINGS },
    ...overrides,
  };
}

const item = { asset: "abc-2", attach: { bone: "head", position: [0, 0.2, 0], rotation: [0, 0, 0], scale: 1 } };

describe("parseScene", () => {
  it("accepts a whole scene", () => {
    const rules = { showMeshes: [], hideMeshes: ["Torso"], showMaterials: [], hideMaterials: [], matchNodeNames: true };
    expect(parseScene(live({ items: [item], rules }))).toEqual(live({ items: [item], rules }));
  });

  it("drops everything but the flag from a hidden scene", () => {
    expect(parseScene({ v: 1, visible: false, caption: "secret", model: "abc-1" })).toEqual(HIDDEN_SCENE);
  });

  it("keeps only the fields it knows", () => {
    const parsed = parseScene(live({ address: "http://private.example", apiKey: "made-up", notice: "boom" })) as LiveScene;
    expect(Object.keys(parsed).sort()).toEqual(Object.keys(live()).sort());
  });

  it.each([
    ["not an object", "hello"],
    ["an array", []],
    ["a wrong version", live({ v: 2 })],
    ["a truthy flag that is not true", live({ visible: "yes" })],
    ["a model that is a path", live({ model: "../config.local.json" })],
    ["a model that is an address", live({ model: "http://example.com/a.vrm" })],
    ["an over-long caption", live({ caption: "x".repeat(MAX_CAPTION_CHARS + 1) })],
    ["a caption that is not text", live({ caption: { toString: "no" } })],
    ["an unknown bone", live({ bones: { tail: [0, 0, 0, 1] } })],
    ["a short rotation", live({ bones: { head: [0, 0, 1] } })],
    ["a rotation that is not finite", live({ bones: { head: [0, 0, 0, Infinity] } })],
    ["a far away hip", live({ hips: [0, 1e9, 0] })],
    ["an expression that is not a number", live({ expressions: { aa: "1" } })],
    ["a reserved expression name", live({ expressions: JSON.parse('{"__proto__": 1}') })],
    ["malformed rules", live({ rules: { hideMeshes: "all" } })],
    ["too many items", live({ items: Array.from({ length: MAX_ITEMS + 1 }, () => item) })],
    ["an item on an unknown bone", live({ items: [{ ...item, attach: { ...item.attach, bone: "tail" } }] })],
    ["an item with a negative scale", live({ items: [{ ...item, attach: { ...item.attach, scale: -1 } }] })],
  ])("refuses %s", (_label, raw) => {
    expect(parseScene(raw)).toBeNull();
  });

  it("clamps expression weights and settings", () => {
    const parsed = parseScene(live({ expressions: { aa: 7, ih: -2 }, settings: { size: 9000, view: "<b>", x: "5" } })) as LiveScene;
    expect(parsed.expressions).toEqual({ aa: 1, ih: 0 });
    expect(parsed.settings).toEqual({ ...DEFAULT_SETTINGS, size: 150 });
  });
});

describe("output settings", () => {
  it("falls back to the defaults when the saved text is damaged", () => {
    expect(readSettings({ getItem: () => "{", setItem: () => undefined, removeItem: () => undefined })).toEqual(DEFAULT_SETTINGS);
    expect(cleanSettings(undefined)).toEqual(DEFAULT_SETTINGS);
  });

  it("places the character box by size and offset", () => {
    expect(characterBox(DEFAULT_SETTINGS, 1920, 1080)).toEqual({ left: 0, top: 0, width: 1920, height: 1080 });
    expect(characterBox({ ...DEFAULT_SETTINGS, size: 50, x: 25, y: 10 }, 1920, 1080)).toEqual({ left: 960, top: 432, width: 960, height: 540 });
  });
});
