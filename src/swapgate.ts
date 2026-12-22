export const NEW_LOOKS_PER_SECOND = 3;
const WINDOW_SECONDS = 1;

export class SwapGate {
  private shown: number | null = null;
  private readonly times: number[] = [];

  allows(look: number, now: number): boolean {
    if (look === this.shown) return true;
    this.forget(now);
    if (this.times.length >= NEW_LOOKS_PER_SECOND) return false;
    this.force(look, now);
    return true;
  }

  force(look: number, now: number): void {
    if (look === this.shown) return;
    this.forget(now);
    this.times.push(now);
    this.shown = look;
  }

  private forget(now: number): void {
    while (this.times.length > 0 && now - this.times[0]! >= WINDOW_SECONDS) this.times.shift();
  }
}
