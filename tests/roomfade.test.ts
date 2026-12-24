import { describe, expect, it, vi } from "vitest";
import { ROOM_FADE_SECONDS, RoomFade } from "../src/roomfade";

const FRAME = 1 / 60;
const HALF = ROOM_FADE_SECONDS / 2;
const FULL_VEILS_PER_SECOND = 0.5;

function run(fade: RoomFade, seconds: number, each: () => void = () => undefined): void {
  for (let frame = 0; frame < Math.round(seconds / FRAME); frame += 1) {
    fade.advance(FRAME);
    each();
  }
}

describe("the soft fade of a change in the room", () => {
  it("swaps once, in the middle, with the character fully veiled, and is gone at the end", () => {
    const fade = new RoomFade();
    const veils: number[] = [];
    fade.ask(() => veils.push(fade.veil));
    run(fade, HALF - 0.05);
    expect(veils).toEqual([]);
    run(fade, 0.1);
    expect([veils, fade.active]).toEqual([[1], true]);
    run(fade, HALF);
    expect([veils, fade.active, fade.veil]).toEqual([[1], false, 0]);
  });

  it("starts, turns and ends gently", () => {
    const fade = new RoomFade();
    fade.ask(() => undefined);
    const veilAfter = (seconds: number): number => {
      run(fade, seconds);
      return fade.veil;
    };
    const TENTH = HALF / 10;
    const shares = [veilAfter(TENTH), veilAfter(8 * TENTH), veilAfter(2 * TENTH), veilAfter(8 * TENTH)];
    expect(shares).toEqual([0.028, 0.972, 0.972, 0.028].map((share) => expect.closeTo(share, 2)));
  });

  it("shows the full veil in the frame of the swap, also after a long frame", () => {
    const fade = new RoomFade();
    const swap = vi.fn();
    fade.ask(swap);
    fade.advance(60);
    expect([swap.mock.calls.length, fade.veil]).toEqual([1, 1]);
  });

  it("makes every change asked for before the swap in the same moment, in order", () => {
    const fade = new RoomFade();
    const order: string[] = [];
    fade.ask(() => order.push("first"));
    run(fade, HALF / 2);
    fade.ask(() => order.push("second"));
    fade.ask(() => order.push("last"));
    run(fade, HALF / 2 - 0.05);
    expect(order).toEqual([]);
    run(fade, 0.1);
    expect(order).toEqual(["first", "second", "last"]);
  });

  it("lets a change asked for after the swap wait for the end of the fade", () => {
    const fade = new RoomFade();
    const swap = vi.fn();
    fade.ask(() => undefined);
    run(fade, HALF + 0.1);
    fade.ask(swap);
    run(fade, ROOM_FADE_SECONDS - 0.2);
    expect(swap).not.toHaveBeenCalled();
    run(fade, 0.2);
    expect(swap).toHaveBeenCalledTimes(1);
  });

  it("makes waiting changes at once when it is ended, and not again", () => {
    const fade = new RoomFade();
    const swap = vi.fn();
    fade.ask(swap);
    run(fade, HALF / 2);
    fade.finish();
    expect([swap.mock.calls.length, fade.active, fade.veil]).toEqual([1, false, 0]);
    run(fade, ROOM_FADE_SECONDS);
    expect(swap).toHaveBeenCalledTimes(1);
  });

  it.each([1, 2, 4, 10, 60])("swaps at most once in two seconds and moves softly with %i picks a second", (picks) => {
    const fade = new RoomFade();
    const seconds = 12;
    const veils = [0];
    const shown = new Set<number>();
    let frame = 0;
    run(fade, seconds, () => {
      if (frame % Math.round(1 / FRAME / picks) === 0) fade.ask(() => shown.add(frame));
      frame += 1;
      veils.push(fade.veil);
    });
    const steps = veils.slice(1).map((veil, index) => Math.abs(veil - veils[index]!));
    expect(shown.size).toBeGreaterThan(1);
    expect(shown.size).toBeLessThanOrEqual(seconds * FULL_VEILS_PER_SECOND);
    expect(Math.max(...steps)).toBeLessThan(2 * FRAME);
  });

  describe("with a swap that throws", () => {
    const problem = new Error("the outfit is broken");
    const broken = (): void => {
      throw problem;
    };

    it("makes the other changes of the fade, says what went wrong and ends the veil", () => {
      const report = vi.fn();
      const fade = new RoomFade(report);
      const [before, last] = [vi.fn(), vi.fn()];
      for (const swap of [before, broken, last]) fade.ask(swap);
      run(fade, ROOM_FADE_SECONDS + 0.1);
      expect([before.mock.calls.length, last.mock.calls.length, report.mock.calls]).toEqual([1, 1, [[problem]]]);
      expect([fade.active, fade.veil]).toEqual([false, 0]);
      const next = vi.fn();
      fade.ask(next);
      run(fade, HALF + 0.1);
      expect(next).toHaveBeenCalledTimes(1);
    });

    it("ends at once all the same, with the last change made", () => {
      const report = vi.fn();
      const fade = new RoomFade(report);
      const last = vi.fn();
      for (const swap of [broken, last]) fade.ask(swap);
      run(fade, HALF / 2);
      expect(() => fade.finish()).not.toThrow();
      expect([last.mock.calls.length, report.mock.calls, fade.active, fade.veil]).toEqual([1, [[problem]], false, 0]);
    });
  });

  it("leaves no fade behind when a change asks for another one while it is ended", () => {
    const fade = new RoomFade();
    const last = vi.fn();
    fade.ask(() => fade.ask(last));
    fade.finish();
    expect([last.mock.calls.length, fade.active]).toEqual([1, false]);
  });
});
