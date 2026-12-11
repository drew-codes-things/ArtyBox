export interface InertRegion {
  inert: boolean;
}

export class Presence {
  private present = true;

  constructor(private readonly regions: readonly InertRegion[]) {}

  get inRoom(): boolean {
    return this.present;
  }

  leave(): void {
    this.present = false;
    for (const region of this.regions) region.inert = true;
  }

  enter(): void {
    this.present = true;
    for (const region of this.regions) region.inert = false;
  }

  whenPresent<Args extends unknown[]>(action: (...args: Args) => void): (...args: Args) => void {
    return (...args) => {
      if (this.present) action(...args);
    };
  }
}
