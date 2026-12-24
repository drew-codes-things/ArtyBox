import assert from "node:assert/strict";
import { test } from "node:test";
import { mainAreaFirst, PET_MAX_SIZE, PET_MIN_SIZE, PET_SIZE, PET_SIZES, petArea, petSizeName, placePet, resizePet } from "../src/petplace.mjs";

const MAIN = { x: 0, y: 0, width: 1920, height: 1040 };
const LEFT = { x: -1280, y: 100, width: 1280, height: 984 };
const SAVED = { x: 200, y: 120, width: 300, height: 450 };
const HOME = { x: 1920 - PET_SIZE.width, y: 1040 - PET_SIZE.height, ...PET_SIZE };

test("the pet comes back where it was, on any present screen", () => {
  assert.deepEqual(placePet(SAVED, [MAIN]), SAVED);
  assert.deepEqual(placePet({ ...SAVED, x: -1000 }, [MAIN, LEFT]), { ...SAVED, x: -1000 });
});

test("a first start or a damaged place puts the pet in the main screen's lower right corner", () => {
  for (const bad of [null, undefined, "x", {}, { ...SAVED, x: "1" }, { ...SAVED, width: 0 }, { ...SAVED, y: 1.5 }, { ...SAVED, height: 1e300 }]) {
    assert.deepEqual(placePet(bad, [MAIN, LEFT]), HOME);
  }
});

test("a pet on a missing screen comes home with its size", () => {
  assert.deepEqual(placePet({ ...SAVED, x: -1000 }, [MAIN]), { x: 1620, y: 590, width: 300, height: 450 });
});

test("a pet partly off a screen is pulled fully onto it", () => {
  assert.deepEqual(placePet({ ...SAVED, x: -299, y: -40 }, [MAIN]), { ...SAVED, x: 0, y: 0 });
  assert.deepEqual(placePet({ ...SAVED, x: 1900, y: 1000 }, [MAIN]), { ...SAVED, x: 1620, y: 590 });
});

test("the size stays between the limits and never exceeds the screen", () => {
  assert.deepEqual(placePet({ x: 0, y: 0, width: 5000, height: 5000 }, [MAIN]), { x: 0, y: 0, ...PET_MAX_SIZE });
  assert.deepEqual(placePet({ x: 0, y: 0, width: 1, height: 1 }, [MAIN]), { x: 0, y: 0, ...PET_MIN_SIZE });
  const tiny = { x: 0, y: 0, width: 120, height: 200 };
  assert.deepEqual(placePet(SAVED, [tiny]), tiny);
});

test("without any screen only a size is given", () => {
  assert.deepEqual(placePet(SAVED, []), { ...PET_SIZE });
});

test("the pet belongs to the screen that holds most of it", () => {
  assert.equal(petArea({ ...SAVED, x: -100 }, [LEFT, MAIN]), MAIN);
  assert.equal(petArea({ ...SAVED, x: -200 }, [MAIN, LEFT]), LEFT);
  assert.equal(petArea({ ...SAVED, x: 9000 }, [MAIN, LEFT]), null);
});

test("the main screen comes first whatever order the system lists them in", () => {
  const displays = [{ id: 7, workArea: LEFT }, { id: 3, workArea: MAIN }];
  assert.deepEqual(mainAreaFirst(displays[1], displays), [MAIN, LEFT]);
});

test("a new size keeps the pet's feet where they are and stays on the screen", () => {
  const standing = { x: 800, y: 600, ...PET_SIZE };
  assert.deepEqual(resizePet(standing, "small", [MAIN]), { x: 840, y: 720, ...PET_SIZES.small });
  assert.deepEqual(resizePet(HOME, "large", [MAIN]), { x: 1520, y: 440, ...PET_SIZES.large });
});

test("a saved size is shown under the nearest name", () => {
  for (const [name, size] of Object.entries(PET_SIZES)) assert.equal(petSizeName({ x: 0, y: 0, ...size }), name);
  assert.equal(petSizeName({ x: 0, y: 0, width: 640, height: 960 }), "large");
  assert.equal(petSizeName(null), "normal");
});
