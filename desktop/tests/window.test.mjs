import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_SIZE, MIN_SIZE, placeWindow } from "../src/place.mjs";
import { lockedOptions } from "../src/windowoptions.mjs";

const FIRST = { x: 0, y: 0, width: 1920, height: 1040 };
const LEFT = { x: -1280, y: 100, width: 1280, height: 984 };
const SAVED = { x: 200, y: 120, width: 900, height: 700 };

test("a saved place on a present screen is used again", () => {
  assert.deepEqual(placeWindow(SAVED, [FIRST]), SAVED);
  const onLeft = { ...SAVED, x: -1000 };
  assert.deepEqual(placeWindow(onLeft, [FIRST, LEFT]), onLeft);
});

test("a place on a missing screen falls back to the default", () => {
  assert.deepEqual(placeWindow({ ...SAVED, x: -1000 }, [FIRST]), { ...DEFAULT_SIZE });
  assert.deepEqual(placeWindow({ ...SAVED, y: -40 }, [FIRST]), { ...DEFAULT_SIZE });
  assert.deepEqual(placeWindow({ ...SAVED, y: 1030 }, [FIRST]), { ...DEFAULT_SIZE });
  assert.deepEqual(placeWindow({ ...SAVED, x: 1900 }, [FIRST]), { ...DEFAULT_SIZE });
  assert.deepEqual(placeWindow(SAVED, []), { ...DEFAULT_SIZE });
});

test("damaged values fall back to the default", () => {
  for (const bad of [null, undefined, "x", {}, { ...SAVED, x: "1" }, { ...SAVED, width: 0 }, { ...SAVED, height: -5 }, { ...SAVED, y: 1.5 }, { ...SAVED, width: 1e300 }]) {
    assert.deepEqual(placeWindow(bad, [FIRST]), { ...DEFAULT_SIZE });
  }
});

test("the size fits the screen and stays usable", () => {
  assert.deepEqual(placeWindow({ x: 0, y: 0, width: 5000, height: 5000 }, [FIRST]), FIRST);
  assert.deepEqual(placeWindow({ x: 0, y: 0, width: 150, height: 50 }, [FIRST]), { x: 0, y: 0, ...MIN_SIZE });
});

test("no look can loosen the page's locks", () => {
  const options = lockedOptions({ width: 10, transparent: true, show: true, webPreferences: { nodeIntegration: true, sandbox: false, webviewTag: true, navigateOnDragDrop: true } }, "preload.cjs");
  assert.equal(options.transparent, true);
  assert.equal(options.show, false);
  const { contextIsolation, sandbox, nodeIntegration, nodeIntegrationInWorker, nodeIntegrationInSubFrames, webSecurity, allowRunningInsecureContent, webviewTag, navigateOnDragDrop, preload } = options.webPreferences;
  assert.deepEqual(
    { contextIsolation, sandbox, nodeIntegration, nodeIntegrationInWorker, nodeIntegrationInSubFrames, webSecurity, allowRunningInsecureContent, webviewTag, navigateOnDragDrop, preload },
    { contextIsolation: true, sandbox: true, nodeIntegration: false, nodeIntegrationInWorker: false, nodeIntegrationInSubFrames: false, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, navigateOnDragDrop: false, preload: "preload.cjs" },
  );
});

test("a window has the common session unless it is given its own", () => {
  assert.equal("partition" in lockedOptions({}, "preload.cjs").webPreferences, false);
  assert.equal(lockedOptions({}, "preload.cjs", "pet").webPreferences.partition, "pet");
});
