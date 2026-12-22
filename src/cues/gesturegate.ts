export const GESTURE_GAP_S = 8;

export class GestureGate {
  private lastPlayed: string | null = null;
  private lastCuedAt = -Infinity;

  allows(name: string, now: number): boolean {
    return name !== this.lastPlayed && now - this.lastCuedAt >= GESTURE_GAP_S;
  }

  notePlayed(name: string): void {
    this.lastPlayed = name;
  }

  noteCued(now: number): void {
    this.lastCuedAt = now;
  }
}
