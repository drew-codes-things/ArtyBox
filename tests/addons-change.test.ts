import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CHANGE_LIMITS, COVER_EFFECTS, readChange, showsNothing, writeChange } from "../src/addons/change";
import { loadAddonLibrary } from "../src/addons/loader";
import { parseManifest } from "../src/addons/manifest";
import { HAND_TARGETS, MOVE_LIMITS } from "../src/moves/format";
import { glbFile, manifestFile } from "./helpers/addon-files";
import { validateAgainstSchema } from "./helpers/json-schema";

const schema = JSON.parse(readFileSync(join(import.meta.dirname, "..", "docs", "addon-manifest.schema.json"), "utf8"));
const MOVE = { steps: [{ seconds: 0.5, rightHand: "chin", head: { nod: 10 } }] };
const HAT = { id: "hat", name: "Hat", file: "Items/hat.glb" };

function manifestWith(change: unknown, version = 2) {
  return {
    format: "artybox-addons",
    version,
    avatars: [{ id: "pal", name: "Pal", file: "Avatars/pal.vrm" }],
    animations: [{ id: "spin", name: "Spin", file: "Animations/spin.vrma" }],
    items: [{ ...HAT, change }],
    outfits: [{ id: "day", name: "Day", avatar: "pal", change }],
  };
}

function filesFor(change: unknown) {
  return [manifestFile(manifestWith(change)), glbFile("Avatars/pal.vrm"), glbFile("Animations/spin.vrma"), glbFile("Items/hat.glb")];
}

describe("the change of an outfit or item", () => {
  it("is read from both, with the length, moment and cover filled in", () => {
    const { outfits, items, skipped } = parseManifest(manifestWith({ animation: "spin" }));
    const change = { animationId: "spin", move: null, seconds: 2, swapAt: 0.5, cover: "none" };
    expect([outfits[0].change, items[0].change, skipped]).toEqual([change, change, []]);
  });

  it("is optional", () => {
    const { outfits, items } = parseManifest(manifestWith(undefined));
    expect([outfits[0].change, items[0].change]).toEqual([null, null]);
  });

  it("is not read from a version 1 manifest, which stays readable", () => {
    for (const change of [{ animation: "spin" }, { cover: "strobe" }]) {
      const { outfits, items, skipped } = parseManifest(manifestWith(change, 1));
      expect([outfits[0].change, items[0].change, skipped]).toEqual([null, null, []]);
    }
  });

  it("reads back what it writes", () => {
    for (const raw of [{ animation: "starter:bow", seconds: 3, swapAt: 0.25, cover: "turn" }, { move: MOVE, cover: "fade" }, {}]) {
      const reading = readChange(raw);
      if ("problem" in reading) throw new Error(reading.problem);
      expect(readChange(writeChange(reading.change))).toEqual(reading);
    }
  });

  it("shows nothing without a movement or a cover", () => {
    const shown = [{}, { cover: "fade" }, { animation: "spin" }, { move: MOVE }].map((raw) => {
      const reading = readChange(raw);
      return "change" in reading && !showsNothing(reading.change);
    });
    expect(shown).toEqual([false, true, true, true]);
  });
});

describe("the schema and the reader agree on a change", () => {
  const cases: [string, unknown, boolean][] = [
    ["nothing in it", {}, true],
    ["an unknown field", { later: 1 }, true],
    ["a starter clip", { animation: "starter:bow" }, true],
    ["another prefix", { animation: "other:bow" }, false],
    ["a path as animation", { animation: "../spin" }, false],
    ["a move", { move: MOVE }, true],
    ["a move and an animation", { move: MOVE, animation: "spin" }, false],
    ["a move without steps", { move: { steps: [] } }, false],
    ["a move with an unknown part", { move: { steps: [{ seconds: 1, tail: 1 }] } }, false],
    ["a move with an unknown hand place", { move: { steps: [{ seconds: 1, leftHand: "nose" }] } }, false],
    ["the shortest", { seconds: CHANGE_LIMITS.minSeconds }, true],
    ["too short", { seconds: CHANGE_LIMITS.minSeconds - 0.01 }, false],
    ["the longest", { seconds: CHANGE_LIMITS.maxSeconds }, true],
    ["too long", { seconds: CHANGE_LIMITS.maxSeconds + 0.01 }, false],
    ["a length in words", { seconds: "2" }, false],
    ["the earliest swap", { swapAt: CHANGE_LIMITS.minSwapAt }, true],
    ["a swap too early", { swapAt: CHANGE_LIMITS.minSwapAt - 0.01 }, false],
    ["the latest swap", { swapAt: CHANGE_LIMITS.maxSwapAt }, true],
    ["a swap too late", { swapAt: CHANGE_LIMITS.maxSwapAt + 0.01 }, false],
    ...COVER_EFFECTS.map((cover): [string, unknown, boolean] => [`the cover ${cover}`, { cover }, true]),
    ["an unknown cover", { cover: "strobe" }, false],
    ["a list", [], false],
    ["null", null, false],
  ];
  it.each(cases)("%s", (_label, change, accepted) => {
    const manifest = manifestWith(change);
    const parsed = parseManifest(manifest);
    expect(validateAgainstSchema(schema, manifest).length === 0).toBe(accepted);
    expect([parsed.outfits.length, parsed.items.length]).toEqual(accepted ? [1, 1] : [0, 0]);
  });

  it("names the same hands and number of steps as the moves", () => {
    expect(schema.$defs.moveStep.properties.leftHand.enum).toEqual(HAND_TARGETS);
    expect(schema.$defs.move.properties.steps.maxItems).toBe(MOVE_LIMITS.maxSteps);
  });
});

describe("a change animation that is not in the folder", () => {
  it("is left out and named, and the outfit and item stay", async () => {
    const library = await loadAddonLibrary(filesFor({ animation: "gone", cover: "fade" }));
    expect(library.outfits[0].change).toMatchObject({ animationId: null, cover: "fade" });
    expect(library.items[0].change).toMatchObject({ animationId: null, cover: "fade" });
    expect(library.skipped.map((entry) => entry.label)).toEqual(["outfit day", "item hat"]);
    expect(library.skipped[0].reason).toContain("gone");
  });

  it.each(["spin", "starter:bow"])("does not happen to %s", async (animation) => {
    const library = await loadAddonLibrary(filesFor({ animation }));
    expect(library.outfits[0].change?.animationId).toBe(animation);
    expect(library.skipped).toEqual([]);
  });

  it("is noticed for a starter clip that does not exist", async () => {
    const library = await loadAddonLibrary(filesFor({ animation: "starter:gone" }));
    expect(library.outfits[0].change?.animationId).toBeNull();
  });
});

describe("the example wardrobe", () => {
  const manifest = JSON.parse(readFileSync(join(import.meta.dirname, "..", "examples", "wardrobe", "artybox-addons.json"), "utf8"));

  it("shows a change with a clip and one with a move, and loads with nothing skipped", async () => {
    expect(validateAgainstSchema(schema, manifest)).toEqual([]);
    const { outfits, skipped } = await loadAddonLibrary([manifestFile(manifest), glbFile("Avatars/wardrobe.vrm")]);
    expect(skipped).toEqual([]);
    expect(outfits.map(({ change }) => [change?.animationId, change?.move?.name, change?.cover])).toEqual([
      ["starter:shrug", undefined, "fade"],
      [null, "Look down and up", "turn"],
    ]);
  });
});
