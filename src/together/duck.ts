export const DUCKED_SHARE = 0.25;

export interface VolumeControl {
  volume: number;
}

export class Ducker {
  private held: { before: number; lowered: number } | null = null;

  constructor(private readonly player: VolumeControl) {}

  follow(speaking: boolean): void {
    if (!speaking) return this.release();
    if (this.held) return;
    const before = this.player.volume;
    this.player.volume = before * DUCKED_SHARE;
    this.held = { before, lowered: this.player.volume };
  }

  release(): void {
    if (!this.held) return;
    if (this.player.volume === this.held.lowered) this.player.volume = this.held.before;
    this.held = null;
  }
}
