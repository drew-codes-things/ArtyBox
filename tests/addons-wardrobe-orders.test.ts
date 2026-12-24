import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { seededRandom } from "../src/scenes/kit";
import { installProgressEvent, type PanelCapture } from "./helpers/addon-rig";
import { giveRoomOnABusyMachine } from "./helpers/busy-machine";
import { AWAY, HIDES_TORSO, HOME, ITEM_IDS, OUTFIT_ITEMS, loadOtherCharacter, run, settle, shownIn, slowWardrobe, worn, type SlowWardrobe } from "./helpers/slow-wardrobe";

const captured = vi.hoisted((): PanelCapture => ({ view: null, actions: null }));
vi.mock("../src/addons/panel", async (original) => ({
  ...(await original<typeof import("../src/addons/panel")>()),
  renderLibrary: (_container: unknown, view: PanelCapture["view"], actions: PanelCapture["actions"]) => void Object.assign(captured, { view, actions }),
}));

const ORDERS = 1500;
const ORDERS_PER_RIG = 100;
const MOST_STEPS = 14;
const ORDERS_PER_NEW_CHARACTER = 25;
const SERVED_IDS = ["crown", "cape"];
const OUTFIT_IDS = [null, ...Object.keys(OUTFIT_ITEMS)];

giveRoomOnABusyMachine();

interface Wish {
  outfit: string | null;
  items: Set<string>;
}

interface Order {
  rig: SlowWardrobe;
  wish: Wish;
  switched: Set<string>;
  steps: string[];
  wornBefore: string | null;
  pick<Entry>(from: readonly Entry[]): Entry;
  random(): number;
}

type Step = (order: Order) => void | Promise<void>;

function choose({ rig, wish, pick }: Order): void {
  const outfit = pick(OUTFIT_IDS);
  Object.assign(wish, { outfit, items: new Set(outfit ? OUTFIT_ITEMS[outfit] : []) });
  void rig.browser.chooseOutfit(outfit);
}

function tick({ rig, wish, switched, pick }: Order): void {
  const id = pick(ITEM_IDS);
  switched.add(id);
  wish.items.add(id);
  void rig.browser.toggleItem(id, true);
}

function untick({ rig, wish, switched, pick }: Order): void {
  const id = pick(ITEM_IDS);
  switched.add(id);
  wish.items.delete(id);
  void rig.browser.toggleItem(id, false);
}

function letOneArrive({ rig, pick }: Order): void {
  const waiting = rig.held.filter((file) => file.isOpen());
  if (waiting.length > 0) pick(waiting).arrive();
}

const CALM_STEPS: Record<string, Step> = {
  choose,
  tick,
  untick,
  chooseAgain: choose,
  tickAgain: tick,
  arrive: letOneArrive,
  arriveAgain: letOneArrive,
  wait: () => settle(1),
  watch: ({ rig, random }) => run(rig.avatar, random() * 1.5),
  stop: ({ rig }) => rig.avatar.stopMove(),
  speak: ({ rig }) => rig.avatar.setState("speaking"),
  listen: ({ rig }) => rig.avatar.setState("listening"),
  forgetClip: ({ rig }) => rig.avatar.clearUserClips(),
};

const ROUGH_STEPS: Record<string, Step> = {
  ...CALM_STEPS,
  fail: ({ rig, pick }) => {
    if (rig.open().length > 0) pick(rig.open()).fail();
  },
  leave: ({ rig }) => rig.browser.leaveRoom(),
  changeServer: ({ rig, switched, pick }) => {
    for (const id of SERVED_IDS) switched.add(id);
    rig.state.server = pick([HOME, AWAY]);
    rig.browser.connectionChanged();
  },
};

function expectOneDownloadEach({ open }: SlowWardrobe): void {
  const items = open().filter(({ id }) => ITEM_IDS.includes(id)).map(({ id }) => id);
  expect(new Set(items).size).toBe(items.length);
}

