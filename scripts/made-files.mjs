import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ACCESSORIES, accessoryFile, buildAccessoryGlb } from "./accessories.mjs";
import { buildWaveVrma } from "./make-example-addons.mjs";
import { buildPlaceholderVrm } from "./make-placeholder-vrm.mjs";
import { FIGURE_FILE, buildTestFigureVrm } from "./make-test-figure.mjs";

const STARTER_ANIMATIONS = join(fileURLToPath(new URL("..", import.meta.url)), "public", "animations");

function starterAnimations() {
  return readdirSync(STARTER_ANIMATIONS)
    .filter((file) => file.endsWith(".vrma"))
    .sort()
    .map((file) => ({ name: `animations/${file}`, bytes: new Uint8Array(readFileSync(join(STARTER_ANIMATIONS, file))) }));
}

export function madeFiles() {
  return [
    { name: "avatars/placeholder.vrm", bytes: buildPlaceholderVrm() },
    { name: FIGURE_FILE, bytes: buildTestFigureVrm(), part: "Jacket" },
    ...ACCESSORIES.map((accessory) => ({ name: accessoryFile(accessory), bytes: buildAccessoryGlb(accessory.id), attach: accessory.attach })),
    { name: "Animations/wave.vrma", bytes: buildWaveVrma() },
    ...starterAnimations(),
  ];
}
