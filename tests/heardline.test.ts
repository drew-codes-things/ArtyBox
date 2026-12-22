import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HEARD_LINE_MS, HeardLine, MAX_HEARD_LINE_CHARS, heardInFilm } from "../src/together/heardline";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function rig() {
  const inside = {} as Element;
  const ownerDocument = { activeElement: null as Element | null };
  const box = { hidden: true, ownerDocument, contains: (node: unknown) => node === inside };
  const words = { textContent: "" as string | null };
  const fallback = { focus: vi.fn() };
  const onGone = vi.fn();
  return { line: new HeardLine({ box, words, fallback }, onGone), box, words, fallback, onGone, inside, ownerDocument };
}

describe("the line heard during the film", () => {
  it("keeps only the latest line and the last 300 characters of it", () => {
    const { line, words, box } = rig();
    line.show("first");
    line.show(`start ${"x".repeat(400)} the end`);
    expect(MAX_HEARD_LINE_CHARS).toBe(300);
    expect(line.text).toHaveLength(300);
    expect(line.text.endsWith("x the end")).toBe(true);
    expect(words.textContent).toBe(line.text);
    expect(box.hidden).toBe(false);
  });

  it("goes away 30 seconds after its last words", () => {
    const { line, box, words, onGone } = rig();
    line.show("a film");
    vi.advanceTimersByTime(HEARD_LINE_MS - 1);
    line.show("a film line");
    vi.advanceTimersByTime(29999);
    expect(box.hidden).toBe(false);
    vi.advanceTimersByTime(1);
    expect([line.text, words.textContent, box.hidden]).toEqual(["", "", true]);
    expect(onGone).toHaveBeenCalledTimes(1);
  });

  it("joins one push to talk to the next, but not to a line heard by itself", () => {
    const { line } = rig();
    line.show("a film line");
    line.startPush();
    line.showPushed("stop");
    line.showPushed("stop the car");
    line.startPush();
    expect(line.text).toBe("stop the car");
    line.showPushed("turn");
    line.showPushed("turn left");
    expect(line.text).toBe("stop the car turn left");
    line.show("another film line");
    expect(line.text).toBe("another film line");
  });

  it("does not bring back words cleared during a push", () => {
    const { line } = rig();
    line.startPush();
    line.showPushed("one");
    line.startPush();
    line.clear();
    line.showPushed("two");
    expect(line.text).toBe("two");
  });

  it("gives the focus back only when it held it", () => {
    const { line, fallback, inside, ownerDocument } = rig();
    line.show("a");
    line.clear();
    expect(fallback.focus).not.toHaveBeenCalled();
    line.show("a");
    ownerDocument.activeElement = inside;
    line.clear();
    expect(fallback.focus).toHaveBeenCalledTimes(1);
  });

  it("quotes the words in the message, so they cannot end the quote", () => {
    expect(heardInFilm('say "now"')).toMatch(/^Heard during the film .*not as a request\): "say \\"now\\""$/);
  });
});
