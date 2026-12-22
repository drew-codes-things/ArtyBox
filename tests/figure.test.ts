import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { measureFigure } from "../src/figure";
import { installProgressEvent, placeholderVrm } from "./helpers/addon-rig";
import { Avatar } from "../src/avatar";

installProgressEvent();
vi.stubGlobal("self", globalThis);
vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1, close: () => {} }));

async function loaded(bytes: Uint8Array): Promise<Avatar> {
  const avatar = new Avatar({ reducedMotion: false });
  const internals = avatar as unknown as { loadCheckedBlob(blob: Blob): Promise<unknown>; loader: { parseAsync(data: ArrayBuffer, path: string): Promise<unknown> } };
  internals.loadCheckedBlob = async (blob) => internals.loader.parseAsync(await blob.arrayBuffer(), "");
  await avatar.loadFromFile(new File([bytes.slice()], "figure.vrm"));
  return avatar;
}

describe("measuring a loaded character", () => {
  it("finds feet, hips, head and crown in order with a sensible head width", async () => {
    const avatar = await loaded(await placeholderVrm());
    const figure = measureFigure(avatar.vrm!);
    expect(figure.footY).toBeLessThan(figure.hipsY);
    expect(figure.hipsY).toBeLessThan(figure.headY);
    expect(figure.headY).toBeLessThan(figure.topY);
    expect(figure.bodyHeight).toBeCloseTo(avatar.bodyHeight(), 5);
    expect(figure.headHalfWidth).toBeGreaterThan(0.05);
    expect(figure.headHalfWidth).toBeLessThanOrEqual(0.6);
  });

  it("measures the arm spread the same in the middle of a turn", async () => {
    const avatar = await loaded(new Uint8Array(readFileSync(join(import.meta.dirname, "..", "public", "avatars", "default.vrm"))));
    const spread = (): number => (avatar as unknown as { armSpread: number }).armSpread;
    const straight = spread();
    avatar.root.rotation.y = -Math.PI / 3;
    avatar.root.position.set(0.45, 0, -0.6);
    avatar.applyVisibilityRules(null);
    expect(spread()).toBeCloseTo(straight, 9);
    expect(avatar.root.rotation.y).toBeCloseTo(-Math.PI / 3, 9);
    expect(avatar.root.position.toArray()).toEqual([0.45, 0, -0.6]);
  });

  it("measures the bundled default character", async () => {
    const avatar = await loaded(new Uint8Array(readFileSync(join(import.meta.dirname, "..", "public", "avatars", "default.vrm"))));
    const figure = measureFigure(avatar.vrm!);
    expect(figure.headHalfWidth).toBeLessThan(0.35);
    expect(figure.topY).toBeGreaterThan(figure.headY);
  });
});
