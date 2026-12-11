export interface ScrollableText {
  textContent: string | null;
  scrollTop: number;
  readonly scrollHeight: number;
}

export function showCaption(target: ScrollableText, text: string): void {
  target.textContent = text;
  target.scrollTop = target.scrollHeight;
}
