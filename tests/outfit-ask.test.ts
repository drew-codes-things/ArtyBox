import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { folderOutfits } from "../src/characters";
import { OutfitAsk, type OutfitAskElements, type WearableOutfit } from "../src/cues/outfitask";
import { FolderWardrobe } from "../src/folderwardrobe";
import { parseCharacterList } from "../src/hosted";
import { RIG_MANIFEST, installProgressEvent, makeRig, rigFiles, torsoOf } from "./helpers/addon-rig";

function button() {
  const handlers: (() => void)[] = [];
  return { addEventListener: (_type: string, handler: () => void) => void handlers.push(handler), click: () => handlers.forEach((handler) => handler()) };
}

function focusRig() {
  const page = { activeElement: null as object | null };
  const focusable = (canFocus = true) => {
    const element = { focus: () => void (canFocus && (page.activeElement = element)) };
    return element;
  };
  const accept = { ...button(), ...focusable() };
  const decline = { ...button(), ...focusable() };
  const entered: ((event: { relatedTarget: object | null }) => void)[] = [];
  const box = {
    hidden: true,
    ownerDocument: page,
    contains: (node: object | null) => node === accept || node === decline || node === box,
    addEventListener: (_type: string, handler: (event: { relatedTarget: object | null }) => void) => void entered.push(handler),
  };
  const tabTo = (target: object) => {
    const relatedTarget = page.activeElement;
    page.activeElement = target;
    entered.forEach((handler) => handler({ relatedTarget }));
  };
  return { page, focusable, accept, decline, box, tabTo, message: focusable() };
}

function askRig(find: (id: string) => WearableOutfit | null, focus = focusRig()) {
  const elements = { box: focus.box, question: { textContent: "" as string | null }, accept: focus.accept, decline: focus.decline, fallback: focus.message };
  return { ask: new OutfitAsk(elements as unknown as OutfitAskElements, find), elements };
}

describe("an outfit the server asks for", () => {
  it("is named and only worn after a yes, each time", () => {
    const wear = vi.fn();
    const { ask, elements } = askRig((id) => (id === "red" ? { name: "Red <b>dress</b>", wear } : null));
    ask.ask("red");
    expect(elements.box.hidden).toBe(false);
    expect(elements.question.textContent).toContain("Red <b>dress</b>");
    expect(wear).not.toHaveBeenCalled();
    elements.accept.click();
    expect(wear).toHaveBeenCalledTimes(1);
    expect(elements.box.hidden).toBe(true);
    elements.accept.click();
    ask.ask("red");
    expect(wear).toHaveBeenCalledTimes(1);
    expect(elements.box.hidden).toBe(false);
  });

  it("says whether it asked", () => {
    const { ask } = askRig((id) => (id === "red" ? { name: "Red", wear: vi.fn() } : null));
    expect([ask.ask("green"), ask.ask("red")]).toEqual([false, true]);
  });

  it.each(["accept", "decline"] as const)("gives the focus back where it was after %s", (answer) => {
    const focus = focusRig();
    const before = focus.focusable();
    const { ask, elements } = askRig(() => ({ name: "Red", wear: vi.fn() }), focus);
    ask.ask("red");
    before.focus();
    focus.tabTo(focus.decline);
    focus.tabTo(focus.accept);
    elements[answer].click();
    expect(focus.page.activeElement).toBe(before);
  });

  it("moves the focus to the message box when the old place cannot take it", () => {
    const focus = focusRig();
    const gone = focus.focusable(false);
    const { ask, elements } = askRig(() => ({ name: "Red", wear: vi.fn() }), focus);
    ask.ask("red");
    focus.page.activeElement = gone;
    focus.tabTo(focus.accept);
    elements.accept.click();
    expect(focus.page.activeElement).toBe(focus.message);
  });

  it("leaves the focus alone when it is elsewhere", () => {
    const focus = focusRig();
    const elsewhere = focus.focusable();
    const { ask } = askRig(() => ({ name: "Red", wear: vi.fn() }), focus);
    ask.ask("red");
    elsewhere.focus();
    ask.dismiss();
    expect(focus.page.activeElement).toBe(elsewhere);
  });

  it("is not worn after a no or a dismissal, and an unknown one is never asked about", () => {
    const wear = vi.fn();
    const { ask, elements } = askRig((id) => (id === "red" ? { name: "Red", wear } : null));
    ask.ask("green");
    expect(elements.box.hidden).toBe(true);
    ask.ask("red");
    elements.decline.click();
    elements.accept.click();
    ask.ask("red");
    ask.dismiss();
    elements.accept.click();
    expect(wear).not.toHaveBeenCalled();
  });

  it("is not worn when the id has come to mean another outfit", () => {
    const wear = vi.fn();
    let name = "Red";
    const { ask, elements } = askRig(() => ({ name, wear }));
    ask.ask("red");
    name = "Blue";
    elements.accept.click();
    expect(wear).not.toHaveBeenCalled();
  });
});

