import { BoxGeometry, Mesh, Object3D } from "three";
import { vi } from "vitest";
import type { ChangeTarget, OutfitChange } from "../../src/addons/change";
import type { AddonFile } from "../../src/addons/files";
import type { PanelView } from "../../src/addons/panel";
import type { Avatar } from "../../src/avatar";
import type { RoomConfig } from "../../src/config";
import type { WearableOutfit } from "../../src/cues/outfitask";
import { RIG_MANIFEST, makeRig, placeholderVrm, rigFiles, torsoOf, type BrowserInternals, type Rig } from "./addon-rig";

const LIST = "/v1/artybox/addons";
const FRAME = 1 / 60;
const CHANGE = { animation: "wave", cover: "fade" };

export const HOME: RoomConfig = { baseUrl: "https://home.test", apiKey: "home-key", model: "arty", vrmUrl: "x" };
export const AWAY: RoomConfig = { ...HOME, baseUrl: "https://away.test" };
export const OUTFIT_ITEMS: Record<string, string[]> = {
  notorso: [],
  hatted: ["top-hat"],
  scarfed: ["scarf"],
  full: ["top-hat", "scarf"],
  royal: ["top-hat", "crown"],
  regal: ["crown", "cape"],
};
export const HIDES_TORSO = ["notorso", "full", "royal"];
export const ITEM_IDS = ["top-hat", "scarf", "crown", "cape"];

const ADDONS = ["crown", "cape"].map((id) => ({ id, name: id === "crown" ? "Crown" : "Cape", kind: "item", size: 100, file: `${id}.glb`, licence: "CC0", author: "Robin" }));
const SPIN = { id: "spin", name: "Spin", kind: "animation", size: 100, file: "spin.vrma", licence: "CC0", author: "Robin" };

export const WARDROBE = {
  ...RIG_MANIFEST,
  version: 2,
  items: RIG_MANIFEST.items.map((item) => ({ ...item, change: CHANGE })),
  outfits: Object.entries(OUTFIT_ITEMS).map(([id, items]) => ({ id, name: id, avatar: "pal", items, hideMeshes: HIDES_TORSO.includes(id) ? ["Torso"] : [], change: CHANGE })),
};

export interface HeldFile {
  id: string;
  host: string;
  isStopped(): boolean;
  isOpen(): boolean;
  arrive(): void;
  fail(): void;
}

export interface ChangingBrowser extends BrowserInternals {
  changeTargets(): ChangeTarget[];
  wearableOutfit(id: string): WearableOutfit | null;
  nextOutfit: object | null;
  itemLoads: Map<string, unknown>;
  keptItems: Set<string>;
  hooks: { chosenChange?(target: ChangeTarget): OutfitChange | null; wardrobeChanged?(): void };
}

export interface SlowWardrobe extends Omit<Rig, "browser"> {
  browser: ChangingBrowser;
  held: HeldFile[];
  attached: { id: string; host: string }[];
  scenes: { loaded: number; freed: number };
  hold(isHeld: boolean): void;
  file(id: string): HeldFile;
  open(): HeldFile[];
}

export const settle = async (rounds = 6): Promise<void> => {
  for (let round = 0; round < rounds; round += 1) await new Promise((resolve) => setImmediate(resolve));
};

export function run(avatar: Avatar, seconds: number): void {
  for (let frame = 0; frame < Math.round(seconds / FRAME); frame += 1) avatar.update(FRAME);
}

export function worn(avatar: Avatar): [boolean, string[]] {
  return [torsoOf(avatar).visible, avatar.attachedItemIds().sort()];
}

export async function loadOtherCharacter({ avatar }: Pick<Rig, "avatar">): Promise<void> {
  await avatar.loadFromFile(new File([(await placeholderVrm()) as BlobPart], "pal.vrm"));
}

export async function slowWardrobe(manifest: unknown = WARDROBE): Promise<SlowWardrobe> {
  const held: HeldFile[] = [];
  let isHolding = false;

  const holdBack = (id: string, host: string, stop: AbortSignal | undefined, stopsAtOnce: boolean): Promise<void> => {
    if (!isHolding) return Promise.resolve();
    return new Promise((resolve, reject) => {
      let isOpen = true;
      const close = (settleFile: () => void) => (): void => {
        isOpen = false;
        settleFile();
      };
      if (stopsAtOnce) stop?.addEventListener("abort", close(() => reject(new Error("stopped"))));
      held.push({ id, host, isStopped: () => stop?.aborted ?? false, isOpen: () => isOpen, arrive: close(resolve), fail: close(() => reject(new Error("the file is gone"))) });
    });
  };

  const files: AddonFile[] = (await rigFiles(manifest)).map((file) => {
    const id = /(top-hat|scarf|wave)\./.exec(file.path)?.[1];
    return id ? { ...file, blob: (stop) => holdBack(id, "folder", stop, false).then(async () => labelled(id, "folder", await file.blob())) } : file;
  });

  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const { host, pathname } = new URL(url);
    if (pathname === LIST) return Response.json({ addons: [...ADDONS, SPIN] });
    const id = pathname.slice(LIST.length + 1);
    await holdBack(id, host, init.signal!, true);
    return new Response(`${id} ${host}`);
  });

  const rig = makeRig();
  const browser = rig.browser as ChangingBrowser;
  const { avatar } = rig;
  const scenes = { loaded: 0, freed: 0 };
  const attached: { id: string; host: string }[] = [];
  const hostOf = new WeakMap<Object3D, string>();
  vi.spyOn(avatar, "loadItemScene").mockImplementation(async (blob) => {
    const text = blob.type.endsWith("folder") ? blob.type : await blob.text();
    await settle(1);
    const geometry = new BoxGeometry();
    geometry.addEventListener("dispose", () => (scenes.freed += 1));
    const scene = new Object3D().add(new Mesh(geometry));
    hostOf.set(scene, text.split(" ")[1]!);
    scenes.loaded += 1;
    return scene;
  });
  const attach = avatar.attachItem.bind(avatar);
  vi.spyOn(avatar, "attachItem").mockImplementation((id, scene, place) => {
    attached.push({ id, host: hostOf.get(scene)! });
    return attach(id, scene, place);
  });

  rig.state.server = HOME;
  await browser.readFiles(files);
  await browser.useAvatar("pal");
  rig.elements.toggle.click();
  await vi.waitFor(() => {
    if (!rig.elements.served.textContent.startsWith("On the server")) throw new Error("the list is not there yet");
  }, { interval: 1 });
  isHolding = true;
  const open = (): HeldFile[] => held.filter((file) => file.isOpen() && !file.isStopped());
  const file = (id: string): HeldFile => {
    const found = open().find((entry) => entry.id === id);
    if (!found) throw new Error(`${id} is not being loaded`);
    return found;
  };
  return { ...rig, browser, held, attached, scenes, hold: (next) => void (isHolding = next), file, open };
}

function labelled(id: string, host: string, blob: Blob): Blob {
  return id === "wave" ? blob : new Blob([blob], { type: `${id} ${host}` });
}

export function shownIn(view: PanelView | null): { outfit: string | null; items: string[] } {
  return { outfit: view!.outfitId, items: [...view!.itemIds].sort() };
}
