import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installProgressEvent, type PanelCapture } from "./helpers/addon-rig";
import { WARDROBE, run, settle, shownIn, slowWardrobe, worn, type SlowWardrobe } from "./helpers/slow-wardrobe";

const captured = vi.hoisted((): PanelCapture => ({ view: null, actions: null }));
vi.mock("../src/addons/panel", async (original) => ({
  ...(await original<typeof import("../src/addons/panel")>()),
  renderLibrary: (_container: unknown, view: PanelCapture["view"], actions: PanelCapture["actions"]) => void Object.assign(captured, { view, actions }),
}));

const shown = () => shownIn(captured.view);

async function wearing(outfit: string | null): Promise<SlowWardrobe> {
  const rig = await slowWardrobe();
  rig.hold(false);
  for (const id of ["notorso", outfit]) {
    await rig.browser.chooseOutfit(id);
    run(rig.avatar, 2.5);
  }
  rig.hold(true);
  return rig;
}

async function arrive(rig: SlowWardrobe, ...ids: string[]): Promise<void> {
  for (const id of ids) rig.file(id).arrive();
  await settle();
}

function expectNothingLeft({ avatar, browser, open, scenes }: SlowWardrobe): void {
  expect([open(), browser.itemLoads.size, browser.nextOutfit]).toEqual([[], 0, null]);
  expect(scenes.loaded - scenes.freed).toBe(avatar.attachedItemIds().length);
  expect(shown().items).toEqual(avatar.attachedItemIds().sort());
}

beforeEach(() => {
  installProgressEvent();
  vi.stubGlobal("self", globalThis);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the server changed during an outfit", () => {
  it("takes a worn outfit off as a whole when an item of it came from the old server", async () => {
    const rig = await wearing("royal");
    rig.state.server = null;
    rig.browser.connectionChanged();
    await settle();
    expect([worn(rig.avatar), shown()]).toEqual([[true, []], { outfit: null, items: [] }]);
    expect(rig.elements.status.textContent).toMatch(/^The outfit was taken off/);
    expectNothingLeft(rig);
  });

  it("does not go back to an outfit of the old server when the next one fails", async () => {
    const rig = await wearing("royal");
    void rig.browser.chooseOutfit("scarfed");
    await settle();
    rig.state.server = null;
    rig.browser.connectionChanged();
    rig.file("scarf").fail();
    await settle();
    expect([worn(rig.avatar), rig.browser.outfitId]).toEqual([[true, []], null]);
    expectNothingLeft(rig);
  });
});

describe("an outfit of the folder with an item of the server", () => {
  const skippedOutfits = (): string[] => captured.view!.library.skipped.filter(({ kind }) => kind === "outfit").map(({ label }) => label);
  const listedOutfits = (): string[] => captured.view!.library.outfits.map(({ id }) => id);

  it("is offered while the server lists the item, and named under Skipped otherwise", async () => {
    const rig = await wearing(null);
    expect([listedOutfits().includes("royal"), skippedOutfits()]).toEqual([true, []]);
    expect(rig.browser.wearableOutfit("royal")?.name).toBe("royal");
    expect(rig.browser.changeTargets().map(({ key }) => key)).toEqual(expect.arrayContaining(["outfit:pal/royal", "item:crown"]));
    rig.state.server = null;
    rig.browser.connectionChanged();
    await settle();
    expect([listedOutfits().includes("royal"), skippedOutfits()]).toEqual([false, ["royal", "regal"]]);
    expect([rig.browser.wearableOutfit("royal"), listedOutfits()]).toEqual([null, ["notorso", "hatted", "scarfed", "full"]]);
  });

  it("is not offered when only one of its items is there", async () => {
    const outfits = [{ id: "half", name: "Half", avatar: "pal", items: ["crown", "nowhere"] }];
    await slowWardrobe({ ...WARDROBE, outfits });
    expect([listedOutfits(), skippedOutfits()]).toEqual([[], ["half"]]);
  });

  it("stays under Skipped when its character is not there, and names a change animation that is missing", async () => {
    const lost = { id: "lost", name: "Lost", avatar: "ghost", items: ["crown"] };
    const royal = { id: "royal", name: "Royal", avatar: "pal", items: ["crown"], change: { animation: "nowhere" } };
    await slowWardrobe({ ...WARDROBE, outfits: [lost, royal] });
    expect([listedOutfits(), skippedOutfits()]).toEqual([["royal"], ["lost"]]);
    expect(captured.view!.library.outfits[0]!.change!.animationId).toBeNull();
    expect(captured.view!.library.skipped).toContainEqual({ kind: "animation", label: "outfit royal", reason: expect.stringContaining("nowhere is not available") });
  });

  it("tells the Moves panel when the server's list comes and goes", async () => {
    const rig = await wearing(null);
    const changed = vi.fn();
    rig.browser.hooks.wardrobeChanged = changed;
    rig.state.server = null;
    rig.browser.connectionChanged();
    expect(changed).toHaveBeenCalled();
  });

  it("changes with an animation of the server, and without a word when that is stopped", async () => {
    const rig = await wearing(null);
    rig.browser.hooks.chosenChange = () => ({ animationId: "spin", move: null, seconds: 2, swapAt: 0.5, cover: "fade" });
    void rig.browser.chooseOutfit("hatted");
    await arrive(rig, "top-hat");
    expect([rig.open().map(({ id }) => id), rig.avatar.isChanging]).toEqual([["spin"], false]);
    rig.elements.status.textContent = "";
    rig.browser.leaveRoom();
    await settle();
    run(rig.avatar, 2.5);
    expect([worn(rig.avatar), rig.elements.status.textContent]).toEqual([[true, ["top-hat"]], ""]);
  });
});
