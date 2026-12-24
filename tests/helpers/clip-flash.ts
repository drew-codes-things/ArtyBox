import { readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { STARTER_CLIPS } from "../../src/starterpack";
import { FlashMeter, MAX_FLASHES_PER_SECOND } from "../flash/meter";
import { ClipStage, pointsForGuard } from "./clip-stage";
import type { Colour } from "./fake-frame";
import { RATE, play } from "./flash-play";
import { PUBLIC_DIR, loadAnimation, loadCharacter } from "./motion-rig";

const PACK_DIR = join(PUBLIC_DIR, "animations");
const SCREEN = { width: 320, height: 180 };
const WINDOW = { width: 1920, height: 1080 };
const CELL_PIXELS = 5;
const LARGEST_SAFE_SHARE = 0.25;
const MOST_HELD_FRAMES: Record<string, number> = { "bow.vrma": 2, "dance-step.vrma": 5, "laugh.vrma": 2, "stretch.vrma": 4 };
const SMALLEST_CHANGING_SHARE = 0.9;
const SECONDS_PAST_THE_SEAM = 1;
const NIGHT: Colour = [6, 6, 16];
const LOAD_TIMEOUT_MS = 60_000;
const CLIP_TIMEOUT_MS = 180_000;

const files = readdirSync(PACK_DIR).filter((file) => file.endsWith(".vrma"));
const isLoop = (file: string): boolean => STARTER_CLIPS.some((clip) => clip.playback.loop && clip.file.path.endsWith(`/${file}`));

export function describeFlashesOf(kind: "loops" | "single moves"): void {
  const loops = kind === "loops";

  describe(`the flashes of the ${kind} in the starter pack`, () => {
    let stage: ClipStage;

    beforeAll(async () => {
      stage = new ClipStage(await loadCharacter("default"), "default", SCREEN, NIGHT);
    }, LOAD_TIMEOUT_MS);

    it.each(files.filter((file) => isLoop(file) === loops))(
      "%s flashes at most three times a second in any one place",
      async (file) => {
        const animation = await loadAnimation(join(PACK_DIR, file));
        const pictures = [...stage.play(animation, RATE, loops, loops ? SECONDS_PAST_THE_SEAM : 0)];
        const meter = new FlashMeter(SCREEN.width, SCREEN.height, CELL_PIXELS, RATE);
        for (const picture of pictures) meter.add(picture);
        const changes = pictures.filter((picture, frame) => frame > 0 && Buffer.compare(picture, pictures[frame - 1]!) !== 0).length;
        const { area, share } = meter.report();
        const { held } = play(pictures.map((picture) => pointsForGuard(picture, SCREEN)), () => WINDOW);
        expect(changes / pictures.length, "share of the pictures that differ from the one before").toBeGreaterThan(SMALLEST_CHANGING_SHARE);
        expect(area, "flashes a second by area").toBeLessThanOrEqual(MAX_FLASHES_PER_SECOND);
        expect(share, "share of a view field in squares that flash faster").toBeLessThanOrEqual(LARGEST_SAFE_SHARE);
        expect(held.length, "frames the guard holds back").toBeLessThanOrEqual(MOST_HELD_FRAMES[file] ?? 0);
      },
      CLIP_TIMEOUT_MS,
    );
  });
}
