import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, mock, test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { CHAT_MOVE_WAIT_MS, RECALL_WAIT_MS } from "../src/chatmove.mjs";
import { NAP_AFTER_SECONDS, parsePetSwitches, petSupport } from "../src/petrules.mjs";
import { MOVE_SETTLES_MS, NAP_TICK_MS, PET_LOOK, PetWindow, TICK_MS } from "../src/petwindow.mjs";
import { madeUpChat } from "./helpers/petpage.mjs";

const AREA = { x: 0, y: 0, width: 1920, height: 1040 };
const PLACE = { x: 600, y: 620, width: 280, height: 420 };
const FAR = { x: 1900, y: 10 };
const LIGHT = { x: 240, y: 10, width: 30, height: 30 };
const QUIET = { isTalking: false, isMotionReduced: false, isDraftSent: false, solid: [LIGHT] };

beforeEach(() => mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] }));
afterEach(() => mock.timers.reset());

class FakeWindow extends EventEmitter {
  visible = false;
  minimized = false;
  bounds = { ...PLACE };
  calls = [];
  webContents = { looks: [], send: (_channel, look) => this.webContents.looks.push(look) };
  isVisible = () => this.visible;
  isMinimized = () => this.minimized;
  isDestroyed = () => this.destroyed === true;
  getBounds = () => ({ ...this.bounds });
  setBounds = (bounds) => {
    this.calls.push("setBounds");
    this.bounds = { ...bounds };
  };
  setAlwaysOnTop = (isOnTop) => (this.isOnTop = isOnTop);
  setIgnoreMouseEvents = (isIgnored) => (this.ignoresMouse = isIgnored);
  showInactive() {
    this.visible = true;
    this.emit("show");
  }
  hide() {
    this.visible = false;
    this.emit("hide");
  }
  destroy() {
    this.destroyed = true;
    this.emit("closed");
  }
}

function rig({ habits = {}, support = petSupport({ platform: "win32" }), page = {}, mayShow = true } = {}) {
  const window = new FakeWindow();
  const state = { fullScreen: "no", mouse: FAR, idle: 0, saved: [], changes: 0, stops: 0, switches: { ...parsePetSwitches({ isOpen: true }), ...habits }, given: [], events: [] };
  const pet = new PetWindow({
    window,
    page: {
      handOver: async () => (state.events.push(`given back while ${window.visible ? "shown" : "hidden"}`), madeUpChat()),
      receive: async (chat) => void state.given.push(chat),
      given: () => null,
      take: async () => madeUpChat(),
      ...page,
    },
    support,
    fullScreen: { state: () => state.fullScreen, stop: () => (state.stops += 1) },
    switches: () => state.switches,
    savePlace: (place) => state.saved.push(place),
    place: { ...PLACE },
    areas: () => [AREA],
    senses: { mouse: () => state.mouse, idleSeconds: () => state.idle },
    mayShow,
    onChange: () => (state.changes += 1),
  });
  pet.hear(QUIET);
  const pass = (ms) => {
    for (let passed = 0; passed < ms; passed += TICK_MS) mock.timers.tick(TICK_MS);
  };
  const look = () => window.webContents.looks.at(-1);
  return { pet, window, state, pass, look };
}

async function opened(options) {
  const all = rig(options);
  await all.pet.receive(madeUpChat());
  await all.pet.follow();
  return all;
}

test("the pet shows itself before it gets the chat, so that it may listen", async () => {
  let wasShown = false;
  const all = rig({ page: { receive: async () => void (wasShown = all.pet.isShown()) } });
  await all.pet.receive(madeUpChat());
  assert.equal(wasShown, true);
});

test("the pet stays on top only while no program can fill the screen", async () => {
  const { pet, window, state } = await opened();
  assert.equal(window.isOnTop, true);
  state.fullScreen = "unknown";
  await pet.follow();
  assert.deepEqual([window.isOnTop, window.visible], [false, true]);
});

