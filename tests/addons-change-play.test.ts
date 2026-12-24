import type * as THREE from "three";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChangeTarget, OutfitChange } from "../src/addons/change";
import type { AddonFile } from "../src/addons/files";
import type { Avatar } from "../src/avatar";
import type { WearableOutfit } from "../src/cues/outfitask";
import { STARTER_CLIPS } from "../src/starterpack";
import { RIG_MANIFEST, exampleFile, installProgressEvent, makeRig, rigFiles, torsoOf, type BrowserInternals, type PanelCapture } from "./helpers/addon-rig";

const captured = vi.hoisted((): PanelCapture => ({ view: null, actions: null }));
vi.mock("../src/addons/panel", async (original) => ({
  ...(await original<typeof import("../src/addons/panel")>()),
  renderLibrary: (_container: unknown, view: PanelCapture["view"], actions: PanelCapture["actions"]) => void Object.assign(captured, { view, actions }),
}));

const FRAME = 1 / 60;
const CHANGE = { animation: "wave", cover: "fade" };
const BOW: OutfitChange = { animationId: "starter:bow", move: null, seconds: 2, swapAt: 0.5, cover: "none" };

interface ChangingBrowser extends BrowserInternals {
  changeTargets(): ChangeTarget[];
  playServedChange(target: ChangeTarget, swap: () => void): Promise<void>;
  previewChange(change: OutfitChange): Promise<string | null>;
  wearableOutfit(id: string): WearableOutfit | null;
  hooks: { chosenChange?(target: ChangeTarget): OutfitChange | null; wardrobeChanged?(): void };
}

const MANIFEST = {
  ...RIG_MANIFEST,
  version: 2,
  items: RIG_MANIFEST.items.map((item) => ({ ...item, change: CHANGE })),
  outfits: [
    ...RIG_MANIFEST.outfits.map((outfit) => ({ ...outfit, change: CHANGE })),
    { id: "full", name: "Full", avatar: "pal", hideMeshes: ["Torso"], items: ["top-hat", "scarf"], change: CHANGE },
    { id: "plain", name: "Plain", avatar: "pal", items: ["scarf"] },
  ],
};

let files: AddonFile[];

function broken(path: string): AddonFile[] {
  return files.map((file) => {
    if (file.path !== path) return file;
    let reads = 0;
    return { ...file, blob: async () => ((reads += 1) === 1 ? file.blob() : Promise.reject(new Error("the file is gone"))) };
  });
}

function heldRead(path: string, read: number, from: AddonFile[] = files) {
  let settle: { resolve(): void; reject(error: Error): void };
  const held = new Promise<void>((resolve, reject) => (settle = { resolve, reject }));
  let reads = 0;
  const withHeld = from.map((file) => (file.path === path ? { ...file, blob: async () => ((reads += 1) === read ? held.then(() => file.blob()) : file.blob()) } : file));
  return { files: withHeld, release: () => settle.resolve(), fail: () => settle.reject(new Error("the file is gone")) };
}

function watchItemScenes(avatar: Avatar, whileReading = (): void => undefined): { loaded: number; freed: number } {
  const seen = { loaded: 0, freed: 0 };
  const load = avatar.loadItemScene.bind(avatar);
  vi.spyOn(avatar, "loadItemScene").mockImplementation(async (blob) => {
    const loading = load(blob);
    whileReading();
    const scene = await loading;
    const meshes: THREE.Mesh[] = [];
    scene.traverse((node) => void ((node as THREE.Mesh).isMesh && meshes.push(node as THREE.Mesh)));
    seen.loaded += 1;
    meshes[0].geometry.addEventListener("dispose", () => (seen.freed += 1));
    return scene;
  });
  return seen;
}

function sceneOf(avatar: Avatar, id: string): THREE.Object3D | undefined {
  return (avatar as unknown as { attachedItems: Map<string, THREE.Object3D> }).attachedItems.get(id);
}

