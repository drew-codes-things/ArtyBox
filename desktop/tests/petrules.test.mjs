import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clicksPassThrough,
  FADE_START_PIXELS,
  FADED_OPACITY,
  FULL_SCREEN_LIMIT,
  NAP_AFTER_SECONDS,
  parsePetSwitches,
  petActivity,
  petLimits,
  petOpacity,
  petSupport,
  petWindowState,
  sessionWindowSystem,
  unavailableHabits,
  WAYLAND_LIMITS,
} from "../src/petrules.mjs";

const OFF = { isOpen: false, walks: false, naps: false, letsClicksThrough: false, fades: false };
const FREE = petSupport({ platform: "win32" });
const WAYLAND = petSupport({ platform: "linux", windowSystem: "wayland" });
const BOUNDS = { x: 100, y: 100, width: 280, height: 420 };
const LIGHT = { x: 350, y: 110, width: 20, height: 20 };

const opened = (changes = {}) => ({ switches: { ...OFF, isOpen: true }, isHidden: false, fullScreen: "no", support: FREE, ...changes });
const living = (switches, changes = {}) => ({
  switches: { ...OFF, ...switches },
  support: FREE,
  reducedMotion: false,
  isTalking: false,
  idleSeconds: 0,
  secondsSinceSpokenTo: Infinity,
  ...changes,
});

test("the pet and each of its habits are off until switched on", () => {
  for (const nothing of [undefined, null, "yes", {}, { isOpen: "true", walks: 1 }]) assert.deepEqual(parsePetSwitches(nothing), OFF);
  for (const name of Object.keys(OFF)) assert.deepEqual(parsePetSwitches({ [name]: true, other: true }), { ...OFF, [name]: true });
});

test("a closed pet is not shown and an open one stays on top", () => {
  assert.deepEqual(petWindowState(opened({ switches: OFF })), { isShown: false, isOnTop: false, draws: false });
  assert.deepEqual(petWindowState(opened()), { isShown: true, isOnTop: true, draws: true });
});

test("a hidden pet does not draw", () => {
  assert.deepEqual(petWindowState(opened({ isHidden: true })), { isShown: false, isOnTop: false, draws: false });
});

test("the pet leaves while a program fills the screen", () => {
  assert.deepEqual(petWindowState(opened({ fullScreen: "yes" })), { isShown: false, isOnTop: false, draws: false });
});

test("the pet does not stay on top when a full screen cannot be ruled out", () => {
  assert.deepEqual(petWindowState(opened({ fullScreen: "unknown" })), { isShown: true, isOnTop: false, draws: true });
});

test("the pet walks only when asked to and only with motion allowed", () => {
  assert.equal(petActivity(living({})), "stand");
  assert.equal(petActivity(living({ walks: true })), "walk");
  assert.equal(petActivity(living({ walks: true }, { reducedMotion: true })), "stand");
});

test("the pet naps once the computer has been left alone", () => {
  assert.equal(petActivity(living({ naps: true }, { idleSeconds: NAP_AFTER_SECONDS - 1 })), "stand");
  assert.equal(petActivity(living({ naps: true, walks: true }, { idleSeconds: NAP_AFTER_SECONDS })), "nap");
  assert.equal(petActivity(living({}, { idleSeconds: NAP_AFTER_SECONDS })), "stand");
});

test("speaking to the pet wakes it although nobody touched the computer", () => {
  assert.equal(petActivity(living({ naps: true }, { idleSeconds: 9000, secondsSinceSpokenTo: 1 })), "stand");
});

test("the pet stands still while talking", () => {
  assert.equal(petActivity(living({ naps: true, walks: true }, { idleSeconds: 9000, isTalking: true })), "stand");
  assert.equal(petActivity(living({ walks: true }, { isTalking: true })), "stand");
});

test("the pet fades step by step as the mouse comes near", () => {
  const look = (x, fades = true) => petOpacity({ switches: { ...OFF, fades }, support: FREE, bounds: BOUNDS, mouse: { x, y: 200 } });
  assert.equal(look(100 - FADE_START_PIXELS), 1);
  assert.equal(look(100 - FADE_START_PIXELS / 2), (1 + FADED_OPACITY) / 2);
  assert.equal(look(200), FADED_OPACITY);
  assert.equal(look(200, false), 1);
});

test("clicks go through the pet but never through its status light", () => {
  const passes = (mouse, letsClicksThrough = true) => clicksPassThrough({ switches: { ...OFF, letsClicksThrough }, support: FREE, solid: [LIGHT], mouse });
  assert.equal(passes({ x: 200, y: 300 }), true);
  assert.equal(passes({ x: 355, y: 115 }), false);
  assert.equal(passes({ x: 200, y: 300 }, false), false);
});

test("Wayland switches off what the pet cannot do there and says so", () => {
  const all = parsePetSwitches({ isOpen: true, walks: true, letsClicksThrough: true, fades: true });
  const mouse = { x: 200, y: 300 };
  assert.deepEqual(WAYLAND.limits, WAYLAND_LIMITS);
  assert.equal(petWindowState(opened({ support: WAYLAND })).isOnTop, false);
  assert.equal(petActivity(living(all, { support: WAYLAND })), "stand");
  assert.equal(petOpacity({ switches: all, support: WAYLAND, bounds: BOUNDS, mouse }), 1);
  assert.equal(clicksPassThrough({ switches: all, support: WAYLAND, solid: [LIGHT], mouse }), false);
});

test("an unnamed Linux window system is treated like Wayland and X11 is not", () => {
  assert.deepEqual(petSupport({ platform: "linux" }), WAYLAND);
  assert.deepEqual(petSupport({ platform: "linux", windowSystem: "x11" }), FREE);
});

test("every solid part keeps its clicks, and none pass before the page has named them", () => {
  const passes = (solid, mouse) => clicksPassThrough({ switches: { ...OFF, letsClicksThrough: true }, support: FREE, solid, mouse });
  const panel = { x: 120, y: 140, width: 200, height: 100 };
  assert.equal(passes([LIGHT, panel], { x: 200, y: 200 }), false);
  assert.equal(passes([LIGHT, panel], { x: 200, y: 400 }), true);
  assert.equal(passes([], { x: 200, y: 400 }), false);
});

test("only a plain X11 session counts as X11", () => {
  assert.equal(sessionWindowSystem({ XDG_SESSION_TYPE: "x11" }), "x11");
  assert.equal(sessionWindowSystem({ XDG_SESSION_TYPE: "x11", WAYLAND_DISPLAY: "wayland-0" }), "wayland");
  assert.equal(sessionWindowSystem({ XDG_SESSION_TYPE: "wayland" }), "wayland");
  assert.equal(sessionWindowSystem({}), "wayland");
});

test("a computer that hides full-screen programs is named as a limit once", () => {
  assert.deepEqual(petLimits(FREE, "no"), []);
  assert.deepEqual(petLimits(FREE, "unknown"), [FULL_SCREEN_LIMIT]);
  assert.deepEqual(petLimits(WAYLAND, "unknown"), WAYLAND_LIMITS);
});

test("the habits Wayland rules out are named", () => {
  assert.deepEqual(unavailableHabits(FREE), []);
  assert.deepEqual(unavailableHabits(WAYLAND), ["walks", "letsClicksThrough", "fades"]);
});

test("Wayland's limits name the taskbar entry that cannot be avoided there", () => {
  assert.equal(WAYLAND_LIMITS.filter((limit) => /taskbar like any other window/.test(limit)).length, 1);
});
