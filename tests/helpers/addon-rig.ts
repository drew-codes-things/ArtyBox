import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRMLoaderPlugin } from "@pixiv/three-vrm";
import { VRMAnimationLoaderPlugin } from "@pixiv/three-vrm-animation";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { vi } from "vitest";
import { Avatar } from "../../src/avatar";
import { AddonBrowser, type AddonElements, type AddonOptions } from "../../src/addons/browser";
import type { AddonFile } from "../../src/addons/files";
import type { PanelActions, PanelView } from "../../src/addons/panel";
import type { SavedSetup } from "../../src/addons/setup";
import type { RoomConfig } from "../../src/config";
import { fakeFile } from "./addon-files";

const PLACEHOLDER_SCRIPT = "../../scripts/make-placeholder-vrm.mjs";
export const EXAMPLE_DIR = join(import.meta.dirname, "..", "..", "examples", "addons");

export interface PanelCapture {
  view: PanelView | null;
  actions: PanelActions | null;
}

export interface FakeElement {
  hidden: boolean;
  disabled: boolean;
  title: string;
  textContent: string;
  value: string;
  files: File[] | null;
  attributes: Map<string, string>;
  handlers: Map<string, (event: unknown) => void>;
  focused: boolean;
  addEventListener(type: string, handler: (event: unknown) => void): void;
  setAttribute(name: string, value: string): void;
  focus(): void;
  click(): void;
}

export function fakeElement(hidden = true): FakeElement {
  const element: FakeElement = {
    hidden,
    disabled: false,
    title: "",
    textContent: "",
    value: "",
    files: null,
    attributes: new Map(),
    handlers: new Map(),
    focused: false,
    addEventListener(type, handler) {
      element.handlers.set(type, handler);
    },
    setAttribute(name, value) {
      element.attributes.set(name, value);
    },
    focus() {
      element.focused = true;
    },
    click() {
      element.handlers.get("click")?.({});
    },
  };
  return element;
}

export const ELEMENT_KEYS = ["toggle", "close", "panel", "choose", "reopen", "forget", "saveSetup", "loadSetup", "setupFile", "setupNote", "status", "served", "list"] as const;

export interface BrowserInternals {
  readFiles(files: AddonFile[], unreadable?: Array<{ path: string; reason: string }>): Promise<void>;
  useAvatar(id: string): Promise<boolean>;
  toggleItem(id: string, on: boolean): Promise<void>;
  chooseOutfit(id: string | null): Promise<void>;
  playAnimation(id: string): Promise<void>;
  applySetup(setup: SavedSetup, ignored: string[]): Promise<void>;
  saveSetup(): void;
  close(): void;
  leaveRoom(): void;
  connectionChanged(): void;
  outfitId: string | null;
  avatarId: string | null;
}

export interface Rig {
  avatar: Avatar;
  browser: BrowserInternals;
  elements: Record<(typeof ELEMENT_KEYS)[number], FakeElement>;
  state: { background: string; orbit: { zoom: number; yaw: number; pitch: number }; server: RoomConfig | null };
  downloads: Blob[];
}

function parseWithLoader(bytes: Uint8Array): Promise<unknown> {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  loader.register((parser) => new VRMAnimationLoaderPlugin(parser));
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Promise((resolve, reject) => loader.parse(copy, "", resolve, reject));
}

export function installProgressEvent(): void {
  (globalThis as Record<string, unknown>).ProgressEvent ??= class extends Event {
    lengthComputable = false;
    loaded = 0;
    total = 0;
  };
}

export function installPictureLoading(): void {
  vi.stubGlobal("self", globalThis);
  vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1, close: () => undefined }));
}

export function makeRig(options: Partial<AddonOptions> = {}, userAgent = "node rig"): Rig {
  const avatar = new Avatar({ reducedMotion: false });
  (avatar as unknown as { loadCheckedBlob(blob: Blob): Promise<unknown> }).loadCheckedBlob = async (blob: Blob) => parseWithLoader(new Uint8Array(await blob.arrayBuffer()));
  const elements = Object.fromEntries(ELEMENT_KEYS.map((key) => [key, fakeElement(key !== "saveSetup" && key !== "loadSetup")])) as Rig["elements"];
  const state: Rig["state"] = { background: "starry", orbit: { zoom: 0, yaw: 0, pitch: 0 }, server: null };
  const downloads: Blob[] = [];
  const windowRef = {
    navigator: { userAgent },
    document: { createElement: () => ({ click() {}, href: "", download: "" }) },
  };
  const browser = new AddonBrowser(
    elements as unknown as AddonElements,
    {
      loadAvatar: (file: File, rules) => avatar.loadFromFile(file, rules),
      avatar: () => avatar,
      background: () => state.background as never,
      setBackground: (id) => (state.background = id),
      orbit: () => state.orbit,
      setOrbit: (orbit) => (state.orbit = orbit),
      watchCharacter: (changed) => (avatar.onReadyChange = changed),
      server: async () => state.server,
    },
    windowRef as never,
    options,
  );
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    downloads.push(blob as Blob);
    return "blob:rig";
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  return { avatar, browser: browser as unknown as BrowserInternals, elements, state, downloads };
}

export function exampleFile(path: string): AddonFile {
  const bytes = new Uint8Array(readFileSync(join(EXAMPLE_DIR, path)));
  return fakeFile(path, bytes);
}

export async function placeholderVrm(): Promise<Uint8Array> {
  const module = (await import(PLACEHOLDER_SCRIPT)) as { buildPlaceholderVrm(): Uint8Array };
  return module.buildPlaceholderVrm();
}

export const RIG_MANIFEST = {
  format: "artybox-addons",
  version: 1,
  avatars: [{ id: "pal", name: "Pal", file: "Avatars/pal.vrm" }],
  animations: [{ id: "wave", name: "Wave", file: "Animations/wave.vrma" }],
  items: [
    { id: "top-hat", name: "Top hat", file: "Items/top-hat.glb", attach: { bone: "head", position: [0, 0.2, 0], rotation: [0, 0, 0], scale: 1 } },
    { id: "scarf", name: "Scarf", file: "Items/scarf.glb", attach: { bone: "neck", position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 } },
  ],
  outfits: [
    { id: "notorso", name: "No torso", avatar: "pal", hideMeshes: ["Torso"] },
    { id: "hatted", name: "Hatted", avatar: "pal", items: ["top-hat"] },
    { id: "scarfed", name: "Scarfed", avatar: "pal", items: ["scarf"] },
  ],
};

export async function rigFiles(manifest: unknown = RIG_MANIFEST): Promise<AddonFile[]> {
  const hat = new Uint8Array(readFileSync(join(EXAMPLE_DIR, "Items", "top-hat.glb")));
  return [
    fakeFile("artybox-addons.json", JSON.stringify(manifest)),
    fakeFile("Avatars/pal.vrm", await placeholderVrm()),
    exampleFile("Animations/wave.vrma"),
    fakeFile("Items/top-hat.glb", hat),
    fakeFile("Items/scarf.glb", hat),
  ];
}

export function torsoOf(avatar: Avatar): THREE.Object3D {
  return avatar.vrm!.scene.getObjectByName("Torso")!;
}