async function dressed(from: AddonFile[] = files, manifestOutfit: string | null = null) {
  const rig = makeRig();
  const browser = rig.browser as ChangingBrowser;
  await browser.readFiles(from);
  await browser.useAvatar("pal");
  if (manifestOutfit) {
    await browser.chooseOutfit(manifestOutfit);
    run(rig.avatar, 2.5);
  }
  return { ...rig, browser };
}

function run(avatar: Avatar, seconds: number): void {
  for (let frame = 0; frame < Math.round(seconds / FRAME); frame += 1) avatar.update(FRAME);
}

function worn(avatar: Avatar): [boolean, string[]] {
  return [torsoOf(avatar).visible, avatar.attachedItemIds().sort()];
}

function veilOf(avatar: Avatar): number {
  return (avatar.root.getObjectByName("change-veil") as THREE.Sprite | undefined)?.material.opacity ?? 0;
}

const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50));

const BARE: [boolean, string[]] = [true, []];
const FULL: [boolean, string[]] = [false, ["scarf", "top-hat"]];

beforeAll(async () => {
  files = await rigFiles(MANIFEST);
});

beforeEach(() => {
  installProgressEvent();
  vi.stubGlobal("self", globalThis);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("changing into an outfit with a change animation", () => {
  it("keeps the old outfit whole until the swap and has the new one whole after it", async () => {
    const { avatar, browser } = await dressed();
    await browser.chooseOutfit("full");
    const seen = new Set<string>();
    let isPlaying = false;
    for (let frame = 0; frame < 150; frame += 1) {
      avatar.update(FRAME);
      isPlaying ||= avatar.isGesturing();
      seen.add(JSON.stringify(worn(avatar)));
    }
    expect([...seen]).toEqual([JSON.stringify(BARE), JSON.stringify(FULL)]);
    expect([isPlaying, browser.outfitId]).toEqual([true, "full"]);
  });

  it("shows the choice in the panel before the swap", async () => {
    const { avatar, browser } = await dressed();
    await browser.chooseOutfit("full");
    avatar.onReadyChange();
    captured.actions!.stopAnimation();
    (browser as unknown as { render(): void }).render();
    expect([captured.view!.outfitId, [...captured.view!.itemIds].sort()]).toEqual(["full", ["scarf", "top-hat"]]);
    expect(worn(avatar)).toEqual(BARE);
  });

  it("switches at once without a change in the manifest", async () => {
    const { avatar, browser } = await dressed();
    await browser.chooseOutfit("plain");
    expect([worn(avatar), avatar.isChanging]).toEqual([[true, ["scarf"]], false]);
  });

  it("does not animate the outfit a character arrives in, nor a setup", async () => {
    const defaulted = await rigFiles({ ...MANIFEST, avatars: [{ ...MANIFEST.avatars[0], defaultOutfit: "full" }] });
    const { avatar, browser } = await dressed(defaulted);
    expect([worn(avatar), avatar.isChanging]).toEqual([FULL, false]);
    await browser.applySetup({ avatar: null, outfit: "hatted", items: ["top-hat", "scarf"], background: null, camera: null }, []);
    expect([worn(avatar), avatar.isChanging]).toEqual([[true, ["scarf", "top-hat"]], false]);
  });

  it("is not offered again while it is being put on", async () => {
    const { browser } = await dressed();
    await browser.chooseOutfit("full");
    expect(browser.wearableOutfit("full")).toBeNull();
    expect(browser.wearableOutfit("hatted")).not.toBeNull();
  });

  it("can be called off by asking for the outfit that is still worn", async () => {
    const { avatar, browser } = await dressed(files, "hatted");
    expect(browser.wearableOutfit("hatted")).toBeNull();
    const chosen = browser.chooseOutfit("full");
    expect(browser.wearableOutfit("hatted")).not.toBeNull();
    await chosen;
    run(avatar, 0.3);
    expect([browser.outfitId, avatar.isChanging]).toEqual(["hatted", true]);
    browser.wearableOutfit("hatted")!.wear();
    await vi.waitFor(() => expect(avatar.isChanging).toBe(true));
    run(avatar, 2.5);
    expect([worn(avatar), browser.outfitId]).toEqual([[true, ["top-hat"]], "hatted"]);
    expect(browser.wearableOutfit("hatted")).toBeNull();
  });
});

describe("picking outfits quickly in the room view", () => {
  it("shows only the last one, whole, after one fade", async () => {
    const { avatar, browser } = await dressed();
    avatar.inRoom = true;
    for (const id of ["hatted", "full", "plain", "full"]) {
      await browser.chooseOutfit(id);
      run(avatar, 0.1);
    }
    const seen = new Set<string>();
    for (let frame = 0; frame < 300; frame += 1) {
      avatar.update(FRAME);
      seen.add(JSON.stringify(worn(avatar)));
    }
    expect([...seen]).toEqual([JSON.stringify(BARE), JSON.stringify(FULL)]);
    expect([browser.outfitId, avatar.isChanging]).toEqual(["full", false]);
  });

  it("keeps an outfit that is not on yet when an item is ticked after it", async () => {
    const { avatar, browser } = await dressed();
    avatar.inRoom = true;
    await browser.chooseOutfit("hatted");
    await browser.toggleItem("scarf", true);
    expect(worn(avatar)).toEqual(BARE);
    run(avatar, 2.5);
    expect([worn(avatar), browser.outfitId]).toEqual([[true, ["scarf", "top-hat"]], "hatted"]);
  });
});

describe("a change in the room view that nobody picked as such", () => {
  const SCARF_FILE = "Items/scarf.glb";

  function expectOnlyBehindVeil(avatar: Avatar, before: string, seconds: number): void {
    let shown = before;
    for (let frame = 0; frame < Math.round(seconds / FRAME); frame += 1) {
      avatar.update(FRAME);
      const now = JSON.stringify(worn(avatar));
      if (now !== shown) expect(veilOf(avatar)).toBe(1);
      shown = now;
    }
  }

  it.each([
    ["on", null, true, [true, ["top-hat"]]],
    ["off", "hatted", false, BARE],
  ])("puts an item %s behind the veil when an outfit fails that was picked after it", async (_way, start, isOn, after) => {
    const scarf = heldRead(SCARF_FILE, 2);
    const { avatar, browser } = await dressed(scarf.files, start);
    avatar.inRoom = true;
    const before = JSON.stringify(worn(avatar));
    void browser.toggleItem("top-hat", isOn);
    const chosen = browser.chooseOutfit("full");
    await pause();
    scarf.fail();
    await chosen;
    expect([JSON.stringify(worn(avatar)), avatar.isChanging]).toEqual([before, true]);
    expectOnlyBehindVeil(avatar, before, 2.5);
    expect([worn(avatar), avatar.isChanging]).toEqual([after, false]);
  });

  it("shows no veil when an outfit fails and nothing changes", async () => {
    const { avatar, browser } = await dressed(broken(SCARF_FILE), "hatted");
    avatar.inRoom = true;
    await browser.chooseOutfit("full");
    expect([avatar.isChanging, worn(avatar)]).toEqual([false, [true, ["top-hat"]]]);
  });

  it("changes at most every two seconds when an item and a failing outfit are clicked in turn", async () => {
    const { avatar, browser } = await dressed(broken(SCARF_FILE));
    avatar.inRoom = true;
    const changedAt: number[] = [];
    let shown = JSON.stringify(worn(avatar));
    for (let frame = 0; frame < 600; frame += 1) {
      if (frame % 8 === 0) void browser.toggleItem("top-hat", (frame / 8) % 2 === 0);
      if (frame % 8 === 4) void browser.chooseOutfit("full");
      await new Promise((resolve) => setImmediate(resolve));
      avatar.update(FRAME);
      const now = JSON.stringify(worn(avatar));
      if (now !== shown) changedAt.push(frame * FRAME);
      shown = now;
    }
    const pauses = changedAt.slice(1).map((time, index) => time - changedAt[index]!);
    expect(changedAt.length).toBeGreaterThan(0);
    for (const pause of pauses) expect(pause).toBeGreaterThan(1.9);
  });

  it("undresses behind the veil when another folder is opened, and wears what is picked from that one", async () => {
    const { avatar, browser } = await dressed(files, "full");
    avatar.inRoom = true;
    await browser.readFiles(files);
    expect(worn(avatar)).toEqual(FULL);
    await browser.toggleItem("top-hat", true);
    const old = sceneOf(avatar, "top-hat");
    expectOnlyBehindVeil(avatar, JSON.stringify(FULL), 2.5);
    expect([worn(avatar), avatar.isChanging]).toEqual([[true, ["top-hat"]], false]);
    expect(sceneOf(avatar, "top-hat")).not.toBe(old);
  });
});

describe("a change that is cut short ends in a whole outfit", () => {
  it.each([
    ["speech", (avatar: Avatar) => avatar.setState("speaking")],
    ["Stop", (avatar: Avatar) => avatar.stopMove()],
    ["a hidden tab", (avatar: Avatar) => avatar.finishChange()],
  ])("by %s", async (_by, interrupt) => {
    for (const seconds of [0, 0.5, 1.5]) {
      const { avatar, browser } = await dressed();
      await browser.chooseOutfit("full");
      run(avatar, seconds);
      interrupt(avatar);
      expect([worn(avatar), browser.outfitId]).toEqual([FULL, "full"]);
    }
  });

  it("by speech while its files are still loading", async () => {
    const { avatar, browser } = await dressed();
    const chosen = browser.chooseOutfit("full");
    avatar.setState("speaking");
    await chosen;
    expect([worn(avatar), avatar.isChanging]).toEqual([FULL, false]);
  });

  it("by another outfit, before or during the animation", async () => {
    const { avatar, browser } = await dressed();
    await Promise.all([browser.chooseOutfit("hatted"), browser.chooseOutfit("full")]);
    run(avatar, 0.3);
    await browser.chooseOutfit("scarfed");
    expect(worn(avatar)).toEqual(FULL);
    run(avatar, 2.5);
    expect([worn(avatar), browser.outfitId]).toEqual([[true, ["scarf"]], "scarfed"]);
  });

  it("by an outfit that is ready sooner than the one chosen before it", async () => {
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let reads = 0;
    const slowHat = files.map((file) => (file.path === "Items/top-hat.glb" ? { ...file, blob: async () => ((reads += 1) === 1 ? undefined : await held, file.blob()) } : file));
    const { avatar, browser } = await dressed(slowHat);
    const slow = browser.chooseOutfit("hatted");
    await browser.chooseOutfit("scarfed");
    run(avatar, 2.5);
    release();
    await slow;
    run(avatar, 2.5);
    expect([worn(avatar), browser.outfitId]).toEqual([[true, ["scarf"]], "scarfed"]);
  });

  it("by an item that is switched meanwhile, which stays as chosen", async () => {
    const { avatar, browser } = await dressed();
    await browser.chooseOutfit("full");
    run(avatar, 0.3);
    await browser.toggleItem("top-hat", false);
    run(avatar, 2.5);
    expect(worn(avatar)).toEqual([false, ["scarf"]]);
  });

  it("by an item switched on while the outfit is still loading", async () => {
    const { avatar, browser } = await dressed();
    await Promise.all([browser.chooseOutfit("hatted"), browser.toggleItem("scarf", true)]);
    run(avatar, 2.5);
    expect(worn(avatar)).toEqual([true, ["scarf", "top-hat"]]);
  });

  it.each([
    ["while the outfit loads", async (_avatar: Avatar) => undefined],
    [
      "when nothing else of the outfit is missing",
      async (avatar: Avatar) => {
        await pause();
        expect([worn(avatar), avatar.isChanging]).toEqual([BARE, false]);
      },
    ],
  ])("by an item ticked before it whose file fails %s", async (_when, reach) => {
    const hat = heldRead("Items/top-hat.glb", 2);
    const { avatar, browser, elements } = await dressed(hat.files);
    const ticked = browser.toggleItem("top-hat", true);
    const chosen = browser.chooseOutfit("full");
    await reach(avatar);
    hat.fail();
    await Promise.all([ticked, chosen]);
    run(avatar, 2.5);
    expect([worn(avatar), browser.outfitId]).toEqual([FULL, "full"]);
    expect(elements.status.textContent).not.toContain("Could not attach");
  });

  it("by another folder", async () => {
    const { avatar, browser } = await dressed();
    await browser.chooseOutfit("full");
    await browser.readFiles(files);
    run(avatar, 2.5);
    expect([worn(avatar), avatar.isChanging]).toEqual([BARE, false]);
  });

  it("by another character", async () => {
    const { avatar, browser } = await dressed();
    await browser.chooseOutfit("full");
    await browser.useAvatar("pal");
    run(avatar, 2.5);
    expect([worn(avatar), browser.outfitId, captured.view!.outfitId]).toEqual([BARE, null, null]);
  });

  it("by saving a setup, which then names what is worn", async () => {
    const { avatar, browser, downloads } = await dressed();
    await browser.chooseOutfit("full");
    browser.saveSetup();
    expect(JSON.parse(await downloads.at(-1)!.text())).toMatchObject({ character: { outfit: "full", items: ["top-hat", "scarf"] } });
    expect(worn(avatar)).toEqual(FULL);
  });
});

describe("a file that is missing when an outfit is chosen", () => {
  it("keeps the old outfit whole when an item cannot be read", async () => {
    const { avatar, browser, elements } = await dressed(broken("Items/scarf.glb"), "hatted");
    await browser.chooseOutfit("full");
    run(avatar, 2.5);
    expect([worn(avatar), browser.outfitId]).toEqual([[true, ["top-hat"]], "hatted"]);
    expect(elements.status.textContent).toBe("Full was not put on, so nothing is missing from what is worn. Could not attach Scarf: the file is gone");
    expect([captured.view!.outfitId, [...captured.view!.itemIds]]).toEqual(["hatted", ["top-hat"]]);
  });

  it("still knows what is worn when the next item is switched", async () => {
    const scarf = heldRead("Items/scarf.glb", 2);
    const { avatar, browser } = await dressed(scarf.files, "hatted");
    scarf.fail();
    await browser.chooseOutfit("full");
    expect(browser.outfitId).toBe("hatted");
    await browser.toggleItem("scarf", true);
    expect([avatar.isChanging, [...captured.view!.itemIds].sort()]).toEqual([true, ["scarf", "top-hat"]]);
    run(avatar, 2.5);
    expect(worn(avatar)).toEqual([true, ["scarf", "top-hat"]]);
  });

  it("says so when a setup names that outfit", async () => {
    const { browser, elements } = await dressed(broken("Items/scarf.glb"), "hatted");
    await browser.applySetup({ avatar: null, outfit: "full", items: [], background: null, camera: null }, []);
    expect(elements.status.textContent).toContain("Full was not put on");
  });

  it("wears what there is when the character arrives in it", async () => {
    const defaulted = await rigFiles({ ...MANIFEST, avatars: [{ ...MANIFEST.avatars[0], defaultOutfit: "full" }] });
    const withoutScarf = defaulted.map((file) => (file.path === "Items/scarf.glb" ? broken("Items/scarf.glb").find(({ path }) => path === file.path)! : file));
    const { avatar, browser, elements } = await dressed(withoutScarf);
    expect([worn(avatar), browser.outfitId]).toEqual([[false, ["top-hat"]], "full"]);
    expect(elements.status.textContent).toContain("Could not attach Scarf");
  });

  it("changes without the animation when that cannot be read", async () => {
    const { avatar, browser, elements } = await dressed(broken("Animations/wave.vrma"));
    await browser.chooseOutfit("full");
    expect([avatar.isChanging, avatar.isGesturing()]).toEqual([true, false]);
    run(avatar, 2.5);
    expect(worn(avatar)).toEqual(FULL);
    expect(elements.status.textContent).toBe("Changed without Wave: the file is gone");
  });

  it("does not wait for an animation that never arrives", async () => {
    const { avatar, browser } = await dressed();
    vi.spyOn(avatar, "loadUserClip").mockReturnValue(new Promise(() => undefined));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const chosen = browser.chooseOutfit("full");
    await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0), { interval: 1 });
    vi.advanceTimersByTime(3000);
    await chosen;
    run(avatar, 2.5);
    expect(worn(avatar)).toEqual(FULL);
  });

  it("says why an item cannot be attached", async () => {
    const { avatar, browser, elements } = await dressed();
    vi.spyOn(avatar, "hasBone").mockReturnValue(false);
    await browser.toggleItem("scarf", true);
    expect(elements.status.textContent).toBe("Could not attach Scarf: this character has no neck bone.");
    expect(captured.view!.itemIds.size).toBe(0);
  });
});

