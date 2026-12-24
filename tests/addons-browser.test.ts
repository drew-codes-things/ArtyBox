import { beforeAll, describe, expect, it, vi } from "vitest";
import type { AddonFile } from "../src/addons/files";
import type { PanelActions, PanelView } from "../src/addons/panel";
import { serializeSetup, parseSetup } from "../src/addons/setup";
import { RIG_MANIFEST, installPictureLoading, installProgressEvent, makeRig, rigFiles, torsoOf, type PanelCapture } from "./helpers/addon-rig";

const captured = vi.hoisted((): PanelCapture => ({ view: null, actions: null }));

vi.mock("../src/addons/panel", () => ({
  renderLibrary: (_container: unknown, view: PanelView, actions: PanelActions) => {
    captured.view = view;
    captured.actions = actions;
  },
  summaryText: () => "summary",
}));

installProgressEvent();
installPictureLoading();

let files: AddonFile[];

beforeAll(async () => {
  files = await rigFiles();
});

describe("AddonBrowser", () => {
  it("reads a folder, reports a summary and renders the library", async () => {
    const { browser, elements } = makeRig();
    await browser.readFiles(files);
    expect(elements.status.textContent).toBe("summary");
    expect(captured.view!.library.avatars.map((avatar) => avatar.id)).toEqual(["pal"]);
    expect(captured.view!.characterLoaded).toBe(false);
  });

  it("says so when a folder holds nothing usable", async () => {
    const { browser, elements } = makeRig();
    await browser.readFiles([]);
    expect(elements.status.textContent).toBe("Nothing usable was found in that folder.");
  });

  it("names a file it could not read instead of calling it missing", async () => {
    const { browser, elements } = makeRig();
    await browser.readFiles([], [{ path: "Avatars/Sample.vrm", reason: "Failed to fetch" }]);
    expect(elements.status.textContent).toBe("Nothing usable was found in that folder. Couldn't read Avatars/Sample.vrm: Failed to fetch");
  });

  it("keeps the unreadable notice when the manifest is malformed", async () => {
    const { browser, elements } = makeRig();
    await browser.readFiles([{ path: "artybox-addons.json", size: 9, blob: async () => new Blob(["{not json"]) }], [{ path: "Avatars/a.vrm", reason: "denied" }]);
    expect(elements.status.textContent).toContain("Couldn't read Avatars/a.vrm: denied");
    expect(elements.status.textContent!.length).toBeGreaterThan("Couldn't read Avatars/a.vrm: denied".length);
  });

  it("uses a character and lists it as the chosen one", async () => {
    const { avatar, browser } = makeRig();
    await browser.readFiles(files);
    expect(await browser.useAvatar("pal")).toBe(true);
    expect(avatar.hasModel).toBe(true);
    expect(captured.view!.avatarId).toBe("pal");
    expect(captured.view!.characterLoaded).toBe(true);
  });

  it("refuses an unknown character id without touching the current one", async () => {
    const { browser } = makeRig();
    await browser.readFiles(files);
    expect(await browser.useAvatar("nobody")).toBe(false);
    expect(browser.avatarId).toBeNull();
  });

  it("attaches and detaches an item", async () => {
    const { avatar, browser } = makeRig();
    await browser.readFiles(files);
    await browser.useAvatar("pal");
    await browser.toggleItem("top-hat", true);
    expect(avatar.attachedItemIds()).toEqual(["top-hat"]);
    expect(captured.view!.itemIds.has("top-hat")).toBe(true);
    await browser.toggleItem("top-hat", false);
    expect(avatar.attachedItemIds()).toEqual([]);
  });

  it("hides the outfit's meshes, attaches its items and goes back with no outfit", async () => {
    const { avatar, browser } = makeRig();
    await browser.readFiles(files);
    await browser.useAvatar("pal");
    await browser.chooseOutfit("notorso");
    expect(torsoOf(avatar).visible).toBe(false);
    await browser.chooseOutfit("hatted");
    expect(torsoOf(avatar).visible).toBe(true);
    expect(avatar.attachedItemIds()).toEqual(["top-hat"]);
    await browser.chooseOutfit(null);
    expect(avatar.attachedItemIds()).toEqual([]);
    expect(browser.outfitId).toBeNull();
  });

  it("plays an add-on animation only when asked", async () => {
    const { avatar, browser } = makeRig();
    const load = vi.spyOn(avatar, "loadUserClip");
    const play = vi.spyOn(avatar, "playUserClip");
    await browser.readFiles(files);
    await browser.useAvatar("pal");
    avatar.setState("speaking");
    avatar.triggerGesture("wave");
    for (let frame = 0; frame < 120; frame += 1) avatar.update(1 / 30);
    expect(load).not.toHaveBeenCalled();
    await browser.playAnimation("wave");
    expect(load).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("saves a setup as a download and reads it back into a fresh browser", async () => {
    const first = makeRig();
    await first.browser.readFiles(files);
    await first.browser.useAvatar("pal");
    await first.browser.chooseOutfit("hatted");
    first.state.background = "chapel";
    first.state.orbit = { zoom: 0.6, yaw: -1.5, pitch: 0.3 };
    first.browser.saveSetup();
    const text = await first.downloads.at(-1)!.text();
    const second = makeRig();
    await second.browser.readFiles(files);
    const { setup, ignored } = parseSetup(text);
    await second.browser.applySetup(setup, ignored);
    expect(second.browser.avatarId).toBe("pal");
    expect(second.browser.outfitId).toBe("hatted");
    expect(second.avatar.attachedItemIds()).toEqual(["top-hat"]);
    expect(second.state.background).toBe("chapel");
    expect(second.state.orbit).toEqual({ zoom: 0.6, yaw: -1.5, pitch: 0.3 });
    expect(second.elements.status.textContent).toBe("Setup loaded.");
  });

  it("notes what a setup names that the folder does not hold", async () => {
    const { browser, elements } = makeRig();
    await browser.readFiles(files);
    await browser.applySetup(parseSetup(serializeSetup({ avatar: "ghost", outfit: null, items: ["missing"], background: null, camera: null })).setup, []);
    expect(elements.status.textContent).toContain("The character ghost is not in the chosen add-on folder.");
    expect(elements.status.textContent).toContain("The item missing is not in the chosen add-on folder.");
  });

  it("closes the panel on Escape and returns focus to the toggle", async () => {
    const { elements } = makeRig();
    elements.toggle.click();
    await Promise.resolve();
    expect(elements.panel.hidden).toBe(false);
    elements.panel.handlers.get("keydown")!({ key: "Escape" });
    expect(elements.panel.hidden).toBe(true);
    expect(elements.toggle.focused).toBe(true);
  });
});

describe("a character with a default outfit", () => {
  const defaulted = {
    ...RIG_MANIFEST,
    version: 2,
    avatars: [{ id: "pal", name: "Pal", file: "Avatars/pal.vrm", defaultOutfit: "notorso" }],
  };
  let defaultedFiles: AddonFile[];

  beforeAll(async () => {
    defaultedFiles = await rigFiles(defaulted);
  });

  it("wears it from the moment the character is adopted", async () => {
    const { avatar, browser } = makeRig();
    await browser.readFiles(defaultedFiles);
    const adoptedWith: boolean[] = [];
    const load = avatar.loadFromFile.bind(avatar);
    avatar.loadFromFile = async (file, rules) => {
      const adopted = await load(file, rules);
      adoptedWith.push(torsoOf(avatar).visible);
      return adopted;
    };
    await browser.useAvatar("pal");
    expect(adoptedWith).toEqual([false]);
    expect(browser.outfitId).toBe("notorso");
    expect(captured.view!.defaultOutfitId).toBe("notorso");
  });

  it("goes back to it when No outfit is chosen or a setup names no outfit", async () => {
    const { avatar, browser } = makeRig();
    await browser.readFiles(defaultedFiles);
    await browser.useAvatar("pal");
    await browser.chooseOutfit("hatted");
    expect(torsoOf(avatar).visible).toBe(true);
    await browser.chooseOutfit(null);
    expect(browser.outfitId).toBe("notorso");
    expect(torsoOf(avatar).visible).toBe(false);
    await browser.applySetup({ avatar: "pal", outfit: null, items: [], background: null, camera: null }, []);
    expect(browser.outfitId).toBe("notorso");
    expect(torsoOf(avatar).visible).toBe(false);
  });

  it("leaves a character without a default outfit showing everything", async () => {
    const { avatar, browser } = makeRig();
    await browser.readFiles(files);
    await browser.useAvatar("pal");
    expect(browser.outfitId).toBeNull();
    expect(torsoOf(avatar).visible).toBe(true);
    expect(captured.view!.defaultOutfitId).toBeNull();
  });
});

describe("quick changes while files are still loading", () => {
  it("leaves an item off when it is switched off before it finished loading", async () => {
    const { avatar, browser } = makeRig();
    await browser.readFiles(files);
    await browser.useAvatar("pal");
    await Promise.all([browser.toggleItem("top-hat", true), browser.toggleItem("top-hat", false)]);
    expect(avatar.attachedItemIds()).toEqual([]);
    expect(captured.view!.itemIds.has("top-hat")).toBe(false);
  });

  it("keeps an item on when it is switched off and on again", async () => {
    const { avatar, browser } = makeRig();
    await browser.readFiles(files);
    await browser.useAvatar("pal");
    await Promise.all([browser.toggleItem("top-hat", false), browser.toggleItem("top-hat", true)]);
    expect(avatar.attachedItemIds()).toEqual(["top-hat"]);
  });

  it("drops the items of an outfit that No outfit replaced before they loaded", async () => {
    const { avatar, browser } = makeRig();
    await browser.readFiles(files);
    await browser.useAvatar("pal");
    await Promise.all([browser.chooseOutfit("hatted"), browser.chooseOutfit(null)]);
    expect(browser.outfitId).toBeNull();
    expect(avatar.attachedItemIds()).toEqual([]);
  });

  it("ends with only the items of the outfit chosen last", async () => {
    const { avatar, browser } = makeRig();
    await browser.readFiles(files);
    await browser.useAvatar("pal");
    await Promise.all([browser.chooseOutfit("hatted"), browser.chooseOutfit("scarfed")]);
    expect(browser.outfitId).toBe("scarfed");
    expect(avatar.attachedItemIds()).toEqual(["scarf"]);
  });

  it("keeps two items that were switched on together when no folder character is in use", async () => {
    const { avatar, browser } = makeRig();
    await browser.readFiles(files);
    await avatar.loadFromFile(new File([await files[1].blob()], "pal.vrm"));
    await Promise.all([browser.toggleItem("top-hat", true), browser.toggleItem("scarf", true)]);
    expect(avatar.attachedItemIds().sort()).toEqual(["scarf", "top-hat"]);
  });

  it("does not attach an item to a character that replaced the one it was loaded for", async () => {
    const { avatar, browser } = makeRig();
    await browser.readFiles(files);
    await browser.useAvatar("pal");
    const pending = browser.toggleItem("top-hat", true);
    await browser.useAvatar("pal");
    await pending;
    expect(avatar.attachedItemIds()).toEqual([]);
  });
});

describe("reading another folder", () => {
  it("shows a hidden mesh again and removes the items, since the outfit belonged to the old folder", async () => {
    const { avatar, browser } = makeRig();
    await browser.readFiles(files);
    await browser.useAvatar("pal");
    await browser.chooseOutfit("notorso");
    await browser.toggleItem("scarf", true);
    expect(torsoOf(avatar).visible).toBe(false);
    await browser.readFiles(files);
    expect(captured.view!.avatarId).toBeNull();
    expect(captured.view!.outfitId).toBeNull();
    expect(torsoOf(avatar).visible).toBe(true);
    expect(avatar.attachedItemIds()).toEqual([]);
  });

  it("plays the new file when an animation id is reused by a different folder", async () => {
    const { avatar, browser } = makeRig();
    const load = vi.spyOn(avatar, "loadUserClip");
    await browser.readFiles(files);
    await browser.useAvatar("pal");
    await browser.playAnimation("wave");
    await browser.readFiles(files);
    await browser.playAnimation("wave");
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe("applying a setup", () => {
  it("keeps the current outfit and items when the setup names the same outfit and no character", async () => {
    const { avatar, browser } = makeRig();
    await browser.readFiles(files);
    await browser.useAvatar("pal");
    await browser.chooseOutfit("hatted");
    await browser.applySetup({ avatar: null, outfit: "hatted", items: ["top-hat"], background: null, camera: null }, []);
    expect(browser.outfitId).toBe("hatted");
    expect(avatar.attachedItemIds()).toEqual(["top-hat"]);
  });

  it("leaves the current outfit alone when the setup names neither a character nor an outfit", async () => {
    const { avatar, browser } = makeRig();
    await browser.readFiles(files);
    await browser.useAvatar("pal");
    await browser.chooseOutfit("notorso");
    await browser.applySetup({ avatar: null, outfit: null, items: [], background: null, camera: null }, []);
    expect(browser.outfitId).toBe("notorso");
    expect(torsoOf(avatar).visible).toBe(false);
  });
});

describe("closing the panel", () => {
  it("closes from its Close button and puts focus back on the toggle", async () => {
    const { elements } = makeRig();
    elements.toggle.click();
    await Promise.resolve();
    expect(elements.panel.hidden).toBe(false);
    elements.close.click();
    expect(elements.panel.hidden).toBe(true);
    expect(elements.toggle.attributes.get("aria-expanded")).toBe("false");
    expect(elements.toggle.focused).toBe(true);
  });

  it("closes when asked to from outside, without taking focus, and does nothing when already closed", async () => {
    const { browser, elements } = makeRig();
    elements.toggle.click();
    await Promise.resolve();
    browser.close();
    expect(elements.panel.hidden).toBe(true);
    expect(elements.toggle.attributes.get("aria-expanded")).toBe("false");
    expect(elements.toggle.focused).toBe(false);
    browser.close();
    expect(elements.panel.hidden).toBe(true);
  });
});

describe("inside the Android app", () => {
  it("hides Save setup and Load setup and shows a short note instead", () => {
    const { elements } = makeRig({ nativeApp: true });
    expect(elements.saveSetup.hidden).toBe(true);
    expect(elements.loadSetup.hidden).toBe(true);
    expect(elements.setupNote.hidden).toBe(false);
    expect(elements.setupNote.textContent).toMatch(/not available in the Arty app/);
  });

  it("does not claim a setup was saved, and downloads nothing", () => {
    const { browser, elements, downloads } = makeRig({ nativeApp: true });
    browser.saveSetup();
    expect(downloads).toEqual([]);
    expect(elements.status.textContent).not.toMatch(/Setup saved/);
  });

  it("keeps both buttons and no note in a browser", () => {
    const { elements } = makeRig();
    expect(elements.saveSetup.hidden).toBe(false);
    expect(elements.loadSetup.hidden).toBe(false);
    expect(elements.setupNote.hidden).toBe(true);
  });
});

