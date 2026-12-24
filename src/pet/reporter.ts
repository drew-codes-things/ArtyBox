import type { PetBridge, PetReport, SolidBox } from "./bridge";

function boxOf(part: HTMLElement): SolidBox {
  const { x, y, width, height } = part.getBoundingClientRect();
  return { x, y, width, height };
}

export function solidBoxes(parts: readonly HTMLElement[]): SolidBox[] {
  return parts.map(boxOf).filter(({ width, height }) => width > 0 && height > 0);
}

export class PetReporter {
  private sent = "";

  constructor(
    private readonly bridge: Pick<PetBridge, "report">,
    private readonly read: () => PetReport,
  ) {}

  tell(): void {
    const report = this.read();
    const text = JSON.stringify(report);
    if (text === this.sent) return;
    this.sent = text;
    void this.bridge.report(report);
  }
}
