export class LatestOnly {
  private issued = 0;
  private adopted = 0;

  begin(): number {
    this.issued += 1;
    return this.issued;
  }

  isLatest(ticket: number): boolean {
    return ticket === this.issued;
  }

  claim(ticket: number): boolean {
    const nothingShown = this.adopted === 0;
    if (!this.isLatest(ticket) && !nothingShown) return false;
    this.adopted = ticket;
    return true;
  }
}