test("a full-screen program hides the pet, ends its listening and its work, and brings it back later", async () => {
  const { pet, window, state, pass } = await opened();
  state.fullScreen = "yes";
  assert.deepEqual(await pet.follow(), madeUpChat());
  assert.deepEqual([window.visible, state.events], [false, ["given back while shown"]]);
  const { length } = window.webContents.looks;
  state.idle = 9000;
  state.switches.naps = true;
  pass(60_000);
  assert.equal(window.webContents.looks.length, length);
  state.fullScreen = "no";
  assert.equal(await pet.follow(), null);
  assert.equal(window.visible, true);
  assert.deepEqual(state.given, [madeUpChat(), madeUpChat()]);
});

test("a page that is slow to answer does not keep the pet over a full-screen program", async () => {
  const slow = Promise.withResolvers();
  const { pet, window, state, pass } = await opened({ page: { handOver: () => slow.promise } });
  state.fullScreen = "yes";
  const resting = pet.follow();
  await settle();
  assert.equal(window.visible, true);
  pass(300);
  await settle();
  assert.equal(window.visible, false);
  slow.resolve(madeUpChat());
  await resting;
});

test("a pet opened while a program fills the screen waits with the chat, and gives it back unopened", async () => {
  const { pet, window, state } = rig();
  state.fullScreen = "yes";
  await pet.receive(madeUpChat());
  await pet.follow();
  assert.deepEqual([window.visible, state.given, state.events], [false, [], []]);
  assert.deepEqual(await pet.handOver(), madeUpChat());
  assert.deepEqual(state.events, []);
});

test("a pet that wakes without its microphone keeps the chat", async () => {
  const given = [];
  const { pet, state } = await opened({
    page: {
      receive: async (chat) => {
        given.push(chat.listens);
        if (given.length > 1 && chat.listens) throw new Error("busy");
      },
    },
  });
  state.fullScreen = "yes";
  await pet.follow();
  state.fullScreen = "no";
  await pet.follow();
  assert.deepEqual(given, [true, true, false]);
});

test("a pet whose microphone fails on waking keeps what was said to it meanwhile", async () => {
  const latest = madeUpChat({ model: "latest", listens: false });
  const given = [];
  for (const [take, expected] of [[async () => latest, latest], [() => new Promise(() => undefined), madeUpChat({ listens: false })]]) {
    given.length = 0;
    const { pet, state } = await opened({
      page: {
        take,
        receive: async (chat) => {
          given.push(chat);
          if (given.length > 1 && chat.listens) throw new Error("busy");
        },
      },
    });
    state.fullScreen = "yes";
    await pet.follow();
    state.fullScreen = "no";
    const waking = pet.follow();
    await settle();
    mock.timers.tick(RECALL_WAIT_MS);
    assert.equal(await waking, null);
    assert.deepEqual(given.at(-1), expected);
  }
});

test("a pet that could not wake at all names the latest words, so they go back", async () => {
  const latest = madeUpChat({ model: "latest", listens: false });
  let isBroken = false;
  const { pet, state } = await opened({
    page: {
      take: async () => latest,
      receive: async () => {
        if (isBroken) throw new Error("busy");
      },
    },
  });
  state.fullScreen = "yes";
  await pet.follow();
  isBroken = true;
  state.fullScreen = "no";
  await assert.rejects(pet.follow(), /busy/);
  assert.deepEqual(pet.given(), latest);
});

test("a pet the system hides rests too, and comes back with the system", async () => {
  const { pet, window, state } = await opened();
  const before = state.changes;
  window.hide();
  assert.equal(state.changes, before + 1);
  assert.deepEqual(await pet.follow(), madeUpChat());
  window.showInactive();
  await pet.follow();
  assert.equal(pet.isShown(), true);
});

test("the pet walks along the taskbar edge and says which way", async () => {
  const { window, pass, look } = await opened({ habits: { walks: true } });
  pass(1000);
  assert.deepEqual(window.bounds, { ...PLACE, x: 640 });
  assert.deepEqual(look(), { activity: "walk", direction: 1, opacity: 1 });
});

test("the pet stands still without the switch, with reduced motion and while talking", async () => {
  for (const [habits, report] of [[{}, {}], [{ walks: true }, { isMotionReduced: true }], [{ walks: true }, { isTalking: true }]]) {
    const { pet, window, pass, look } = await opened({ habits });
    pet.hear({ ...QUIET, ...report });
    pass(1000);
    assert.deepEqual([window.bounds, look().activity], [PLACE, "stand"]);
  }
});