describe("switching one item with a change animation", () => {
  it("puts it on and takes it off in the middle", async () => {
    const { avatar, browser } = await dressed();
    for (const on of [true, false]) {
      await browser.toggleItem("scarf", on);
      expect(captured.view!.itemIds.has("scarf")).toBe(on);
      run(avatar, 0.9);
      expect(avatar.attachedItemIds()).toEqual(on ? [] : ["scarf"]);
      run(avatar, 1.5);
      expect(avatar.attachedItemIds()).toEqual(on ? ["scarf"] : []);
    }
  });

  it("does not load an animation that will not play", async () => {
    const { avatar, browser } = await dressed();
    avatar.reducedMotion = true;
    const load = vi.spyOn(avatar, "loadUserClip");
    await browser.toggleItem("scarf", true);
    expect(avatar.attachedItemIds()).toEqual(["scarf"]);
    expect(load).not.toHaveBeenCalled();
  });
});

describe("an item from a folder that is no longer open", () => {
  it("does not replace the one from the new folder", async () => {
    const hat = heldRead("Items/top-hat.glb", 2);
    const { avatar, browser } = await dressed(hat.files);
    const late = browser.toggleItem("top-hat", true);
    await browser.readFiles(files);
    await browser.toggleItem("top-hat", true);
    run(avatar, 2.5);
    const scene = sceneOf(avatar, "top-hat");
    const items = watchItemScenes(avatar);
    hat.release();
    await late;
    expect(avatar.isChanging).toBe(false);
    run(avatar, 2.5);
    expect(scene).toBeDefined();
    expect(sceneOf(avatar, "top-hat")).toBe(scene);
    expect(items.freed).toBe(items.loaded);
  });

  it("is not taken off a second time", async () => {
    const wave = heldRead("Animations/wave.vrma", 2);
    const { avatar, browser } = await dressed(wave.files);
    avatar.reducedMotion = true;
    await browser.toggleItem("scarf", true);
    avatar.reducedMotion = false;
    const late = browser.toggleItem("scarf", false);
    await browser.readFiles(files);
    wave.release();
    await late;
    expect([avatar.isChanging, avatar.attachedItemIds()]).toEqual([false, []]);
  });
});

