export const ROOM_FADE_SECONDS = 2;
const SWAP_AT_SECONDS = ROOM_FADE_SECONDS / 2;

function gentleShare(share: number): number {
  const held = Math.min(1, Math.max(0, share));
  return held ** 2 * (3 - 2 * held);
}

function reportFailedSwap(error: unknown): void {
  console.error(`A change of clothes failed: ${error instanceof Error ? error.message : String(error)}`);
}

export class RoomFade {
  private waiting: (() => void)[] = [];
  private age: number | null = null;

  constructor(private readonly report: (error: unknown) => void = reportFailedSwap) {}

  get active(): boolean {
    return this.age !== null;
  }

  get veil(): number {
    return this.age === null ? 0 : gentleShare(1 - Math.abs(this.age - SWAP_AT_SECONDS) / SWAP_AT_SECONDS);
  }

  ask(swap: () => void): void {
    this.waiting.push(swap);
    this.age ??= 0;
  }

  advance(deltaSeconds: number): void {
    if (this.age === null) return;
    const isBeforeSwap = this.age < SWAP_AT_SECONDS;
    this.age += deltaSeconds;
    if (isBeforeSwap && this.age >= SWAP_AT_SECONDS) {
      this.age = SWAP_AT_SECONDS;
      this.swapAll();
    }
    if (this.age >= ROOM_FADE_SECONDS) this.age = this.waiting.length > 0 ? 0 : null;
  }

  finish(): void {
    while (this.waiting.length > 0) this.swapAll();
    this.age = null;
  }

  private swapAll(): void {
    for (const swap of this.waiting.splice(0)) {
      try {
        swap();
      } catch (error) {
        this.report(error);
      }
    }
  }
}