describe("outfits of a character served by Arty", () => {
  const manifest = {
    format: "artybox-addons",
    version: 2,
    avatars: [{ id: "pal", name: "Pal", file: "Pal.vrm", defaultOutfit: "day" }, { id: "other", name: "Other", file: "Other.vrm" }],
    outfits: [
      { id: "day", name: "Day", avatar: "pal", hideMeshes: ["Coat"] },
      { id: "evening", name: "Evening dress", avatar: "pal", hideMeshes: ["Shirt"] },
      { id: "hatted", name: "Hatted", avatar: "pal", items: ["hat"] },
      { id: "foreign", name: "Foreign", avatar: "other", hideMeshes: ["Hat"] },
    ],
  };
  const list = parseCharacterList({ characters: [{ id: "0123456789abcdef", name: "Pal", size: 10, file: "pal.vrm" }], skipped: [], manifest });

  it("are those of that character that need nothing else", () => {
    expect(folderOutfits(list, list.characters[0]).map(({ id, name }) => [id, name])).toEqual([["day", "Day"], ["evening", "Evening dress"]]);
    expect(folderOutfits({ ...list, manifest: null }, list.characters[0])).toEqual([]);
    expect(folderOutfits({ ...list, manifest: { format: "other" } }, list.characters[0])).toEqual([]);
  });

  it("can be worn while that character is on screen, and not twice", () => {
    const applyVisibilityRules = vi.fn();
    const avatar = { modelGeneration: 4, applyVisibilityRules };
    const wardrobe = new FolderWardrobe();
    const outfits = folderOutfits(list, list.characters[0]);
    wardrobe.fill(outfits, 4, outfits[0].rules);
    expect(wardrobe.find("day", avatar)).toBeNull();
    expect(wardrobe.find("evening", { ...avatar, modelGeneration: 5 })).toBeNull();
    expect(wardrobe.ids(4)).toEqual(["day", "evening"]);
    expect(wardrobe.ids(5)).toEqual([]);
    wardrobe.fill(Array.from({ length: 40 }, (_, index) => ({ ...outfits[0], id: `o${index}` })), 4, null);
    expect(wardrobe.ids(4)).toHaveLength(32);
    wardrobe.fill([{ ...outfits[0], id: "Not plain" }, outfits[1]], 4, null);
    expect(wardrobe.ids(4)).toEqual(["evening"]);
    wardrobe.fill(outfits, 4, outfits[0].rules);
    wardrobe.find("evening", avatar)!.wear();
    expect(applyVisibilityRules).toHaveBeenCalledWith(outfits[1].rules);
    expect(wardrobe.find("evening", avatar)).toBeNull();
    expect(wardrobe.find("day", avatar)?.name).toBe("Day");
  });
});