test("a walk stops for a person's hand and goes on from the new place", async () => {
  const { window, state, pass, look } = await opened({ habits: { walks: true } });
  pass(TICK_MS);
  window.bounds = { ...window.bounds, x: 200, y: 300 };
  pass(TICK_MS);
  assert.deepEqual([window.bounds.x, window.bounds.y, look().direction], [200, 300, 0]);
  pass(MOVE_SETTLES_MS - TICK_MS);
  assert.deepEqual([window.bounds.x, window.bounds.y], [200, 300]);
  pass(TICK_MS);
  assert.equal(state.saved.at(-1).x, 200);
  assert.equal(window.bounds.y, PLACE.y);
});

test("a pet pushed off the screen comes back, and its place is kept", async () => {
  const { window, state, pass } = await opened();
  window.bounds = { ...window.bounds, x: 1890, y: -200 };
  pass(TICK_MS);
  assert.equal(window.bounds.x, 1890);
  pass(MOVE_SETTLES_MS);
  assert.deepEqual(window.bounds, { ...PLACE, x: 1640, y: 0 });
  assert.deepEqual(state.saved, [window.bounds]);
});

test("the pet naps when the computer is left alone and wakes when spoken to", async () => {
  const { pet, state, pass, look } = await opened({ habits: { naps: true } });
  state.idle = 9000;
  pass((NAP_AFTER_SECONDS - 1) * 1000);
  assert.equal(look().activity, "stand");
  pass(2000);
  assert.equal(look().activity, "nap");
  pet.hear({ ...QUIET, isTalking: true });
  pass(TICK_MS);
  assert.equal(look().activity, "stand");
  pet.hear(QUIET);
  pass(1000);
  assert.equal(look().activity, "stand");
});

test("a talk longer than the time to a nap does not end in one", async () => {
  const { pet, state, pass, look } = await opened({ habits: { naps: true } });
  state.idle = 9000;
  pet.hear({ ...QUIET, isTalking: true });
  pass((NAP_AFTER_SECONDS + 10) * 1000);
  pet.hear(QUIET);
  pass(1000);
  assert.equal(look().activity, "stand");
});

test("clicks pass through the pet but not through its light, wherever it stands", async () => {
  const { window, state, pass } = await opened({ habits: { letsClicksThrough: true } });
  state.mouse = { x: PLACE.x + 100, y: PLACE.y + 200 };
  pass(TICK_MS);
  assert.equal(window.ignoresMouse, true);
  state.mouse = { x: PLACE.x + LIGHT.x + 5, y: PLACE.y + LIGHT.y + 5 };
  pass(TICK_MS);
  assert.equal(window.ignoresMouse, false);
});

test("the pet fades under the mouse, and a look is sent only when it changes", async () => {
  const { window, state, pass, look } = await opened({ habits: { fades: true } });
  pass(1000);
  const { length } = window.webContents.looks;
  assert.equal(length, 1);
  state.mouse = { x: PLACE.x + 10, y: PLACE.y + 10 };
  pass(TICK_MS);
  assert.equal(look().opacity, 0.25);
  assert.equal(window.webContents.looks.length, length + 1);
});

test("on Wayland the pet is left where the desktop put it", async () => {
  const { window, state, pass, look } = await opened({ habits: { walks: true, fades: true, letsClicksThrough: true }, support: petSupport({ platform: "linux", windowSystem: "wayland" }) });
  window.bounds = { x: 0, y: 0, width: 1, height: 1 };
  state.mouse = { x: PLACE.x + 10, y: PLACE.y + 10 };
  pass(10_000);
  assert.deepEqual([window.calls, window.ignoresMouse, look()], [[], undefined, { activity: "stand", direction: 0, opacity: 1 }]);
});

test("a new size is used at once and kept", async () => {
  const { pet, window, state } = await opened();
  pet.resize("large");
  assert.deepEqual([window.bounds.width, window.bounds.height, window.bounds.y], [400, 600, 440]);
  assert.deepEqual(state.saved, [window.bounds]);
});

