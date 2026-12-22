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

function askRig(find: (id: string) => WearableOutfit | null) {
  const elements = { box: { hidden: true }, question: { textContent: "" as string | null }, accept: button(), decline: button() };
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
    wardrobe.find("evening", avatar)!.wear();
    expect(applyVisibilityRules).toHaveBeenCalledWith(outfits[1].rules);
    expect(wardrobe.find("evening", avatar)).toBeNull();
    expect(wardrobe.find("day", avatar)?.name).toBe("Day");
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
