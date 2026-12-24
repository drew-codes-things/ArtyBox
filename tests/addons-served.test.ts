import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Object3D } from "three";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AddonFile } from "../src/addons/files";
import type { PanelActions, PanelView } from "../src/addons/panel";
import { OWN_PAGE_HEADER } from "../src/addons/server";
import type { RoomConfig } from "../src/config";
import { EXAMPLE_DIR, installPictureLoading, installProgressEvent, makeRig, placeholderVrm, rigFiles, type PanelCapture, type Rig } from "./helpers/addon-rig";
import { packTestGlb, triangleJson } from "./helpers/glb";

const captured = vi.hoisted((): PanelCapture => ({ view: null, actions: null }));

vi.mock("../src/addons/panel", () => ({
  renderLibrary: (_container: unknown, view: PanelView, actions: PanelActions) => {
    captured.view = view;
    captured.actions = actions;
  },
  summaryText: () => "summary",
}));

installProgressEvent();

const LIST = "/v1/artybox/addons";
const HOME: RoomConfig = { baseUrl: "https://home.test", apiKey: "home-key", model: "arty", vrmUrl: "x" };
const AWAY: RoomConfig = { ...HOME, baseUrl: "https://away.test", apiKey: "away-key" };
const CROWN = { id: "crown", name: "Crown", kind: "item", size: 100, file: "crown.glb", licence: "CC0", author: "Robin" };
const SPIN = { id: "spin", name: "Spin", kind: "animation", size: 100, file: "spin.vrma", licence: "CC0", author: "Robin" };
const LISTING = { addons: [CROWN, SPIN], skipped: [{ name: "huge.glb", reason: "Too big.", size: 9 }], manifest: null };

type Answer = (signal: AbortSignal) => Response | Promise<Response>;

let folder: AddonFile[];
let hat: Uint8Array;
let wave: Uint8Array;
let calls: { url: string; key: string | null; ownPage: string | null }[];
let answers: Record<string, Answer>;

const bytes = (content: Uint8Array): Answer => () => new Response(content as BlobPart);
const urls = (): string[] => calls.map((call) => call.url);
const itemIds = (): string[] => captured.view!.library.items.map((item) => item.id);

function heldBack(content: Uint8Array): { answer: Answer; release(): void; stopped(): boolean } {
  let release = (): void => undefined;
  let signal: AbortSignal | null = null;
  const answer: Answer = (given) => {
    signal = given;
    return new Promise((resolve, reject) => {
      release = () => resolve(new Response(content as BlobPart));
      given.addEventListener("abort", () => reject(given.reason));
    });
  };
  return { answer, release: () => release(), stopped: () => signal?.aborted ?? false };
}

interface HeldReading {
  scene: Object3D;
  finish(): void;
  fail(error: Error): void;
}

function heldReading(avatar: Rig["avatar"]): HeldReading[] {
  const held: HeldReading[] = [];
  avatar.loadItemScene = () =>
    new Promise((resolve, reject) => {
      const scene = new Object3D();
      held.push({ scene, finish: () => resolve(scene), fail: reject });
    });
  return held;
}

const fetchPicture = globalThis.fetch;
const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

beforeAll(async () => {
  folder = await rigFiles();
  hat = new Uint8Array(readFileSync(join(EXAMPLE_DIR, "Items", "top-hat.glb")));
  wave = new Uint8Array(readFileSync(join(EXAMPLE_DIR, "Animations", "wave.vrma")));
});

