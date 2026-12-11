export interface Cancellable {
  cancel(): void;
}

export type HoldChange = "start" | "end" | "none";

export class HoldTracker {
  private holder: string | number | null = null;

  get holding(): boolean {
    return this.holder !== null;
  }

  press(source: string | number): HoldChange {
    if (this.holder !== null) return "none";
    this.holder = source;
    return "start";
  }

  release(source: string | number): HoldChange {
    if (this.holder !== source) return "none";
    this.holder = null;
    return "end";
  }

  cancel(): HoldChange {
    if (this.holder === null) return "none";
    this.holder = null;
    return "end";
  }
}

export function abandonHold(hold: HoldTracker, talk: Cancellable): boolean {
  if (hold.cancel() !== "end") return false;
  talk.cancel();
  return true;
}