describe("an item that was read but is not put on is freed", () => {
  it("when another outfit was chosen meanwhile", async () => {
    const { avatar, browser } = await dressed();
    const items = watchItemScenes(avatar, () => void browser.chooseOutfit("notorso"));
    await browser.chooseOutfit("hatted");
    await vi.waitFor(() => expect(items.freed).toBe(1));
    run(avatar, 2.5);
    expect([items, worn(avatar)]).toEqual([{ loaded: 1, freed: 1 }, [false, []]]);
  });

  it("when it was switched off while it was read", async () => {
    const { avatar, browser } = await dressed();
    const items = watchItemScenes(avatar, () => void browser.toggleItem("scarf", false));
    await browser.toggleItem("scarf", true);
    run(avatar, 2.5);
    expect([items, worn(avatar)]).toEqual([{ loaded: 1, freed: 1 }, BARE]);
  });

  it("when it is no longer wanted at the swap", async () => {
    const { avatar, browser } = await dressed();
    const items = watchItemScenes(avatar);
    await browser.toggleItem("scarf", true);
    const off = browser.toggleItem("scarf", false);
    expect(items).toEqual({ loaded: 1, freed: 0 });
    avatar.finishChange();
    expect([items, worn(avatar)]).toEqual([{ loaded: 1, freed: 1 }, BARE]);
    await off;
  });
});

