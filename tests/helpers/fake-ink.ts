import { SAMPLE_GRID } from "../../src/flashguard";
import { paint, type Colour } from "./fake-frame";

const CHARS_PER_LINE = 64;
const LINES_SHOWN = 3;
const ROWS_PER_LINE = 3;
const MARGIN = { columns: 5, rows: 2 };
const PAPER: Colour = [12, 14, 32];
const INK: Colour = [232, 236, 255];
const SOLID = "\u2588";

function linesOf(text: string): string[] {
  return text.split("\n").flatMap((line) => line.match(new RegExp(`.{1,${CHARS_PER_LINE}}`, "gu")) ?? [""]);
}

export class CaptionInk {
  constructor(private readonly caption: { hidden: boolean; textContent: string | null; dataset: Record<string, string | undefined> }) {}

  over(under: Uint8Array): Uint8Array {
    if (this.caption.hidden) return under;
    const lines = linesOf(this.caption.textContent ?? "").slice(-LINES_SHOWN);
    const height = lines.length * ROWS_PER_LINE;
    const top = this.caption.dataset.place === "top" ? MARGIN.rows : SAMPLE_GRID.rows - MARGIN.rows - height;
    const width = SAMPLE_GRID.columns - 2 * MARGIN.columns;
    return paint((column, row) => {
      const [x, y] = [column - MARGIN.columns, row - top];
      if (x < 0 || x >= width || y < 0 || y >= height) return null;
      const letter = lines[Math.floor(y / ROWS_PER_LINE)]![Math.floor((x / width) * CHARS_PER_LINE)];
      return letter === SOLID ? INK : PAPER;
    }, under);
  }
}