test("closing keeps the place and ends every watch", async () => {
  const { pet, state, window, pass } = await opened({ habits: { walks: true } });
  pet.destroy();
  pet.destroy();
  const { length } = window.calls;
  pass(1000);
  assert.deepEqual([state.saved, state.stops, window.calls.length], [[PLACE], 1, length]);
});

test("a page too slow to rest is asked again before the pet gives up", async () => {
  let asked = 0;
  const { pet, state } = await opened({ page: { handOver: () => ((asked += 1) === 1 ? new Promise(() => undefined) : Promise.resolve(madeUpChat({ model: "newest" }))) } });
  state.fullScreen = "yes";
  const resting = pet.follow();
  for (const ms of [300, CHAT_MOVE_WAIT_MS]) {
    await settle();
    mock.timers.tick(ms);
  }
  assert.equal((await resting).model, "newest");
  assert.equal(asked, 2);
});

test("the pet names the chat its page gave, or the one it rests with", async () => {
  const given = madeUpChat({ model: "from the page" });
  const { pet, state } = await opened({ page: { given: () => given } });
  assert.deepEqual(pet.given(), given);
  state.fullScreen = "yes";
  await pet.follow();
  assert.deepEqual(pet.given(), madeUpChat());
});

test("a napping pet looks around less often, and at full pace again once awake", async () => {
  const { pet, window, state, pass, look } = await opened({ habits: { naps: true, walks: true } });
  let looks = 0;
  pet.senses.mouse = () => ((looks += 1), FAR);
  const looksWithin = (ms) => {
    looks = 0;
    pass(ms);
    return looks;
  };
  assert.equal(looksWithin(1000), 1000 / TICK_MS);
  state.idle = 9000;
  pass(NAP_AFTER_SECONDS * 1000);
  assert.equal(look().activity, "nap");
  assert.equal(looksWithin(10 * NAP_TICK_MS), 10);
  state.idle = 0;
  const { x } = window.bounds;
  pass(NAP_TICK_MS);
  assert.equal(look().activity, "walk");
  assert.equal(window.bounds.x, x);
  assert.equal(looksWithin(1000), 1000 / TICK_MS);
});

test("a napping pet wakes at once when spoken to", async () => {
  const { pet, state, pass, look } = await opened({ habits: { naps: true, walks: true } });
  state.idle = 9000;
  pass(NAP_AFTER_SECONDS * 1000 + NAP_TICK_MS);
  assert.equal(look().activity, "nap");
  pet.hear({ ...QUIET, isTalking: true });
  assert.equal(look().activity, "stand");
});

test("a hidden pet stays still when its page speaks up", async () => {
  const { pet, window, state, pass } = await opened({ habits: { naps: true } });
  state.idle = 9000;
  pass(NAP_AFTER_SECONDS * 1000 + NAP_TICK_MS);
  state.fullScreen = "yes";
  await pet.follow();
  const { length } = window.webContents.looks;
  pet.hear({ ...QUIET, isTalking: true });
  pass(1000);
  assert.equal(window.webContents.looks.length, length);
});

test("the pet's window cannot be made to fill the screen, grow or shrink", () => {
  const { fullscreenable, maximizable, minimizable, resizable } = PET_LOOK;
  assert.deepEqual([fullscreenable, maximizable, minimizable, resizable], [false, false, false, false]);
});

test("a pet counts as shown only while its window can be seen", async () => {
  const { pet, window } = await opened();
  assert.equal(pet.isShown(), true);
  window.minimized = true;
  assert.equal(pet.isShown(), false);
  Object.assign(window, { minimized: false, visible: false });
  assert.equal(pet.isShown(), false);
  const unopened = rig();
  unopened.window.visible = true;
  assert.equal(unopened.pet.isShown(), false);
});

test("a place that Wayland makes up is neither believed nor kept", async () => {
  const { pet, window, state, pass } = await opened({ support: petSupport({ platform: "linux", windowSystem: "wayland" }) });
  window.bounds = { ...window.bounds, x: 5, y: 5 };
  pass(MOVE_SETTLES_MS * 2);
  assert.deepEqual(state.saved, []);
  pet.keepPlace();
  assert.deepEqual(state.saved, [PLACE]);
});