describe("changes made in the Moves panel", () => {
  it("take the place of the one in the manifest", async () => {
    const { avatar, browser } = await dressed();
    const asked: string[] = [];
    browser.hooks.chosenChange = (target) => {
      asked.push(target.key);
      return null;
    };
    await browser.chooseOutfit("full");
    expect([worn(avatar), asked]).toEqual([FULL, ["outfit:pal/full"]]);
  });

  it("can be made for the outfits of the character on screen and for every item", async () => {
    const rig = makeRig();
    const browser = rig.browser as ChangingBrowser;
    const changed = vi.fn();
    browser.hooks.wardrobeChanged = changed;
    await browser.readFiles(files);
    expect(browser.changeTargets()).toEqual([]);
    await browser.useAvatar("pal");
    expect(changed).toHaveBeenCalledTimes(2);
    expect(browser.changeTargets().map(({ key, label }) => [key, label])).toEqual([
      ["outfit:pal/notorso", "Outfit: No torso"],
      ["outfit:pal/hatted", "Outfit: Hatted"],
      ["outfit:pal/scarfed", "Outfit: Scarfed"],
      ["outfit:pal/full", "Outfit: Full"],
      ["outfit:pal/plain", "Outfit: Plain"],
      ["item:top-hat", "Item: Top hat"],
      ["item:scarf", "Item: Scarf"],
    ]);
  });

  it("can be previewed with a starter clip, without changing the clothes", async () => {
    const { avatar, browser } = await dressed();
    const bow = STARTER_CLIPS.find((clip) => clip.id === BOW.animationId)!;
    vi.spyOn(bow.file, "blob").mockImplementation(() => exampleFile("Animations/wave.vrma").blob());
    expect(await browser.previewChange(BOW)).toBeNull();
    expect(avatar.isGesturing()).toBe(true);
    run(avatar, 2.5);
    expect(worn(avatar)).toEqual(BARE);
  });

  it("say why a preview does not play", async () => {
    const { avatar, browser } = await dressed();
    expect(await browser.previewChange({ ...BOW, animationId: null })).toMatch(/no movement or cover/);
    avatar.reducedMotion = true;
    expect(await browser.previewChange(BOW)).toMatch(/reduced motion/);
    expect(await (makeRig().browser as ChangingBrowser).previewChange(BOW)).toBe("Load a character first.");
  });
});

