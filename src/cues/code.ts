const FENCE_LENGTH = 3;

interface Fence {
  mark: string;
  length: number;
  isOpeningLine: boolean;
}

export class CodeTracker {
  private fence: Fence | null = null;
  private inline = 0;
  private mark = "";
  private run = 0;
  private isLineBlank = true;
  private startsLine = false;

  read(text: string): void {
    for (const character of text) this.readOne(character);
  }

  isInCode(): boolean {
    this.settle();
    return this.fence !== null || this.inline > 0;
  }

  reset(): void {
    this.fence = null;
    this.inline = 0;
    this.run = 0;
    this.isLineBlank = true;
  }

  private readOne(character: string): void {
    if (character === "`" || character === "~") {
      if (character !== this.mark) this.settle();
      if (this.run === 0) this.startsLine = this.isLineBlank;
      this.mark = character;
      this.run += 1;
      this.isLineBlank = false;
      return;
    }
    this.settle();
    if (character === "\n") {
      this.inline = 0;
      if (this.fence) this.fence.isOpeningLine = false;
      this.isLineBlank = true;
    } else if (character !== " " && character !== "\t") this.isLineBlank = false;
  }

  private settle(): void {
    const length = this.run;
    if (length === 0) return;
    this.run = 0;
    if (this.fence) this.readInsideFence(this.fence, length);
    else if (this.inline > 0) this.inline = this.mark === "`" && length === this.inline ? 0 : this.inline;
    else if (length >= FENCE_LENGTH && this.startsLine) this.fence = { mark: this.mark, length, isOpeningLine: true };
    else if (this.mark === "`") this.inline = length;
  }

  private readInsideFence(fence: Fence, length: number): void {
    if (this.mark !== fence.mark) return;
    const closesBlock = this.startsLine && length >= fence.length;
    const closesOnItsOwnLine = fence.isOpeningLine && this.mark === "`" && length === fence.length;
    if (closesBlock || closesOnItsOwnLine) this.fence = null;
  }
}
