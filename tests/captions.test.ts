import { describe, expect, it } from "vitest";
import { OpeningWords, showCaption } from "../src/captions";

describe("showCaption", () => {
  it("scrolls the caption box to the newest text", () => {
    const box = { textContent: "", scrollTop: 0, scrollHeight: 900 };
    showCaption(box, "a long reply");
    expect(box.textContent).toBe("a long reply");
    expect(box.scrollTop).toBe(900);
  });
});

describe("the opening words of a reply", () => {
  const LETTERS_A_LINE = 10;

  class Bubble {
    textContent: string | null = "";
    scrollTop = 0;
    constructor(public lines: number) {}
    get clientHeight(): number {
      return this.lines;
    }
    get scrollHeight(): number {
      return this.lines === 0 ? 0 : Math.max(this.lines, Math.ceil(this.textContent!.length / LETTERS_A_LINE));
    }
  }
  const REPLY = "The first words and many more that follow";

  it("stay whole in a bubble that holds them", () => {
    const bubble = new Bubble(5);
    new OpeningWords(bubble).show(REPLY);
    expect(bubble.textContent).toBe(REPLY);
  });

  it("are cut to exactly what the bubble holds, with a mark", () => {
    const bubble = new Bubble(2);
    new OpeningWords(bubble).show(REPLY);
    expect(bubble.textContent).toBe("The first words and\u2026");
    expect(bubble.scrollTop).toBe(0);
  });

  it("never end in half a character", () => {
    const bubble = new Bubble(1);
    new OpeningWords(bubble).show("\u{1f600}".repeat(20));
    expect(bubble.textContent).toBe(`${"\u{1f600}".repeat(4)}\u2026`);
  });

  it("fit also beside a scrollbar that stays until they do", () => {
    class ScrollingBubble extends Bubble {
      private hasScrollbar = false;
      override get scrollHeight(): number {
        const lines = Math.ceil(this.textContent!.length / (LETTERS_A_LINE - (this.hasScrollbar ? 2 : 0)));
        this.hasScrollbar = lines > this.lines;
        return Math.max(this.lines, lines);
      }
    }
    const bubble = new ScrollingBubble(2);
    new OpeningWords(bubble).show("a".repeat(24));
    expect(bubble.scrollHeight).toBe(2);
    expect(bubble.textContent).toBe(`${"a".repeat(15)}\u2026`);
  });

  it("are cut again when the closed bubble opens or changes its size, until other words take their place", () => {
    const bubble = new Bubble(0);
    const words = new OpeningWords(bubble);
    words.fit();
    expect(bubble.textContent).toBe("");
    words.show(REPLY);
    bubble.lines = 1;
    words.fit();
    expect(bubble.textContent).toBe("The first\u2026");
    bubble.lines = 5;
    words.fit();
    expect(bubble.textContent).toBe(REPLY);
    showCaption(bubble, "Something new to say here");
    bubble.lines = 1;
    words.fit();
    expect(bubble.textContent).toBe("Something new to say here");
  });
});