describe("an outfit of a character served by Arty", () => {
  it("is put on in the middle of its change, and only the latest one", async () => {
    const { avatar, browser } = await dressed();
    const target = (key: string): ChangeTarget => ({ key, label: key, original: { ...BOW, animationId: null, cover: "fade" } });
    const [first, second] = [vi.fn(), vi.fn()];
    await Promise.all([browser.playServedChange(target("a"), first), browser.playServedChange(target("b"), second)]);
    expect(second).not.toHaveBeenCalled();
    run(avatar, 1.1);
    expect([first.mock.calls.length, second.mock.calls.length]).toEqual([0, 1]);
  });

  async function waitingForItsClip() {
    const rig = await dressed();
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const bow = STARTER_CLIPS.find((clip) => clip.id === BOW.animationId)!;
    vi.spyOn(bow.file, "blob").mockImplementation(() => held.then(() => exampleFile("Animations/wave.vrma").blob()));
    const swap = vi.fn();
    const played = rig.browser.playServedChange({ key: "a", label: "a", original: BOW }, swap);
    return { ...rig, swap, played, release };
  }

  it("is still put on when a folder is opened while its animation loads", async () => {
    const { avatar, browser, swap, played, release } = await waitingForItsClip();
    await browser.readFiles(files);
    release();
    await played;
    run(avatar, 2.5);
    expect(swap).toHaveBeenCalledTimes(1);
  });

  it("does not move a character that came while its animation loaded", async () => {
    const { avatar, browser, swap, played, release } = await waitingForItsClip();
    await browser.useAvatar("pal");
    release();
    await played;
    expect([avatar.isChanging, swap.mock.calls.length]).toEqual([false, 0]);
  });
});