function expectWholeOutfit({ rig: { avatar, browser }, switched, wornBefore }: Order): void {
  const outfit = browser.outfitId;
  const [isTorsoShown, attached] = worn(avatar);
  expect(isTorsoShown).toBe(outfit === null || !HIDES_TORSO.includes(outfit));
  const missing = OUTFIT_ITEMS[outfit ?? "notorso"]!.filter((id) => !attached.includes(id) && !switched.has(id));
  if (outfit !== wornBefore) expect(missing).toEqual([]);
}

async function finish({ avatar, browser, held }: SlowWardrobe): Promise<void> {
  for (let isBusy = true; isBusy; isBusy = held.some((file) => file.isOpen()) || browser.nextOutfit !== null || browser.itemLoads.size > 0 || avatar.isChanging) {
    for (const file of held.filter((entry) => entry.isOpen())) file.arrive();
    await settle(3);
    run(avatar, 2.2);
  }
  held.length = 0;
}

function expectSettled({ avatar, browser, elements, scenes }: SlowWardrobe): void {
  const shown = shownIn(captured.view);
  expect(worn(avatar)).toEqual([shown.outfit === null || !HIDES_TORSO.includes(shown.outfit), shown.items]);
  expect(browser.outfitId).toBe(shown.outfit);
  expect(scenes.loaded - scenes.freed).toBe(shown.items.length);
  expect(elements.status.textContent).not.toMatch(/^Loading/);
}

async function play(rig: SlowWardrobe, seed: number, choices: Record<string, Step>): Promise<{ wish: Wish; steps: string[] }> {
  const random = seededRandom(seed);
  const pick = <Entry>(from: readonly Entry[]): Entry => from[Math.floor(random() * from.length)]!;
  const shown = shownIn(captured.view);
  const order: Order = { rig, wish: { outfit: shown.outfit, items: new Set(shown.items) }, switched: new Set(), steps: [], wornBefore: shown.outfit, pick, random };
  const count = 1 + Math.floor(random() * MOST_STEPS);
  for (let step = 0; step < count; step += 1) {
    const name = pick(Object.keys(choices));
    order.steps.push(name);
    await choices[name]!(order);
    if (random() < 0.5) await settle(1);
    expectOneDownloadEach(rig);
    expectWholeOutfit(order);
  }
  return order;
}

beforeAll(() => {
  installProgressEvent();
  vi.stubGlobal("self", globalThis);
});

afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe(`${ORDERS} random orders of ticks, outfits, stops and failures`, () => {
  const rigs = Array.from({ length: ORDERS / ORDERS_PER_RIG }, (_, index) => index * ORDERS_PER_RIG);

  it.each(rigs)("end in what the panel shows, with nothing loading and no item left over, from order %i on", async (first) => {
    const rig = await slowWardrobe();
    for (let seed = first; seed < first + ORDERS_PER_RIG; seed += 1) {
      const isCalm = seed % 2 === 0;
      const { wish, steps } = await play(rig, seed + 1, isCalm ? CALM_STEPS : ROUGH_STEPS);
      const label = `order ${seed}: ${steps.join(", ")}`;
      if (seed % ORDERS_PER_NEW_CHARACTER === ORDERS_PER_NEW_CHARACTER - 1) {
        await loadOtherCharacter(rig);
        await finish(rig);
        expect([rig.avatar.attachedItemIds(), rig.scenes.loaded - rig.scenes.freed], label).toEqual([[], 0]);
        rig.hold(false);
        await rig.browser.useAvatar("pal");
        rig.hold(true);
        continue;
      }
      await finish(rig);
      try {
        expectSettled(rig);
        if (isCalm) expect(shownIn(captured.view)).toEqual({ outfit: wish.outfit, items: [...wish.items].sort() });
      } catch (error) {
        throw new Error(label, { cause: error });
      }
    }
  });
});
