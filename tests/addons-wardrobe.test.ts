import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installProgressEvent, type PanelCapture } from "./helpers/addon-rig";
import { AWAY, WARDROBE, loadOtherCharacter, run, settle, shownIn, slowWardrobe, worn, type SlowWardrobe } from "./helpers/slow-wardrobe";

const captured = vi.hoisted((): PanelCapture => ({ view: null, actions: null }));
vi.mock("../src/addons/panel", async (original) => ({
  ...(await original<typeof import("../src/addons/panel")>()),
  renderLibrary: (_container: unknown, view: PanelCapture["view"], actions: PanelCapture["actions"]) => void Object.assign(captured, { view, actions }),
}));

const ROYAL_KEPT_OFF = "royal was not put on, so nothing is missing from what is worn.";
const shown = () => shownIn(captured.view);
const downloadsOf = (rig: SlowWardrobe, id: string): number => rig.held.filter((file) => file.id === id).length;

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
  expect([open(), browser.itemLoads.size, browser.keptItems.size, browser.nextOutfit]).toEqual([[], 0, 0, null]);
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

describe("an outfit chosen while one of its items is downloaded by a tick", () => {
  it("shares the download and changes when everything is there", async () => {
    const rig = await wearing(null);
    void rig.browser.toggleItem("crown", true);
    await settle();
    void rig.browser.chooseOutfit("royal");
    await settle();
    expect([downloadsOf(rig, "crown"), shown()]).toEqual([1, { outfit: "royal", items: ["crown", "top-hat"] }]);
    await arrive(rig, "crown");
    expect([worn(rig.avatar), rig.avatar.isChanging]).toEqual([[true, []], false]);
    await arrive(rig, "top-hat");
    expect([worn(rig.avatar), rig.avatar.isChanging]).toEqual([[true, []], true]);
    run(rig.avatar, 2.5);
    expect(worn(rig.avatar)).toEqual([false, ["crown", "top-hat"]]);
    expectNothingLeft(rig);
  });

  it("shows no change of its own for the ticked item", async () => {
    const rig = await wearing(null);
    void rig.browser.toggleItem("scarf", true);
    void rig.browser.chooseOutfit("full");
    await arrive(rig, "scarf");
    expect(rig.avatar.isChanging).toBe(false);
    await arrive(rig, "top-hat");
    expect(rig.avatar.isChanging).toBe(true);
    run(rig.avatar, 2.5);
    expect(worn(rig.avatar)).toEqual([false, ["scarf", "top-hat"]]);
    expectNothingLeft(rig);
  });

  it("does not put the item on ahead of the outfit when another item is switched meanwhile", async () => {
    const rig = await wearing("scarfed");
    void rig.browser.toggleItem("crown", true);
    void rig.browser.chooseOutfit("royal");
    await arrive(rig, "crown");
    await rig.browser.toggleItem("scarf", false);
    run(rig.avatar, 2.5);
    expect(worn(rig.avatar)).toEqual([true, []]);
  });

  it("leaves the ticked item on its way when the outfit is not put on", async () => {
    const rig = await wearing("scarfed");
    void rig.browser.toggleItem("crown", true);
    void rig.browser.chooseOutfit("royal");
    await settle();
    rig.file("top-hat").fail();
    await settle();
    expect([shown(), rig.file("crown").isStopped()]).toEqual([{ outfit: "scarfed", items: ["crown", "scarf"] }, false]);
    await arrive(rig, "crown");
    run(rig.avatar, 2.5);
    expect(worn(rig.avatar)).toEqual([true, ["crown", "scarf"]]);
    expectNothingLeft(rig);
  });

  it("puts the ticked item on when it was there before the outfit failed", async () => {
    const rig = await wearing("scarfed");
    void rig.browser.toggleItem("crown", true);
    void rig.browser.chooseOutfit("royal");
    await arrive(rig, "crown");
    rig.file("top-hat").fail();
    await settle();
    expect(worn(rig.avatar)).toEqual([true, ["crown", "scarf"]]);
    expectNothingLeft(rig);
  });

  it("asks once more for a file whose earlier download fails, and no more than once", async () => {
    const rig = await wearing("scarfed");
    void rig.browser.toggleItem("crown", true);
    void rig.browser.chooseOutfit("royal");
    await settle();
    rig.file("crown").fail();
    await settle();
    expect([downloadsOf(rig, "crown"), shown().outfit]).toEqual([2, "royal"]);
    rig.file("crown").fail();
    await settle();
    expect([downloadsOf(rig, "crown"), worn(rig.avatar)]).toEqual([2, [true, ["scarf"]]]);
    expect(rig.elements.status.textContent).toMatch(new RegExp(`^${ROYAL_KEPT_OFF} Could not attach Crown: `));
    expectNothingLeft(rig);
  });
});