describe("the change animation of a served outfit", () => {
  const manifest = {
    format: "artybox-addons",
    version: 2,
    avatars: [{ id: "pal", name: "Pal", file: "Pal.vrm" }],
    outfits: [
      { id: "day", name: "Day", avatar: "pal", change: { animation: "starter:bow" } },
      { id: "evening", name: "Evening", avatar: "pal", hideMeshes: ["Shirt"], change: { animation: "spin", cover: "turn" } },
    ],
  };
  const list = parseCharacterList({ characters: [{ id: "0123456789abcdef", name: "Pal", size: 10, file: "pal.vrm" }], skipped: [], manifest });
  const outfits = folderOutfits(list, list.characters[0]);

  it("keeps a starter clip and leaves out an animation that is not sent along", () => {
    expect(outfits.map(({ target }) => [target.key, target.original?.animationId, target.original?.cover])).toEqual([
      ["outfit:pal/day", "starter:bow", "none"],
      ["outfit:pal/evening", null, "turn"],
    ]);
  });

  it("is played, and the outfit counts as worn from the swap on", () => {
    let swap = (): void => undefined;
    const play = vi.fn((_target: unknown, whenHidden: () => void) => void (swap = whenHidden));
    const avatar = { modelGeneration: 4, applyVisibilityRules: vi.fn() };
    const wardrobe = new FolderWardrobe(play);
    wardrobe.fill(outfits, 4, null);
    expect(wardrobe.changeTargets(4)).toEqual(outfits.map(({ target }) => target));
    expect(wardrobe.changeTargets(5)).toEqual([]);
    wardrobe.find("evening", avatar)!.wear();
    expect(play).toHaveBeenCalledWith(outfits[1].target, expect.any(Function));
    expect(avatar.applyVisibilityRules).not.toHaveBeenCalled();
    expect(wardrobe.find("evening", avatar)).not.toBeNull();
    swap();
    expect(avatar.applyVisibilityRules).toHaveBeenCalledWith(outfits[1].rules);
    expect(wardrobe.find("evening", avatar)).toBeNull();
  });

  it("can be called off by asking for the outfit that is still worn", () => {
    const swaps: (() => void)[] = [];
    const avatar = { modelGeneration: 4, applyVisibilityRules: vi.fn() };
    const wardrobe = new FolderWardrobe((_target, whenHidden) => void swaps.push(whenHidden));
    wardrobe.fill(outfits, 4, outfits[0].rules);
    expect(wardrobe.find("day", avatar)).toBeNull();
    wardrobe.find("evening", avatar)!.wear();
    wardrobe.find("day", avatar)!.wear();
    swaps.forEach((swap) => swap());
    expect(avatar.applyVisibilityRules).toHaveBeenLastCalledWith(outfits[0].rules);
    expect(wardrobe.find("day", avatar)).toBeNull();
  });

  it("does not dress a character that came in the meantime", () => {
    let swap = (): void => undefined;
    const avatar = { modelGeneration: 4, applyVisibilityRules: vi.fn() };
    const wardrobe = new FolderWardrobe((_target, whenHidden) => void (swap = whenHidden));
    wardrobe.fill(outfits, 4, null);
    wardrobe.find("evening", avatar)!.wear();
    avatar.modelGeneration = 5;
    swap();
    expect(avatar.applyVisibilityRules).not.toHaveBeenCalled();
  });
});

describe("outfits from an add-on folder", () => {
  beforeEach(() => {
    installProgressEvent();
    vi.stubGlobal("self", globalThis);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("are found by id for the character in use and put on", async () => {
    const panel = await import("../src/addons/panel");
    vi.spyOn(panel, "renderLibrary").mockImplementation(() => undefined);
    const { avatar, browser } = makeRig();
    const inner = browser as unknown as { readFiles(files: unknown): Promise<void>; useAvatar(id: string): Promise<boolean>; wearableOutfit(id: string): WearableOutfit | null };
    await inner.readFiles(await rigFiles(RIG_MANIFEST));
    expect(inner.wearableOutfit("notorso")).toBeNull();
    expect(await inner.useAvatar("pal")).toBe(true);
    expect(inner.wearableOutfit("gone")).toBeNull();
    const outfit = inner.wearableOutfit("notorso")!;
    expect(outfit.name).toBe("No torso");
    expect(torsoOf(avatar).visible).toBe(true);
    outfit.wear();
    await vi.waitFor(() => expect(inner.wearableOutfit("notorso")).toBeNull());
    expect(torsoOf(avatar).visible).toBe(false);
  });
});