beforeEach(() => {
  installPictureLoading();
  calls = [];
  answers = { [LIST]: () => Response.json(LISTING), [`${LIST}/crown`]: bytes(hat), [`${LIST}/spin`]: bytes(wave) };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.startsWith("blob:")) return fetchPicture(url);
    const headers = new Headers(init.headers);
    calls.push({ url, key: headers.get("Authorization"), ownPage: headers.get(OWN_PAGE_HEADER) });
    return answers[new URL(url).pathname]?.(init.signal!) ?? new Response("", { status: 404 });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function loadCharacter({ avatar }: Rig): Promise<void> {
  await avatar.loadFromFile(new File([(await placeholderVrm()) as BlobPart], "pal.vrm"));
}

async function opened(server: RoomConfig | null = HOME): Promise<Rig> {
  const rig = makeRig();
  rig.state.server = server;
  await loadCharacter(rig);
  rig.elements.toggle.click();
  await settled();
  return rig;
}

describe("the add-ons of the server in the wardrobe", () => {
  it("are listed when the panel opens, with nothing downloaded and the skipped files named", async () => {
    const { elements } = await opened();
    expect(urls()).toEqual([`https://home.test${LIST}`]);
    expect(itemIds()).toEqual(["crown"]);
    expect(captured.view!.library.animations[0]).toMatchObject({ id: "spin", credit: "Licence: CC0, by Robin" });
    expect(captured.view!.servedSkipped).toEqual([{ kind: "file", label: "huge.glb", reason: "Too big." }]);
    expect(elements.served.textContent).toBe("On the server: 1 item, 1 animation.");
  });

  it("stand next to the ones from a folder", async () => {
    const { browser } = await opened();
    await browser.readFiles(folder);
    expect(itemIds()).toEqual(["top-hat", "scarf", "crown"]);
    expect(captured.view!.library.animations.slice(0, 2).map((clip) => clip.id)).toEqual(["wave", "spin"]);
  });

  it("are not asked for before the panel is opened, nor of a server that is not Arty", async () => {
    const rig = makeRig();
    rig.state.server = HOME;
    await settled();
    expect(calls).toEqual([]);
    const { elements } = await opened(null);
    expect([calls, elements.served.textContent]).toEqual([[], ""]);
  });

  it("are asked for once, however often the panel is opened", async () => {
    const { elements } = await opened();
    elements.toggle.click();
    elements.toggle.click();
    await settled();
    expect(urls()).toEqual([`https://home.test${LIST}`]);
  });

  it("are worn and played when chosen, fetched with the key and the own page header", async () => {
    const { avatar, browser, elements } = await opened();
    const play = vi.spyOn(avatar, "playUserClip");
    await browser.toggleItem("crown", true);
    await browser.playAnimation("spin");
    expect(avatar.attachedItemIds()).toEqual(["crown"]);
    expect(play).toHaveBeenCalledWith("spin", undefined);
    expect(calls.slice(1)).toEqual([
      { url: `https://home.test${LIST}/crown`, key: "Bearer home-key", ownPage: "1" },
      { url: `https://home.test${LIST}/spin`, key: "Bearer home-key", ownPage: "1" },
    ]);
    expect(elements.status.textContent).toBe("");
  });

  it("can be named by a saved setup", async () => {
    const { avatar, browser } = await opened();
    await browser.readFiles(folder);
    await browser.applySetup({ avatar: "pal", outfit: null, items: ["crown"], background: null, camera: null }, []);
    expect(avatar.attachedItemIds()).toEqual(["crown"]);
  });

  it("go through the model guard like a file of a folder", async () => {
    const { avatar, browser, elements } = await opened();
    const { Avatar } = await import("../src/avatar");
    Reflect.deleteProperty(avatar, "loadCheckedBlob");
    expect(Reflect.get(avatar, "loadCheckedBlob")).toBe(Reflect.get(Avatar.prototype, "loadCheckedBlob"));
    const hostile = new Uint8Array(packTestGlb(triangleJson({ buffers: [{ uri: "https://beacon.test/x.bin", byteLength: 12 }] })));
    answers[`${LIST}/crown`] = bytes(hostile);
    answers[`${LIST}/spin`] = bytes(hostile);
    await browser.toggleItem("crown", true);
    expect(elements.status.textContent).toMatch(/^Could not attach Crown: .*(uri|URI|buffer)/);
    await browser.playAnimation("spin");
    expect(elements.status.textContent).toMatch(/^Could not play Spin: .*(uri|URI|buffer)/);
    expect(avatar.attachedItemIds()).toEqual([]);
    expect(urls().filter((url) => url.includes("beacon"))).toEqual([]);
  });

  it("say that an item is being loaded, since it can take a while", async () => {
    const { browser, elements } = await opened();
    const held = heldBack(hat);
    answers[`${LIST}/crown`] = held.answer;
    const wearing = browser.toggleItem("crown", true);
    expect(elements.status.textContent).toBe("Loading Crown from the server.");
    await settled();
    held.release();
    await wearing;
    expect(elements.status.textContent).toBe("");
  });
});

describe("the same id in the folder and on the server", () => {
  beforeEach(() => {
    answers[LIST] = () => Response.json({ addons: [CROWN, { ...CROWN, id: "top-hat", name: "Server hat" }, { ...SPIN, id: "wave", name: "Server wave" }, { ...SPIN, id: "scarf", name: "Scarf dance" }] });
  });

  it("uses the one from the folder and says so once", async () => {
    const { avatar, browser, elements } = await opened();
    await browser.readFiles(folder);
    expect(captured.view!.library.items.map((item) => item.name)).toEqual(["Top hat", "Scarf", "Crown"]);
    expect(captured.view!.library.animations.slice(0, 2).map((clip) => clip.name)).toEqual(["Wave", "Scarf dance"]);
    expect(elements.served.textContent).toBe("On the server: 2 items, 2 animations. Also in your folder, so the folder's is used: Server hat, Server wave.");
    await browser.toggleItem("top-hat", true);
    expect(avatar.attachedItemIds()).toEqual(["top-hat"]);
    expect(urls()).toEqual([`https://home.test${LIST}`]);
  });

  it("does not write the same sentence again when the panel is drawn again", async () => {
    const { browser, elements } = await opened();
    await browser.readFiles(folder);
    const writes: string[] = [];
    let text = elements.served.textContent;
    Object.defineProperty(elements.served, "textContent", { get: () => text, set: (value: string) => writes.push((text = value)) });
    await browser.toggleItem("scarf", true);
    await browser.toggleItem("scarf", false);
    expect(writes).toEqual([]);
  });
});

describe("a download that is no longer wanted", () => {
  it.each([
    ["the character is changed", (rig: Rig) => loadCharacter(rig)],
    ["the owner leaves", async (rig: Rig) => rig.browser.leaveRoom()],
    ["the connection is changed", async (rig: Rig) => rig.browser.connectionChanged()],
    ["another folder is read", (rig: Rig) => rig.browser.readFiles([])],
  ])("is stopped without a complaint when %s", async (_case, change) => {
    const rig = await opened();
    const item = heldBack(hat);
    const clip = heldBack(wave);
    answers[`${LIST}/crown`] = item.answer;
    answers[`${LIST}/spin`] = clip.answer;
    const play = vi.spyOn(rig.avatar, "playUserClip");
    const work = Promise.all([rig.browser.playAnimation("spin"), rig.browser.toggleItem("crown", true)]);
    await settled();
    await change(rig);
    expect([item.stopped(), clip.stopped()]).toEqual([true, true]);
    await work;
    expect(rig.avatar.attachedItemIds()).toEqual([]);
    expect(play).not.toHaveBeenCalled();
    expect(rig.elements.status.textContent).not.toMatch(/Could not|Loading/);
  });

  it("does not stop the next one", async () => {
    const { avatar, browser } = await opened();
    browser.leaveRoom();
    await browser.toggleItem("crown", true);
    expect(avatar.attachedItemIds()).toEqual(["crown"]);
  });
});

describe("an item that is still being loaded", () => {
  const crownCalls = (): number => urls().filter((url) => url.endsWith("/crown")).length;

  it("is stopped by unticking it, and nothing says that it is loading", async () => {
    const { avatar, browser, elements } = await opened();
    const held = heldBack(hat);
    answers[`${LIST}/crown`] = held.answer;
    const wearing = browser.toggleItem("crown", true);
    await settled();
    await browser.toggleItem("crown", false);
    expect([held.stopped(), elements.status.textContent]).toEqual([true, ""]);
    await wearing;
    expect([avatar.attachedItemIds(), [...captured.view!.itemIds], elements.status.textContent]).toEqual([[], [], ""]);
  });

  it("is downloaded once, however often it is ticked", async () => {
    const { avatar, browser } = await opened();
    const held = heldBack(hat);
    answers[`${LIST}/crown`] = held.answer;
    const ticks = Array.from({ length: 6 }, () => browser.toggleItem("crown", true));
    await settled();
    expect(crownCalls()).toBe(1);
    held.release();
    await Promise.all(ticks);
    expect(avatar.attachedItemIds()).toEqual(["crown"]);
  });

  it("has one download running after it is ticked and unticked again and again", async () => {
    const { avatar, browser, elements } = await opened();
    const tries = Array.from({ length: 6 }, () => heldBack(hat));
    const work: Promise<void>[] = [];
    for (const [index, held] of tries.entries()) {
      answers[`${LIST}/crown`] = held.answer;
      if (index > 0) await browser.toggleItem("crown", false);
      work.push(browser.toggleItem("crown", true));
      await settled();
    }
    expect(tries.map((held) => held.stopped())).toEqual([true, true, true, true, true, false]);
    expect(elements.status.textContent).toBe("Loading Crown from the server.");
    tries.at(-1)!.release();
    await Promise.all(work);
    expect(avatar.attachedItemIds()).toEqual(["crown"]);
  });

  it("keeps its tick when the panel is drawn again, so that it can be unticked", async () => {
    const { browser } = await opened();
    await browser.readFiles(folder);
    const held = heldBack(hat);
    answers[`${LIST}/crown`] = held.answer;
    const wearing = browser.toggleItem("crown", true);
    await browser.toggleItem("scarf", true);
    expect([...captured.view!.itemIds].sort()).toEqual(["crown", "scarf"]);
    held.release();
    await wearing;
  });

  it("does not complain when it was unticked while a broken file was read", async () => {
    const { avatar, browser, elements } = await opened();
    const reading = heldReading(avatar);
    const wearing = browser.toggleItem("crown", true);
    await settled();
    await browser.toggleItem("crown", false);
    reading[0]!.fail(new Error("broken"));
    await wearing;
    expect(elements.status.textContent).toBe("");
  });

  it("is not read at all when it was unticked before the file came", async () => {
    const { avatar, browser } = await opened();
    await browser.readFiles(folder);
    const entry = captured.view!.library.items.find((item) => item.id === "scarf")!;
    let arrive = (): void => undefined;
    entry.file = { ...entry.file, blob: () => new Promise((resolve) => (arrive = () => resolve(new Blob([hat as BlobPart])))) };
    const read = vi.spyOn(avatar, "loadItemScene");
    const wearing = browser.toggleItem("scarf", true);
    await browser.toggleItem("scarf", false);
    arrive();
    await wearing;
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    ["character", (rig: Rig) => loadCharacter(rig)],
    ["folder", (rig: Rig) => rig.browser.readFiles([])],
  ])("is not worn when it comes after the %s was changed", async (_case, change) => {
    const rig = await opened();
    await rig.browser.readFiles(folder);
    const reading = heldReading(rig.avatar);
    const wearing = rig.browser.toggleItem("scarf", true);
    await settled();
    await change(rig);
    reading[0]!.finish();
    await wearing;
    expect(rig.avatar.attachedItemIds()).toEqual([]);
  });

  it("is loaded anew for another character", async () => {
    const rig = await opened();
    await rig.browser.readFiles(folder);
    const reading = heldReading(rig.avatar);
    const old = rig.browser.toggleItem("scarf", true);
    await settled();
    Reflect.deleteProperty(rig.avatar, "loadItemScene");
    await loadCharacter(rig);
    expect([...captured.view!.itemIds]).toEqual([]);
    await rig.browser.toggleItem("scarf", true);
    expect(rig.avatar.attachedItemIds()).toEqual(["scarf"]);
    reading[0]!.finish();
    await old;
    expect(rig.avatar.attachedItemIds()).toEqual(["scarf"]);
  });
});

describe("another connection", () => {
  it("does not get an item of the old server that was still being read", async () => {
    const rig = await opened();
    const reading = heldReading(rig.avatar);
    const attach = vi.spyOn(rig.avatar, "attachItem");
    const discard = vi.spyOn(rig.avatar, "discardItemScene");
    const old = rig.browser.toggleItem("crown", true);
    await settled();
    rig.state.server = AWAY;
    rig.browser.connectionChanged();
    await settled();
    const fresh = rig.browser.toggleItem("crown", true);
    await settled();
    reading[0]!.finish();
    await old;
    expect(attach).not.toHaveBeenCalled();
    expect(discard).toHaveBeenCalledWith(reading[0]!.scene);
    reading[1]!.finish();
    await fresh;
    expect(attach.mock.calls.map(([id, scene]) => [id, scene === reading[1]!.scene])).toEqual([["crown", true]]);
  });

  it("takes back an item that was wanted of the old server and still being read", async () => {
    const rig = await opened();
    const reading = heldReading(rig.avatar);
    const old = rig.browser.toggleItem("crown", true);
    await settled();
    rig.state.server = null;
    rig.browser.connectionChanged();
    reading[0]!.finish();
    await old;
    expect(rig.avatar.attachedItemIds()).toEqual([]);
  });

  it("does not get an animation of the old server that comes late", async () => {
    const rig = await opened();
    const { avatar } = rig;
    const checked = avatar as unknown as { loadCheckedBlob(blob: Blob): Promise<unknown> };
    const parse = checked.loadCheckedBlob;
    let release = (): void => undefined;
    checked.loadCheckedBlob = async (blob) => {
      await new Promise<void>((resolve) => (release = resolve));
      return parse(blob);
    };
    const play = vi.spyOn(avatar, "playUserClip");
    const playing = rig.browser.playAnimation("spin");
    await settled();
    rig.state.server = null;
    rig.browser.connectionChanged();
    release();
    await playing;
    expect([avatar.hasUserClip("spin"), play.mock.calls]).toEqual([false, []]);
  });

  it("plays its own animation at the first Play while the old server's with the same id is still being read", async () => {
    const rig = await opened();
    const old = heldBack(wave);
    const { avatar } = rig;
    const load = avatar.loadUserClip.bind(avatar);
    const read: string[] = [];
    vi.spyOn(avatar, "loadUserClip").mockImplementation(async (id, blob, isStillWanted) => {
      const host = read.length === 0 ? "home" : "away";
      read.push(host);
      if (host === "home") await old.answer(new AbortController().signal);
      return load(id, blob, isStillWanted);
    });
    const play = vi.spyOn(avatar, "playUserClip");
    const first = rig.browser.playAnimation("spin");
    await settled();
    rig.state.server = AWAY;
    rig.browser.connectionChanged();
    await settled();
    expect(captured.view!.loadingAnimationIds.has("spin")).toBe(false);
    await rig.browser.playAnimation("spin");
    expect(play.mock.results.map(({ value }) => value)).toEqual([true]);
    const playing = avatar["userClips"].get("spin");
    old.release();
    await first;
    expect([read, play.mock.calls.length, avatar["userClips"].get("spin") === playing]).toEqual([["home", "away"], 1, true]);
    expect(urls().filter((url) => url.endsWith("/spin"))).toEqual([`https://home.test${LIST}/spin`, `https://away.test${LIST}/spin`]);
  });

  it("is not asked for the old server's list when the old one was only found after the change", async () => {
    const rig = makeRig();
    let found = (_server: RoomConfig): void => undefined;
    Object.assign(rig.state, { server: new Promise<RoomConfig>((resolve) => (found = resolve)) });
    rig.elements.toggle.click();
    rig.state.server = null;
    rig.browser.connectionChanged();
    found(HOME);
    await settled();
    expect([calls, itemIds()]).toEqual([[], []]);
  });

  it("stops the question for the old server's list", async () => {
    const held = heldBack(hat);
    answers[LIST] = held.answer;
    const rig = await opened();
    expect(held.stopped()).toBe(false);
    rig.state.server = null;
    rig.browser.connectionChanged();
    expect(held.stopped()).toBe(true);
  });

  it("takes the old server's things off, and sends each key only to its own server", async () => {
    const rig = await opened();
    await rig.browser.readFiles(folder);
    await rig.browser.toggleItem("scarf", true);
    await rig.browser.toggleItem("crown", true);
    await rig.browser.playAnimation("spin");
    rig.state.server = AWAY;
    rig.browser.connectionChanged();
    expect(rig.avatar.attachedItemIds()).toEqual(["scarf"]);
    expect(rig.avatar.hasUserClip("spin")).toBe(false);
    await settled();
    await rig.browser.toggleItem("crown", true);
    const pairs = calls.map(({ url, key }) => `${new URL(url).host} ${key}`);
    expect(new Set(pairs)).toEqual(new Set(["home.test Bearer home-key", "away.test Bearer away-key"]));
    expect(urls().slice(-2)).toEqual([`https://away.test${LIST}`, `https://away.test${LIST}/crown`]);
  });

  it("drops an answer of the old server that comes late", async () => {
    const rig = makeRig();
    rig.state.server = HOME;
    await loadCharacter(rig);
    let release = (): void => undefined;
    answers[LIST] = () => new Promise((resolve) => (release = () => resolve(Response.json(LISTING))));
    rig.elements.toggle.click();
    await settled();
    rig.state.server = null;
    rig.browser.connectionChanged();
    release();
    await settled();
    expect(itemIds()).toEqual([]);
    expect(rig.elements.served.textContent).toBe("");
  });
});

describe("plain sentences", () => {
  it.each([
    ["an older server", () => new Response("", { status: 404 }), "This server does not offer items and animations. A newer version of Arty does."],
    ["a refused key", () => new Response("", { status: 401 }), "The server did not accept the key for its items and animations."],
    ["a server in trouble", () => new Response("", { status: 500 }), "The server could not list its items and animations: it answered HTTP 500. Open this panel again to retry."],
    ["a lost connection", () => Promise.reject(new TypeError("Failed to fetch")), "The connection to the server was lost, so its items and animations are not listed. Open this panel again to retry."],
    ["a list that is too long", () => new Response(" ".repeat(1024 * 1024 + 1)), "The server's list of items and animations is larger than 1 MB, so it was not read. Open this panel again to retry."],
    ["an empty server", () => Response.json({ addons: [] }), "The server offers no items or animations."],
  ])("tell of %s", async (_case, answer, sentence) => {
    answers[LIST] = answer;
    const { elements } = await opened();
    expect(elements.served.textContent).toBe(sentence);
    expect(itemIds()).toEqual([]);
  });

  it("tell of a missing file and of a connection lost while loading", async () => {
    const { browser, elements } = await opened();
    answers[`${LIST}/crown`] = () => new Response("", { status: 404 });
    await browser.toggleItem("crown", true);
    expect(elements.status.textContent).toBe("Could not attach Crown: The server no longer has this file.");
    answers[`${LIST}/spin`] = () => Promise.reject(new TypeError("Failed to fetch"));
    await browser.playAnimation("spin");
    expect(elements.status.textContent).toBe("Could not play Spin: The connection to the server was lost.");
  });

  it("go away when the panel is opened again and the server answers", async () => {
    answers[LIST] = () => Promise.reject(new TypeError("Failed to fetch"));
    const { elements } = await opened();
    answers[LIST] = () => Response.json(LISTING);
    elements.toggle.click();
    elements.toggle.click();
    await settled();
    expect(elements.served.textContent).toBe("On the server: 1 item, 1 animation.");
  });
});
