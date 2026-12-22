export const GESTURE_GAP_S = 8;

export class GestureGate {
  private lastPlayed: string | null = null;
  private lastCuedAt = -Infinity;

  allows(name: string, now: number): boolean {
    return name !== this.lastPlayed && now - this.lastCuedAt >= GESTURE_GAP_S;
  }

  noteCued(name: string, now: number): void {
    this.lastPlayed = name;
    this.lastCuedAt = now;
  }
}