describe("a tick taken back while the outfit loads", () => {
  it.each(["crown", "top-hat"])("stops %s, and the outfit comes without it as soon as the rest is there", async (id) => {
    const rig = await wearing(null);
    void rig.browser.chooseOutfit("royal");
    await settle();
    const taken = rig.file(id);
    const rest = id === "crown" ? "top-hat" : "crown";
    await arrive(rig, rest);
    void rig.browser.toggleItem(id, false);
    await settle();
    expect([taken.isStopped(), rig.avatar.isChanging]).toEqual([true, true]);
    run(rig.avatar, 2.5);
    expect([worn(rig.avatar), shown()]).toEqual([[false, [rest]], { outfit: "royal", items: [rest] }]);
    taken.arrive();
    await settle();
    expectNothingLeft(rig);
  });

  it("and given again makes the outfit wait for the new download", async () => {
    const rig = await wearing(null);
    void rig.browser.chooseOutfit("royal");
    await arrive(rig, "top-hat");
    void rig.browser.toggleItem("crown", false);
    void rig.browser.toggleItem("crown", true);
    await settle();
    expect([rig.avatar.isChanging, downloadsOf(rig, "crown")]).toEqual([false, 2]);
    await arrive(rig, "crown");
    run(rig.avatar, 2.5);
    expect(worn(rig.avatar)).toEqual([false, ["crown", "top-hat"]]);
    expectNothingLeft(rig);
  });

  it("does not come back when the outfit fails", async () => {
    const rig = await wearing("hatted");
    void rig.browser.chooseOutfit("full");
    await rig.browser.toggleItem("top-hat", false);
    run(rig.avatar, 2.5);
    rig.file("scarf").fail();
    await settle();
    expect(worn(rig.avatar)).toEqual([true, []]);
    expectNothingLeft(rig);
  });
});

describe("the animation of a change", () => {
  it("is read when the items of the outfit are there, not before", async () => {
    const rig = await wearing(null);
    rig.avatar.clearUserClips();
    void rig.browser.chooseOutfit("hatted");
    await settle();
    expect(rig.open().map(({ id }) => id)).toEqual(["top-hat"]);
    await arrive(rig, "top-hat");
    expect(rig.open().map(({ id }) => id)).toEqual(["wave"]);
  });

  it("does not play for an item that was unticked while it was read", async () => {
    const rig = await wearing(null);
    rig.avatar.clearUserClips();
    void rig.browser.toggleItem("scarf", true);
    await arrive(rig, "scarf");
    await rig.browser.toggleItem("scarf", false);
    rig.file("wave").arrive();
    await vi.waitFor(() => expect(rig.browser.itemLoads.size).toBe(0));
    expect(rig.avatar.isChanging).toBe(false);
    expectNothingLeft(rig);
  });

  it("does not start while an item ticked during its download is missing", async () => {
    const rig = await wearing(null);
    rig.avatar.clearUserClips();
    void rig.browser.chooseOutfit("full");
    await rig.browser.toggleItem("scarf", false);
    await arrive(rig, "top-hat");
    void rig.browser.toggleItem("scarf", true);
    rig.file("wave").arrive();
    await vi.waitFor(() => expect(rig.avatar.hasUserClip("wave")).toBe(true));
    await settle();
    expect(rig.avatar.isChanging).toBe(false);
    await arrive(rig, "scarf");
    run(rig.avatar, 2.5);
    expect(worn(rig.avatar)).toEqual([false, ["scarf", "top-hat"]]);
    expectNothingLeft(rig);
  });
});

