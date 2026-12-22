export const DUCKED_SHARE = 0.25;
export const MAX_DUCK_MS = 30000;

export interface VolumeControl {
  volume: number;
}

export class Ducker {
  private held: { before: number; lowered: number; limit: ReturnType<typeof setTimeout> } | null = null;
  private expired = false;

  constructor(private readonly player: VolumeControl) {}

  follow(speaking: boolean): void {
    if (!speaking) return this.release();
    if (this.held || this.expired) return;
    const before = this.player.volume;
    this.player.volume = before * DUCKED_SHARE;
    this.held = { before, lowered: this.player.volume, limit: setTimeout(() => this.expire(), MAX_DUCK_MS) };
  }

  release(): void {
    this.expired = false;
    this.restore();
  }

  private expire(): void {
    this.expired = true;
    this.restore();
  }

  private restore(): void {
    if (!this.held) return;
    clearTimeout(this.held.limit);
    if (this.player.volume === this.held.lowered) this.player.volume = this.held.before;
    this.held = null;
  }
}
