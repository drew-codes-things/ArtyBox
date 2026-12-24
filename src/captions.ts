export interface ScrollableText {
  textContent: string | null;
  scrollTop: number;
  readonly scrollHeight: number;
}

export function showCaption(target: ScrollableText, text: string): void {
  target.textContent = text;
  target.scrollTop = target.scrollHeight;
}

export interface Bubble extends ScrollableText {
  readonly clientHeight: number;
}

const CUT_MARK = "\u2026";

function showWhatFits(bubble: Bubble, text: string): void {
  const letters = [...text];
  const fitsWith = (count: number): boolean => {
    bubble.textContent = count === letters.length ? text : `${letters.slice(0, count).join("").trimEnd()}${CUT_MARK}`;
    return bubble.scrollHeight <= bubble.clientHeight;
  };
  if (fitsWith(letters.length)) return;
  let most = 0;
  let tooMany = letters.length;
  while (tooMany - most > 1) {
    const middle = Math.floor((most + tooMany) / 2);
    if (fitsWith(middle)) most = middle;
    else tooMany = middle;
  }
  while (!fitsWith(most) && most > 0) most -= 1;
}

export class OpeningWords {
  private text = "";
  private shown = "";

  constructor(private readonly bubble: Bubble) {}

  show(text: string): void {
    this.text = text;
    this.shown = text;
    this.bubble.textContent = text;
    this.fit();
  }

  fit(): void {
    if (this.bubble.textContent !== this.shown) return;
    showWhatFits(this.bubble, this.text);
    this.shown = this.bubble.textContent ?? "";
    this.bubble.scrollTop = 0;
  }
}
