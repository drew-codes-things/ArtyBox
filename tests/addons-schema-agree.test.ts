import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadAddonLibrary } from "../src/addons/loader";
import { parseManifest } from "../src/addons/manifest";
import { fakeFile, glbFile, manifestFile } from "./helpers/addon-files";
import { validateAgainstSchema } from "./helpers/json-schema";

const schema = JSON.parse(readFileSync(join(import.meta.dirname, "..", "docs", "addon-manifest.schema.json"), "utf8"));
const BASE = { format: "artybox-addons", version: 1 };
const ITEM = { id: "hat", name: "Hat", file: "Items/hat.glb" };
const BIDI_OVERRIDE = "‮";
const ZERO_WIDTH_SPACE = "​";
const EMOJI = "\u{1F600}";

function agreement(manifest: Record<string, unknown>): { schema: boolean; loader: boolean } {
  const parsed = parseManifest(manifest);
  return {
    schema: validateAgainstSchema(schema, manifest).length === 0,
    loader: parsed.avatars.length + parsed.items.length + parsed.animations.length > 0,
  };
}

function itemWith(extra: Record<string, unknown>): Record<string, unknown> {
  return { ...BASE, items: [{ ...ITEM, ...extra }] };
}

describe("the schema and the loader accept the same manifests", () => {
  const cases: [string, Record<string, unknown>, boolean][] = [
    ["a plain item", itemWith({}), true],
    ["position inside 5 metres", itemWith({ attach: { position: [5, -5, 0] } }), true],
    ["position beyond 5 metres", itemWith({ attach: { position: [6, 0, 0] } }), false],
    ["rotation inside 2 pi", itemWith({ attach: { rotation: [6.28, 0, 0] } }), true],
    ["rotation beyond 2 pi", itemWith({ attach: { rotation: [7, 0, 0] } }), false],
    ["a whitespace-only name", itemWith({ name: "   " }), false],
    ["50 emoji as a name", itemWith({ name: EMOJI.repeat(50) }), true],
    ["80 emoji as a name", itemWith({ name: EMOJI.repeat(80) }), true],
    ["81 emoji as a name", itemWith({ name: EMOJI.repeat(81) }), false],
    ["a path of 200 emoji and an extension", itemWith({ file: `${EMOJI.repeat(200)}.glb` }), true],
    ["a path of 237 emoji and an extension", itemWith({ file: `${EMOJI.repeat(237)}.glb` }), false],
    ["a bidi override in the name", itemWith({ name: `Hat${BIDI_OVERRIDE}` }), false],
    ["a zero width space in the name", itemWith({ name: `Ha${ZERO_WIDTH_SPACE}t` }), false],
    ["a bidi override in the path", itemWith({ file: `Items/${BIDI_OVERRIDE}hat.glb` }), false],
    ["a zero width space in the path", itemWith({ file: `Items/${ZERO_WIDTH_SPACE}hat.glb` }), false],
  ];
  for (const [label, manifest, expected] of cases) {
    it(`${label}: ${expected ? "both accept" : "both refuse"}`, () => {
      expect(agreement(manifest)).toEqual({ schema: expected, loader: expected });
    });
  }
});

describe("paths are matched the same way on every system", () => {
  it("matches a precomposed manifest path to a decomposed file name", async () => {
    const library = await loadAddonLibrary([manifestFile({ ...BASE, items: [{ id: "cafe", name: "Cafe", file: "Items/Café.glb" }] }), glbFile("Items/Café.glb")]);
    expect(library.items.map((item) => item.id)).toEqual(["cafe"]);
    expect(library.skipped).toHaveLength(0);
  });

  it("matches ignoring case and prefers the first file in path order when two differ only by case", async () => {
    const upper = fakeFile("Items/HAT.glb", new Uint8Array([0x67, 0x6c, 0x54, 0x46, 1]));
    const lower = fakeFile("Items/hat.glb", new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2]));
    for (const order of [[upper, lower], [lower, upper]]) {
      const library = await loadAddonLibrary([manifestFile({ ...BASE, items: [ITEM] }), ...order]);
      expect(library.items[0]!.file.path).toBe("Items/HAT.glb");
    }
  });

  it("refuses a bidi or zero width character in a file name found by folder convention", async () => {
    const library = await loadAddonLibrary([glbFile(`Items/${BIDI_OVERRIDE}hat.glb`), glbFile("Items/ok.glb")]);
    expect(library.items.map((item) => item.id)).toEqual(["ok"]);
  });
});
