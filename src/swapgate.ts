export const NEW_LOOKS_PER_SECOND = 3;
const WINDOW_SECONDS = 1;

export class HeldDrawing {
  look = 0;
  private waiting: (() => void) | null = null;

  want(draw: () => void): void {
    this.look += 1;
    this.waiting = draw;
  }

  drop(): void {
    this.waiting = null;
  }

  show(): void {
    const draw = this.waiting;
    this.waiting = null;
    draw?.();
  }
}

export class SwapGate {
  private shown: number | string | null = null;
  private readonly times: number[] = [];

  allows(look: number | string, now: number): boolean {
    if (look === this.shown) return true;
    this.forget(now);
    if (this.times.length >= NEW_LOOKS_PER_SECOND) return false;
    this.times.push(now);
    this.shown = look;
    return true;
  }

  clear(): void {
    this.shown = null;
  }

  private forget(now: number): void {
    while (this.times.length > 0 && now - this.times[0]! >= WINDOW_SECONDS) this.times.shift();
  }
}
