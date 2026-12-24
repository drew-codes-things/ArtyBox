import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { createX11Look, LOOK_EVERY_MS, watchFullScreen, windowsFullScreen, windowsQuestion, x11FillsScreen, x11WindowIds } from "../src/fullscreen.mjs";

const FILLS = "_NET_WM_STATE(ATOM) = _NET_WM_STATE_FULLSCREEN\n";
const PLAIN = "_NET_WM_STATE(ATOM) = _NET_WM_STATE_FOCUSED\n";

function fakeX11({ list = "", active = "0x0", states = {} }) {
  const desktop = { list, active, states, asked: [] };
  desktop.run = async (_program, given) => {
    desktop.asked.push(given.join(" "));
    if (given[0] === "-id") {
      if (desktop.states[given[1]] === undefined) throw new Error("no such window");
      return { stdout: desktop.states[given[1]] };
    }
    return { stdout: `${given[1]}(WINDOW): window id # ${given[1] === "_NET_CLIENT_LIST" ? desktop.list : desktop.active}\n` };
  };
  return desktop;
}

test("Windows says which programs fill the screen, and any other answer is unknown", () => {
  for (const state of [2, 3, 4]) assert.equal(windowsFullScreen(`0 ${state}\r`), "yes");
  for (const state of [1, 5, 6, 7]) assert.equal(windowsFullScreen(`0 ${state}`), "no");
  for (const odd of ["", "-2147467259 0", "error", "0 2 3"]) assert.equal(windowsFullScreen(odd), "unknown");
});

test("the Windows question ends with the app that asked it", () => {
  assert.match(windowsQuestion(4321), /while \(Get-Process -Id 4321 /);
});

test("window numbers are read once each, without the empty one", () => {
  assert.deepEqual(x11WindowIds("_NET_CLIENT_LIST(WINDOW): window id # 0x3a00007, 0x0, 0x1c00003, 0x3a00007"), ["0x3a00007", "0x1c00003"]);
  assert.deepEqual(x11WindowIds("_NET_ACTIVE_WINDOW:  not found."), []);
});

test("a hidden full-screen window fills nothing", () => {
  assert.equal(x11FillsScreen(FILLS), true);
  assert.equal(x11FillsScreen(PLAIN), false);
  assert.equal(x11FillsScreen("_NET_WM_STATE(ATOM) = _NET_WM_STATE_FULLSCREEN, _NET_WM_STATE_HIDDEN"), false);
});

test("a full-screen window is remembered while another window is in use", async () => {
  const desktop = fakeX11({ list: "0x1, 0x2", states: { "0x1": PLAIN, "0x2": FILLS, "0x3": FILLS } });
  const look = createX11Look(desktop.run);
  assert.equal(await look(), "yes");
  desktop.active = "0x1";
  assert.equal(await look(), "yes");
  desktop.states["0x2"] = PLAIN;
  assert.equal(await look(), "no");
  desktop.active = "0x3";
  assert.equal(await look(), "yes");
  delete desktop.states["0x3"];
  assert.equal(await look(), "no");
});

test("without the X11 tool the answer is unknown", async () => {
  assert.equal(await createX11Look(async () => Promise.reject(new Error("ENOENT")))(), "unknown");
});

test("X11 is looked at again and again until the watch stops", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const desktop = fakeX11({ active: "0x1", states: { "0x1": PLAIN } });
  const changes = [];
  const watch = watchFullScreen({ platform: "linux", windowSystem: "x11", onChange: () => changes.push(watch.state()), run: desktop.run });
  await watch.known;
  assert.deepEqual(changes, ["no"]);
  desktop.states["0x1"] = FILLS;
  context.mock.timers.tick(LOOK_EVERY_MS);
  await settle();
  assert.deepEqual(changes, ["no", "yes"]);
  watch.stop();
  const { length } = desktop.asked;
  context.mock.timers.tick(LOOK_EVERY_MS * 3);
  await settle();
  assert.equal(desktop.asked.length, length);
});

test("Windows is heard line by line, and a lost helper makes the answer unknown", async () => {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), kills: 0, kill: () => (child.kills += 1) });
  const started = [];
  const changes = [];
  const start = (program, given, options) => {
    started.push({ program, given, options });
    return child;
  };
  const watch = watchFullScreen({ platform: "win32", onChange: () => changes.push(watch.state()), start });
  child.stdout.write("0 5\r\n0 3\r\n");
  await watch.known;
  await settle();
  assert.deepEqual(changes, ["no", "yes"]);
  assert.match(started[0].program, /WindowsPowerShell.v1\.0.powershell\.exe$/);
  assert.equal(started[0].options.windowsHide, true);
  child.emit("exit");
  assert.equal(watch.state(), "unknown");
  watch.stop();
  assert.equal(child.kills, 1);
});

test("a Mac keeps full-screen programs apart, and Wayland tells nothing", async () => {
  const stateOn = (platform, windowSystem) => watchFullScreen({ platform, windowSystem, onChange: () => undefined, start: assert.fail, run: assert.fail }).state();
  assert.equal(stateOn("darwin"), "no");
  assert.equal(stateOn("linux", "wayland"), "unknown");
});

test("an X11 answer that comes after the end of the watch starts no new look", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const answer = Promise.withResolvers();
  let looks = 0;
  const run = () => ((looks += 1), answer.promise);
  const watch = watchFullScreen({ platform: "linux", windowSystem: "x11", onChange: assert.fail, run });
  watch.stop();
  answer.resolve({ stdout: "" });
  await settle();
  context.mock.timers.tick(LOOK_EVERY_MS * 3);
  await settle();
  assert.deepEqual([looks, watch.state()], [1, "unknown"]);
});

function windowsWatch() {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), kill: () => undefined });
  const changes = [];
  const watch = watchFullScreen({ platform: "win32", onChange: () => changes.push(watch.state()), start: () => child });
  return { child, changes, watch };
}

test("a Windows helper that cannot start makes the answer unknown instead of ending the app", async () => {
  const { child, changes, watch } = windowsWatch();
  child.stdout.write("0 5\r\n");
  await watch.known;
  child.emit("error", new Error("ENOENT"));
  assert.deepEqual([changes, watch.state()], [["no", "unknown"], "unknown"]);
});

test("what the Windows helper says after the end of the watch changes nothing", async () => {
  const { child, changes, watch } = windowsWatch();
  child.stdout.write("0 5\r\n");
  await watch.known;
  watch.stop();
  child.emit("exit");
  assert.deepEqual([changes, watch.state()], [["no"], "no"]);
});