describe("the server changed during an outfit", () => {
  it("keeps the old outfit whole, stops the downloads and says why", async () => {
    const rig = await wearing("scarfed");
    void rig.browser.chooseOutfit("royal");
    await arrive(rig, "crown");
    rig.state.server = AWAY;
    rig.browser.connectionChanged();
    expect(rig.open()).toEqual([]);
    expect(rig.elements.status.textContent).toBe(`${ROYAL_KEPT_OFF} The connection to the server was changed.`);
    await settle();
    run(rig.avatar, 2.5);
    expect([worn(rig.avatar), shown()]).toEqual([[true, ["scarf"]], { outfit: "scarfed", items: ["scarf"] }]);
    expect(rig.attached.map(({ id }) => id)).toEqual(["scarf"]);
    expectNothingLeft(rig);
  });

  it("keeps the old outfit whole during the veil", async () => {
    const rig = await wearing("scarfed");
    void rig.browser.chooseOutfit("royal");
    await arrive(rig, "crown", "top-hat");
    run(rig.avatar, 0.3);
    expect(rig.avatar.isChanging).toBe(true);
    rig.state.server = AWAY;
    rig.browser.connectionChanged();
    run(rig.avatar, 2.5);
    expect([worn(rig.avatar), rig.browser.outfitId]).toEqual([[true, ["scarf"]], "scarfed"]);
    expect(rig.attached.map(({ id }) => id)).toEqual(["scarf"]);
    expectNothingLeft(rig);
  });

  it("does not disturb an outfit that needs nothing of the server", async () => {
    const rig = await wearing(null);
    void rig.browser.chooseOutfit("full");
    await arrive(rig, "scarf");
    rig.browser.connectionChanged();
    await arrive(rig, "top-hat");
    run(rig.avatar, 2.5);
    expect([worn(rig.avatar), rig.browser.outfitId]).toEqual([[false, ["scarf", "top-hat"]], "full"]);
    expectNothingLeft(rig);
  });

  it("wears the outfit with the items of the new server when it is chosen again", async () => {
    const rig = await wearing(null);
    void rig.browser.chooseOutfit("royal");
    await settle();
    rig.state.server = AWAY;
    rig.browser.connectionChanged();
    await settle();
    void rig.browser.chooseOutfit("royal");
    await arrive(rig, "crown", "top-hat");
    run(rig.avatar, 2.5);
    expect(rig.attached.map(({ id, host }) => `${id} ${host}`).sort()).toEqual(["crown away.test", "top-hat folder"]);
    expectNothingLeft(rig);
  });

  it("takes a worn outfit off as a whole when an item of it came from the old server", async () => {
    const rig = await wearing("royal");
    rig.state.server = null;
    rig.browser.connectionChanged();
    await settle();
    expect([worn(rig.avatar), shown()]).toEqual([[true, []], { outfit: null, items: [] }]);
    expect(rig.elements.status.textContent).toMatch(/^The outfit was taken off/);
    expectNothingLeft(rig);
  });

  it.each([
    ["the connection ends", null],
    ["another server is chosen", AWAY],
  ])("keeps the worn outfit whole until the next one is there when %s", async (_how, server) => {
    const rig = await wearing("royal");
    void rig.browser.chooseOutfit("scarfed");
    await settle();
    rig.state.server = server;
    rig.browser.connectionChanged();
    await settle();
    await rig.browser.toggleItem("cape", false);
    run(rig.avatar, 0.5);
    expect(worn(rig.avatar)).toEqual([false, ["crown", "top-hat"]]);
    await arrive(rig, "scarf");
    run(rig.avatar, 0.3);
    expect([rig.avatar.isChanging, worn(rig.avatar)]).toEqual([true, [false, ["crown", "top-hat"]]]);
    run(rig.avatar, 2.5);
    expect([worn(rig.avatar), rig.browser.outfitId]).toEqual([[true, ["scarf"]], "scarfed"]);
    expectNothingLeft(rig);
  });

  it("keeps the worn outfit whole through a second change of the server", async () => {
    const rig = await wearing("royal");
    void rig.browser.chooseOutfit("scarfed");
    await settle();
    for (const server of [AWAY, null]) {
      rig.state.server = server;
      rig.browser.connectionChanged();
      await settle();
      expect(worn(rig.avatar)).toEqual([false, ["crown", "top-hat"]]);
    }
    await arrive(rig, "scarf");
    run(rig.avatar, 2.5);
    expect([worn(rig.avatar), rig.browser.outfitId]).toEqual([[true, ["scarf"]], "scarfed"]);
    expectNothingLeft(rig);
  });

  it("takes an item off at once that was ticked and is no part of the worn outfit", async () => {
    const rig = await wearing("hatted");
    rig.hold(false);
    await rig.browser.toggleItem("crown", true);
    run(rig.avatar, 2.5);
    rig.hold(true);
    expect(worn(rig.avatar)).toEqual([true, ["crown", "top-hat"]]);
    void rig.browser.chooseOutfit("scarfed");
    await settle();
    rig.browser.connectionChanged();
    expect(worn(rig.avatar)).toEqual([true, ["top-hat"]]);
  });

  it.each([
    ["stays off", false, []],
    ["is worn from the new server when it is ticked again", true, [{ id: "crown", host: "away.test" }]],
  ])("takes a ticked item off behind the veil in the room view, and it %s", async (_after, isTickedAgain, attached) => {
    const rig = await wearing("hatted");
    rig.hold(false);
    await rig.browser.toggleItem("crown", true);
    run(rig.avatar, 2.5);
    rig.avatar.inRoom = true;
    rig.attached.length = 0;
    rig.state.server = AWAY;
    rig.browser.connectionChanged();
    await settle();
    expect([worn(rig.avatar), shown().items]).toEqual([[true, ["crown", "top-hat"]], ["top-hat"]]);
    if (isTickedAgain) await rig.browser.toggleItem("crown", true);
    run(rig.avatar, 0.9);
    expect(worn(rig.avatar)).toEqual([true, ["crown", "top-hat"]]);
    run(rig.avatar, 1.5);
    expect([worn(rig.avatar), rig.attached]).toEqual([[true, isTickedAgain ? ["crown", "top-hat"] : ["top-hat"]], attached]);
    expect(rig.avatar.isChanging).toBe(false);
    expectNothingLeft(rig);
  });

  it("keeps the item of the new server when another change was waiting for the veil before the old one left", async () => {
    const rig = await wearing("hatted");
    rig.hold(false);
    await rig.browser.toggleItem("crown", true);
    run(rig.avatar, 2.5);
    rig.avatar.inRoom = true;
    await rig.browser.toggleItem("scarf", true);
    rig.state.server = AWAY;
    rig.browser.connectionChanged();
    await settle();
    await rig.browser.toggleItem("crown", true);
    run(rig.avatar, 2.5);
    expect([worn(rig.avatar), rig.attached.at(-1)]).toEqual([[true, ["crown", "scarf", "top-hat"]], { id: "crown", host: "away.test" }]);
    expectNothingLeft(rig);
  });

  it("takes the item of the new server in place of the kept one when that is ticked", async () => {
    const rig = await wearing("royal");
    void rig.browser.chooseOutfit("scarfed");
    await settle();
    rig.state.server = AWAY;
    rig.browser.connectionChanged();
    await settle();
    void rig.browser.toggleItem("crown", true);
    await arrive(rig, "crown");
    run(rig.avatar, 2.5);
    await arrive(rig, "scarf");
    run(rig.avatar, 2.5);
    expect(worn(rig.avatar)).toEqual([true, ["crown", "scarf"]]);
    expect(rig.attached.at(-2)).toEqual({ id: "crown", host: "away.test" });
    expectNothingLeft(rig);
  });

  it("takes the item of the new server off again when it is unticked before the next outfit is there", async () => {
    const rig = await wearing("royal");
    void rig.browser.chooseOutfit("scarfed");
    await settle();
    rig.state.server = AWAY;
    rig.browser.connectionChanged();
    await settle();
    void rig.browser.toggleItem("crown", true);
    await arrive(rig, "crown");
    run(rig.avatar, 2.5);
    await rig.browser.toggleItem("crown", false);
    run(rig.avatar, 2.5);
    expect(worn(rig.avatar)).toEqual([false, ["top-hat"]]);
  });

  it("leaves an outfit on when the owner had taken the old server's item off it before", async () => {
    const rig = await wearing("royal");
    await rig.browser.toggleItem("crown", false);
    run(rig.avatar, 2.5);
    void rig.browser.chooseOutfit("scarfed");
    await settle();
    rig.state.server = AWAY;
    rig.browser.connectionChanged();
    await settle();
    rig.file("scarf").fail();
    await settle();
    expect([worn(rig.avatar), rig.browser.outfitId]).toEqual([[false, ["top-hat"]], "royal"]);
    expectNothingLeft(rig);
  });

  it("keeps nothing for the next character", async () => {
    const rig = await wearing("royal");
    void rig.browser.chooseOutfit("scarfed");
    await settle();
    rig.browser.connectionChanged();
    await loadOtherCharacter(rig);
    await settle();
    expect(worn(rig.avatar)).toEqual([true, []]);
    expect([rig.browser.itemLoads.size, rig.browser.keptItems.size]).toEqual([0, 0]);
  });

  it("does not stay in the old server's item when the next outfit fails after the new list came", async () => {
    const rig = await wearing("royal");
    void rig.browser.chooseOutfit("scarfed");
    await settle();
    rig.state.server = AWAY;
    rig.browser.connectionChanged();
    await settle();
    rig.file("scarf").fail();
    await settle();
    expect([worn(rig.avatar), rig.browser.outfitId]).toEqual([[true, []], null]);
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

describe("two outfits quickly after each other with a slow server", () => {
  it("stops what only the first one needs and keeps the shared download", async () => {
    const rig = await wearing(null);
    void rig.browser.chooseOutfit("royal");
    await settle();
    const [hat, crown] = [rig.file("top-hat"), rig.file("crown")];
    void rig.browser.chooseOutfit("regal");
    await settle();
    expect([hat.isStopped(), crown.isStopped(), downloadsOf(rig, "crown")]).toEqual([true, false, 1]);
    await arrive(rig, "crown", "cape");
    hat.arrive();
    await settle();
    run(rig.avatar, 2.5);
    expect([worn(rig.avatar), rig.browser.outfitId]).toEqual([[true, ["cape", "crown"]], "regal"]);
    expectNothingLeft(rig);
  });

  it("frees an item of the first one that was already there", async () => {
    const rig = await wearing(null);
    void rig.browser.chooseOutfit("full");
    await arrive(rig, "scarf");
    void rig.browser.chooseOutfit("hatted");
    await settle();
    expect(rig.scenes).toEqual({ loaded: 1, freed: 1 });
    await arrive(rig, "top-hat");
    run(rig.avatar, 2.5);
    expect(worn(rig.avatar)).toEqual([true, ["top-hat"]]);
    expectNothingLeft(rig);
  });

  it("does not load an item again that is already worn", async () => {
    const rig = await wearing("hatted");
    void rig.browser.chooseOutfit("royal");
    await settle();
    expect(rig.open().map(({ id }) => id)).toEqual(["crown"]);
    await arrive(rig, "crown");
    run(rig.avatar, 2.5);
    expect(worn(rig.avatar)).toEqual([false, ["crown", "top-hat"]]);
    expectNothingLeft(rig);
  });

  it("drops a ticked item that the outfit does not have", async () => {
    const rig = await wearing(null);
    void rig.browser.toggleItem("cape", true);
    await settle();
    const cape = rig.file("cape");
    void rig.browser.chooseOutfit("hatted");
    expect([cape.isStopped(), shown().items]).toEqual([true, ["top-hat"]]);
    await arrive(rig, "top-hat");
    run(rig.avatar, 2.5);
    expectNothingLeft(rig);
  });
});

describe("a stop during the veil", () => {
  async function veiled(): Promise<SlowWardrobe> {
    const rig = await wearing("scarfed");
    void rig.browser.chooseOutfit("royal");
    await arrive(rig, "crown", "top-hat");
    run(rig.avatar, 0.3);
    expect([rig.avatar.isChanging, worn(rig.avatar)]).toEqual([true, [true, ["scarf"]]]);
    return rig;
  }

  it("ends in the whole new outfit", async () => {
    const rig = await veiled();
    rig.avatar.stopMove();
    expect([worn(rig.avatar), rig.browser.outfitId]).toEqual([[false, ["crown", "top-hat"]], "royal"]);
    expectNothingLeft(rig);
  });

  it("by unticking an item leaves it off and frees it", async () => {
    const rig = await veiled();
    await rig.browser.toggleItem("crown", false);
    run(rig.avatar, 2.5);
    expect(worn(rig.avatar)).toEqual([false, ["top-hat"]]);
    expectNothingLeft(rig);
  });

  it("and ticking it again uses the file that is already there", async () => {
    const rig = await veiled();
    await rig.browser.toggleItem("crown", false);
    void rig.browser.toggleItem("crown", true);
    await settle();
    run(rig.avatar, 2.5);
    expect([worn(rig.avatar), downloadsOf(rig, "crown")]).toEqual([[false, ["crown", "top-hat"]], 1]);
    expectNothingLeft(rig);
  });
});

describe("an outfit that cannot be finished", () => {
  it("stops its other downloads at the first file that fails", async () => {
    const rig = await wearing("scarfed");
    void rig.browser.chooseOutfit("royal");
    await settle();
    const crown = rig.file("crown");
    rig.file("top-hat").fail();
    await settle();
    expect([crown.isStopped(), worn(rig.avatar), shown().outfit]).toEqual([true, [true, ["scarf"]], "scarfed"]);
    expect(rig.elements.status.textContent).toBe(`${ROYAL_KEPT_OFF} Could not attach Top hat: the file is gone`);
    expectNothingLeft(rig);
  });

  it("starts no more downloads when the character has no bone for the first item", async () => {
    const rig = await wearing("notorso");
    vi.spyOn(rig.avatar, "hasBone").mockImplementation((bone) => bone !== "head");
    await rig.browser.chooseOutfit("full");
    expect([worn(rig.avatar), shown().outfit]).toEqual([[false, []], "notorso"]);
    expectNothingLeft(rig);
  });

  it("is given up without a word when the owner leaves", async () => {
    const rig = await wearing("scarfed");
    rig.elements.status.textContent = "";
    void rig.browser.chooseOutfit("royal");
    await settle();
    rig.browser.leaveRoom();
    await settle();
    expect([worn(rig.avatar), shown().outfit, rig.elements.status.textContent]).toEqual([[true, ["scarf"]], "scarfed", ""]);
    expectNothingLeft(rig);
  });

  it("frees an item that the character does not take", async () => {
    const rig = await wearing(null);
    vi.mocked(rig.avatar.attachItem).mockReturnValue(false);
    void rig.browser.toggleItem("crown", true);
    await arrive(rig, "crown");
    run(rig.avatar, 2.5);
    expectNothingLeft(rig);
  });
});

describe("what is said and shown while items load", () => {
  it("names a download that still runs when another one is done", async () => {
    const rig = await wearing(null);
    void rig.browser.chooseOutfit("regal");
    await settle();
    expect(rig.elements.status.textContent).toBe("Loading Cape from the server.");
    await arrive(rig, "cape");
    expect(rig.elements.status.textContent).toBe("Loading Crown from the server.");
    await arrive(rig, "crown");
    expect(rig.elements.status.textContent).toBe("");
  });

  it.each([
    ["crown", "cape", "cape", "Loading Crown from the server."],
    ["crown", "cape", "crown", "Loading Cape from the server."],
    ["scarf", "crown", "crown", "Loading Scarf."],
    ["crown", "scarf", "crown", "Loading Scarf."],
  ])("names the item that still loads when %s and %s load and %s is unticked", async (first, second, unticked, note) => {
    const rig = await wearing(null);
    void rig.browser.toggleItem(first, true);
    void rig.browser.toggleItem(second, true);
    await settle();
    await rig.browser.toggleItem(unticked, false);
    expect(rig.elements.status.textContent).toBe(note);
    await arrive(rig, unticked === first ? second : first);
    expect(rig.elements.status.textContent).toBe("");
  });

  it("does not speak of an item of the folder that loads alone", async () => {
    const rig = await wearing(null);
    rig.elements.status.textContent = "summary";
    void rig.browser.toggleItem("scarf", true);
    await settle();
    expect(rig.elements.status.textContent).toBe("summary");
    await arrive(rig, "scarf");
    expect(rig.elements.status.textContent).toBe("summary");
  });

  it("plays one change for an item that was ticked again and again", async () => {
    const rig = await wearing(null);
    const play = vi.spyOn(rig.avatar, "playChange");
    for (let tick = 0; tick < 3; tick += 1) void rig.browser.toggleItem("scarf", true);
    await arrive(rig, "scarf");
    run(rig.avatar, 2.5);
    expect([play.mock.calls.length, worn(rig.avatar)]).toEqual([1, [true, ["scarf"]]]);
  });

  it("stops a file of the folder too when another character comes while the panel is closed", async () => {
    const rig = await wearing(null);
    rig.browser.close();
    void rig.browser.toggleItem("scarf", true);
    await settle();
    const scarf = rig.file("scarf");
    await loadOtherCharacter(rig);
    expect([scarf.isStopped(), rig.browser.itemLoads.size]).toEqual([true, 0]);
  });
});

describe("a character chosen from the folder while items load", () => {
  it("stops them, of the folder and of the server", async () => {
    const rig = await wearing(null);
    void rig.browser.toggleItem("scarf", true);
    void rig.browser.toggleItem("crown", true);
    await settle();
    const loads = [rig.file("scarf"), rig.file("crown")];
    await rig.browser.useAvatar("pal");
    expect(loads.map((file) => file.isStopped())).toEqual([true, true]);
    for (const file of loads) file.arrive();
    await settle();
    run(rig.avatar, 2.5);
    expect(worn(rig.avatar)).toEqual([true, []]);
    expectNothingLeft(rig);
  });

  it("wears its default outfit, also when the page tells of the character only later", async () => {
    const avatars = [{ ...WARDROBE.avatars[0], defaultOutfit: "hatted" }];
    const rig = await slowWardrobe({ ...WARDROBE, avatars });
    void rig.browser.toggleItem("scarf", true);
    await settle();
    const scarf = rig.file("scarf");
    const tell = rig.avatar.onReadyChange;
    rig.avatar.onReadyChange = () => undefined;
    const arriving = rig.browser.useAvatar("pal");
    await vi.waitFor(() => rig.file("top-hat").arrive());
    await arriving;
    tell();
    expect([scarf.isStopped(), worn(rig.avatar), shown()]).toEqual([true, [true, ["top-hat"]], { outfit: "hatted", items: ["top-hat"] }]);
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
