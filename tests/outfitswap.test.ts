import { describe, expect, it, vi } from "vitest";
import { COVER_EFFECTS, type CoverEffect } from "../src/addons/change";
import { OutfitSwap } from "../src/outfitswap";

const FRAME = 1 / 60;
const FLASHES_ALLOWED_PER_SECOND = 3;

function run(gate: OutfitSwap, seconds: number, each: () => void = () => undefined): void {
  for (let frame = 0; frame < Math.round(seconds / FRAME); frame += 1) {
    gate.advance(FRAME);
    each();
  }
}

function timing(cover: CoverEffect, seconds = 2, swapAt = 0.5) {
  return { cover, seconds, swapAt };
}

function reversals(values: readonly number[]): number {
  const steps = values.slice(1).map((value, index) => Math.sign(value - values[index])).filter((step) => step !== 0);
  return steps.slice(1).filter((step, index) => step !== steps[index]).length;
}

describe("the moment of the swap", () => {
  it.each([[2, 0.5], [4, 0.25], [1, 0.75]])("comes once in a change of %s s at %s", (seconds, swapAt) => {
    const gate = new OutfitSwap();
    const swap = vi.fn();
    gate.begin(timing("none", seconds, swapAt), swap);
    run(gate, seconds * swapAt - 0.05);
    expect(swap).not.toHaveBeenCalled();
    run(gate, 0.1);
    expect([swap.mock.calls.length, gate.active]).toEqual([1, true]);
    run(gate, seconds);
    expect([swap.mock.calls.length, gate.active]).toEqual([1, false]);
  });

  it("is not lost in one long frame", () => {
    const gate = new OutfitSwap();
    const swap = vi.fn();
    gate.begin(timing("fade"), swap);
    gate.advance(60);
    expect([swap.mock.calls.length, gate.active]).toEqual([1, false]);
  });

  it("comes at once when the change is cut short, and not again", () => {
    const gate = new OutfitSwap();
    const swap = vi.fn();
    gate.begin(timing("none"), swap);
    gate.finish();
    gate.finish();
    run(gate, 3);
    expect([swap.mock.calls.length, gate.active]).toEqual([1, false]);
  });

  it("does not repeat when the change is cut short after it", () => {
    const gate = new OutfitSwap();
    const swap = vi.fn();
    gate.begin(timing("none"), swap);
    run(gate, 1.5);
    gate.finish();
    expect(swap).toHaveBeenCalledTimes(1);
  });

  it("of a first change comes before a second one starts", () => {
    const gate = new OutfitSwap();
    const order: string[] = [];
    gate.begin(timing("none"), () => order.push("first"));
    gate.begin(timing("none"), () => order.push("second"));
    expect(order).toEqual(["first"]);
    run(gate, 2);
    expect(order).toEqual(["first", "second"]);
  });
});

describe("the cover", () => {
  it.each(["fade", "sparkle"] as const)("%s hides the character at the swap and is gone at the end", (cover) => {
    for (const swapAt of [0.25, 0.5, 0.75]) {
      const gate = new OutfitSwap();
      const veils: number[] = [];
      gate.begin(timing(cover, 1, swapAt), () => veils.push(gate.frame.veil));
      run(gate, 1);
      expect(veils[0]).toBeGreaterThan(0.9);
      expect(gate.frame.glitter).toBe(cover === "sparkle");
      run(gate, 0.2);
      expect(gate.frame.veil).toBe(0);
    }
  });

  it("turn shows the back at the swap and ends facing front", () => {
    const gate = new OutfitSwap();
    const turns: number[] = [];
    gate.begin(timing("turn"), () => turns.push(gate.frame.turn));
    run(gate, 2.1);
    expect(turns[0]).toBeCloseTo(Math.PI, 1);
    expect([gate.frame.turn, gate.frame.veil]).toEqual([0, 0]);
  });

  it.each([[0.6, 0], [1.4, 2 * Math.PI]])("turn cut short after %s s goes on to the front the short way", (after, front) => {
    const gate = new OutfitSwap();
    gate.begin(timing("turn"), () => undefined);
    run(gate, after);
    const from = gate.frame.turn;
    gate.finish();
    const turns: number[] = [];
    run(gate, 1, () => turns.push(gate.frame.turn));
    expect(turns[0]).toBeGreaterThan(0);
    expect(Math.abs(turns[0] - front)).toBeLessThan(Math.abs(from - front));
    expect(turns.at(-1)).toBe(0);
  });

  it("none shows nothing", () => {
    const gate = new OutfitSwap();
    gate.begin(timing("none"), () => undefined);
    run(gate, 2, () => expect(gate.frame).toEqual({ turn: 0, veil: 0, glitter: false }));
  });

  it("can be taken away at once", () => {
    const gate = new OutfitSwap();
    gate.begin(timing("sparkle"), () => undefined);
    run(gate, 1);
    gate.finish();
    gate.clearCover();
    expect(gate.frame).toEqual({ turn: 0, veil: 0, glitter: false });
  });

  it.each(COVER_EFFECTS)("%s stays well under three flashes a second, however fast the changes follow each other", (cover) => {
    for (const everyFrames of [1, 4, 10, 25, 61, 90]) {
      const gate = new OutfitSwap();
      const veils: number[] = [0];
      let frame = 0;
      const seconds = 10;
      run(gate, seconds, () => {
        if (frame % everyFrames === 0) gate.begin(timing(cover, 1, 0.25), () => undefined);
        frame += 1;
        veils.push(gate.frame.veil);
      });
      expect(reversals(veils) / 2 / seconds, `a change every ${everyFrames} frames`).toBeLessThan(FLASHES_ALLOWED_PER_SECOND / 2);
      const steepest = Math.max(...veils.slice(1).map((veil, index) => Math.abs(veil - veils[index])));
      expect(steepest).toBeLessThanOrEqual(4 * FRAME + 1e-9);
    }
  });
});
